<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Models\ChatMessage;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Models\SalesOrderItem;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\Backorders;
use Fleetbase\Pallet\Support\Fulfilment;
use Fleetbase\Pallet\Support\OrderAllocation;
use Fleetbase\Pallet\Support\PurchaseDocument;
use Fleetbase\Pallet\Support\SalesCancelling;
use Fleetbase\Pallet\Support\Selling;
use Fleetbase\Storefront\Http\Controllers\OrderController;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletStoreMap;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Notifications\StorefrontOrderActivity;
use Fleetbase\Storefront\Support\OrderChat;
use Fleetbase\Storefront\Support\OrderEditor;
use Fleetbase\Storefront\Support\OrderPayments;
use Fleetbase\Storefront\Support\OrderSettlement;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * What the store and Pallet disagree on, and the ways out of it. Nothing here happens by itself: somebody picks a way,
 * and one that moves money only runs when they confirmed the amount it says.
 *
 * - `oversold`: paid for, and there is no stock: ship it from elsewhere, backorder it, or cancel the units and refund.
 * - `edited`: changed on Storefront after picking started: apply it, keep what Pallet has, or ask the customer.
 * - `unlinked`: a product Pallet does not know: link it, then the order is made.
 */
class Conflicts
{
    public const KINDS = ['oversold', 'edited', 'unlinked'];

    public const RESOLUTIONS = ['oversold' => ['second', 'backorder', 'cancel'], 'edited' => ['apply', 'keep', 'ask'], 'unlinked' => ['retry']];

    /* ── Raising and settling ───────────────────────────────────────────── */

    /** One open conflict of a kind for an order: the next one of that kind brings it up to date. */
    public static function raise(PalletOrderSync $row, string $kind, array $data, string $event): PalletSyncConflict
    {
        $open    = PalletSyncConflict::where('order_uuid', $row->order_uuid)->where('kind', $kind)->where('status', 'open')->first();
        $isSame  = $open && array_intersect_key((array) $open->data, $data) == $data;
        $open ??= new PalletSyncConflict(['company_uuid' => $row->company_uuid, 'map_uuid' => $row->map_uuid, 'order_uuid' => $row->order_uuid, 'order_id' => $row->order_id, 'kind' => $kind, 'status' => 'open']);
        $open->fill(['sales_order_uuid' => $row->sales_order_uuid, 'data' => array_merge((array) $open->data, $data)])->save();
        $isSame || OrderSync::log($row, $event, 'conflict', ['kind' => $kind, 'conflict' => $open->uuid, 'changes' => $data['lines'] ?? null, 'is_started' => $data['is_started'] ?? null]);

        return $open;
    }

    /** The order is past it. */
    public static function settle(PalletOrderSync $row, ?string $kind, string $how): void
    {
        foreach (PalletSyncConflict::where('order_uuid', $row->order_uuid)->where('status', 'open')->when($kind, fn ($query) => $query->where('kind', $kind))->get() as $conflict) {
            static::close($conflict, $how);
        }
    }

    private static function close(PalletSyncConflict $conflict, string $how, array $with = []): void
    {
        $so = $conflict->sales_order_uuid ?? PalletOrderSync::where('order_uuid', $conflict->order_uuid)->value('sales_order_uuid');
        $conflict->update(['sales_order_uuid' => $so, 'status' => 'resolved', 'resolution' => $how, 'resolved_by_uuid' => session('user'), 'resolved_at' => now(), 'data' => array_merge((array) $conflict->data, $with)]);
    }

    public static function isOpen(PalletOrderSync $row): bool
    {
        return PalletSyncConflict::where('order_uuid', $row->order_uuid)->where('status', 'open')->exists();
    }

    /** Orders that were short and are not any more: stock came in, or somebody decided in Pallet. */
    public static function sweep(): void
    {
        foreach (PalletSyncConflict::where('kind', 'oversold')->where('status', 'open')->limit(100)->get() as $conflict) {
            OrderSync::within($conflict->company_uuid, function () use ($conflict) {
                $so = SalesOrder::where('uuid', $conflict->sales_order_uuid)->first();
                if (!$so || in_array($so->status, SalesOrder::ENDED, true) || (!$so->on_hold_at && !OrderSync::shortLines($so))) {
                    static::close($conflict, 'in_stock');
                    static::rest($conflict);
                }
            });
        }
    }

    /** A Storefront product got its Pallet product: orders that waited for it are made. */
    public static function linked(?string $storefrontProduct): void
    {
        if (!$storefrontProduct || !StoreMaps::ready()) {
            return;
        }
        PalletSyncConflict::where('company_uuid', session('company'))->where('kind', 'unlinked')->where('status', 'open')->get()
            ->filter(fn ($conflict) => in_array($storefrontProduct, array_column((array) data_get($conflict->data, 'missing', []), 'product'), true))->each(fn ($conflict) => OrderSync::order($conflict->order_uuid));
    }

    /** The order is in step once nothing about it is open. */
    private static function rest(PalletSyncConflict $conflict): void
    {
        $row = PalletOrderSync::where('order_uuid', $conflict->order_uuid)->first();
        if ($row && $row->state === 'conflict' && !static::isOpen($row)) {
            $row->update(['state' => 'synced']);
        }
    }

    /* ── Reading ────────────────────────────────────────────────────────── */

    public static function find(string $id): PalletSyncConflict
    {
        return PalletSyncConflict::where('company_uuid', session('company'))->where('uuid', $id)->first() ?? throw new \RuntimeException('This conflict could not be found.', 404);
    }

    /** @return array{rows: array, open: int, resolved: int} */
    public static function rows(string $status, ?string $query = null): array
    {
        $mine   = fn () => PalletSyncConflict::where('company_uuid', session('company'));
        $found  = $mine()->where('status', $status === 'resolved' ? 'resolved' : 'open')->when($query, fn ($rows, $text) => $rows->where('order_id', 'like', '%' . addcslashes($text, '%_\\') . '%'))->orderByDesc($status === 'resolved' ? 'resolved_at' : 'id')->limit(200)->get();
        $orders = SalesOrder::withOnly([])->whereIn('uuid', $found->pluck('sales_order_uuid')->filter())->get(['uuid', 'public_id', 'order_number'])->keyBy('uuid');

        return [
            'rows' => $found->map(fn ($one) => [
                'uuid'  => $one->uuid, 'order' => ['uuid' => $one->order_uuid, 'id' => $one->order_id], 'kind' => $one->kind, 'is_canceled' => (bool) data_get($one->data, 'is_canceled'), 'is_asked' => (bool) data_get($one->data, 'asked_at'), 'sales_order' => ($so = $orders[$one->sales_order_uuid] ?? null) ? ['id' => $so->public_id, 'number' => $so->order_number] : null,
                'since' => $one->created_at?->toIso8601String(), 'resolution' => $one->resolution, 'resolved_at' => $one->resolved_at?->toIso8601String(), 'resolved_by' => static::person($one->resolved_by_uuid),
            ])->all(),
            'open' => $mine()->where('status', 'open')->count(), 'resolved' => $mine()->where('status', 'resolved')->count(),
        ];
    }

    private static function person(?string $uuid): ?string
    {
        return $uuid ? \Fleetbase\Models\User::where('uuid', $uuid)->value('name') : null;
    }

    /** Everything a decision is made from. */
    public static function show(PalletSyncConflict $conflict): array
    {
        $order = static::order($conflict);
        $so    = $conflict->sales_order_uuid ? SalesOrder::with(['items.product', 'items.variant', 'warehouse'])->where('uuid', $conflict->sales_order_uuid)->first() : null;
        $base  = [
            'uuid'  => $conflict->uuid, 'kind' => $conflict->kind, 'status' => $conflict->status, 'since' => $conflict->created_at?->toIso8601String(), 'resolution' => $conflict->resolution, 'resolved_at' => $conflict->resolved_at?->toIso8601String(), 'resolved_by' => static::person($conflict->resolved_by_uuid), 'is_canceled' => (bool) data_get($conflict->data, 'is_canceled'),
            'order' => $order ? static::head($order) : ['uuid' => $conflict->order_uuid, 'id' => $conflict->order_id], 'sales_order' => $so ? ['uuid' => $so->uuid, 'id' => $so->public_id, 'number' => $so->order_number, 'status' => $so->status, 'stage' => Fulfilment::progress([$so])[$so->uuid]['stage'], 'is_on_hold' => (bool) $so->on_hold_at] : null,
            'asked' => data_get($conflict->data, 'asked_at') ? ['at' => data_get($conflict->data, 'asked_at'), 'text' => data_get($conflict->data, 'asked_text')] : null,
        ];
        if (!$order || $conflict->status !== 'open') {
            return $base;
        }

        return $base + match ($conflict->kind) {
            'oversold' => $so ? static::oversold($conflict, $order, $so) : [],
            'edited'   => $so ? static::edited($conflict, $order, $so) : [],
            default    => ['missing' => OrderLines::wanted($order)['missing'], 'refusals' => ['link' => Rights::refusal('pallet update product')]],
        };
    }

    private static function order(PalletSyncConflict $conflict): ?Order
    {
        return Order::with(['payload.entities', 'payload.dropoff', 'payload.pickup', 'customer', 'transaction'])->where('company_uuid', $conflict->company_uuid)->where('uuid', $conflict->order_uuid)->first();
    }

    private static function head(Order $order): array
    {
        $payment = OrderPayments::summary($order);

        return [
            'uuid'    => $order->uuid, 'id' => $order->public_id, 'store' => $order->getMeta('storefront'), 'customer' => $order->customer?->name, 'email' => $order->customer?->email, 'at' => $order->created_at?->toIso8601String(), 'status' => $order->status, 'total' => $payment['total'], 'currency' => $payment['currency'],
            'payment' => array_intersect_key($payment, array_flip(['state', 'method_label', 'amount_paid', 'amount_refunded', 'amount_credited', 'balance_due'])), 'edited_at' => data_get(collect((array) $order->getMeta('edits', []))->last(), 'at'),
        ];
    }

    private static function oversold(PalletSyncConflict $conflict, Order $order, SalesOrder $so): array
    {
        $lines    = OrderSync::shortLines($so);
        $incoming = OrderAllocation::incoming($so->company_uuid);
        $lines    = array_map(fn ($line) => $line + [
            'where'    => collect(Backorders::free($line['product_uuid'], $line['variant_uuid']))->map(fn ($place) => $place + ['is_own' => $place['uuid'] === $so->warehouse_uuid])->sortByDesc('is_own')->values()->all(),
            'incoming' => array_map(fn ($po) => ['order' => $po['order'], 'id' => $po['id'], 'units' => $po['quantity'], 'expected' => $po['expected'] ? Carbon::parse($po['expected'])->format('Y-m-d') : null], array_slice($incoming["{$line['product_uuid']}|{$line['variant_uuid']}"] ?? [], 0, 3)),
        ], $lines);
        $others   = $lines ? Warehouse::withOnly([])->where('company_uuid', $so->company_uuid)->where('uuid', '!=', $so->warehouse_uuid)->orderBy('name')->get(['uuid', 'name'])->filter(fn ($place) => collect($lines)->every(fn ($line) => (int) (collect($line['where'])->firstWhere('uuid', $place->uuid)['free'] ?? 0) >= $line['short']))->map(fn ($place) => ['uuid' => $place->uuid, 'name' => $place->name])->values()->all() : [];

        return [
            'lines'    => $lines, 'warehouse' => $so->warehouse?->name, 'events' => static::events($conflict, $so, $lines), 'others' => $others, 'minutes' => StoreMaps::rules(PalletStoreMap::where('uuid', $conflict->map_uuid)->first())['hold_minutes'], 'map' => $conflict->map_uuid,
            'refund'   => static::refund($order, $so, $lines),
            'refusals' => ['second' => Rights::refusal('pallet allocate sales-order'), 'backorder' => Rights::refusal('pallet allocate sales-order'), 'cancel' => Rights::refusalOf('pallet cancel sales-order', 'storefront update order'), 'rules' => Rights::refusal('storefront update store')],
        ];
    }

    /** How it came to this: the checkout, its hold, who got the units, and the payment. */
    private static function events(PalletSyncConflict $conflict, SalesOrder $so, array $lines): array
    {
        $logs   = PalletSyncLog::where('order_uuid', $conflict->order_uuid)->orderBy('id')->get();
        $own    = PalletOrderSync::where('order_uuid', $conflict->order_uuid)->value('checkout_uuid');
        $before = $own ? PalletSyncLog::where('checkout_uuid', $own)->whereIn('event', ['checkout', 'expired'])->orderBy('id')->get() : collect();
        $events = [];
        foreach ($before as $entry) {
            $events[] = ['kind' => $entry->event, 'at' => $entry->created_at->toIso8601String(), 'units' => (int) data_get($entry->data, 'units'), 'ends' => data_get($entry->data, 'ends')];
        }
        $from  = $before->first()?->created_at ?? $so->created_at->copy()->subDay();
        $taken = $lines ? InventoryReservation::withOnly(['salesOrder'])->where('company_uuid', $so->company_uuid)->where('warehouse_uuid', $so->warehouse_uuid)->where('product_uuid', $lines[0]['product_uuid'])->where('variant_uuid', $lines[0]['variant_uuid'])->whereNotNull('sales_order_uuid')->where('sales_order_uuid', '!=', $so->uuid)->whereBetween('created_at', [$from, $so->created_at])->orderByDesc('id')->first() : null;
        if ($taken?->salesOrder) {
            $events[] = ['kind' => 'taken', 'at' => $taken->created_at->toIso8601String(), 'units' => (int) $taken->quantity, 'order' => ['id' => $taken->salesOrder->public_id, 'number' => $taken->salesOrder->order_number, 'channel' => $taken->salesOrder->channel ?: 'manual']];
        }
        foreach ($logs->whereIn('event', ['paid', 'placed', 'edited'])->where('result', '!=', 'waiting')->unique('event') as $entry) {
            $events[] = ['kind' => $entry->event, 'at' => ($entry->event === 'edited' ? $entry->created_at : $so->created_at)->toIso8601String()];
        }

        return collect($events)->sortBy('at')->values()->all();
    }

    /** What giving the short units back would do on Storefront, priced by its own order editor. */
    private static function refund(Order $order, SalesOrder $so, array $lines): ?array
    {
        if (!$lines) {
            return null;
        }
        $units = array_map(fn ($line) => $line['quantity'], OrderLines::current($so));
        foreach ($lines as $line) {
            $units["{$line['product_uuid']}|{$line['variant_uuid']}"] -= $line['short'];
        }

        return static::price($order, $units);
    }

    /**
     * Storefront's own answer to the order having these units: the new total, the money that moves and how.
     *
     * @param array<string, int> $units key → units
     */
    public static function price(Order $order, array $units): array
    {
        $currency = $order->getMeta('currency');
        if (array_sum($units) < 1) {
            $plan = OrderSettlement::cancelPlan($order);

            return ['is_whole' => true, 'amount' => $plan['refundable'], 'direction' => $plan['refundable'] > 0 ? 'back' : 'none', 'method' => $plan['default'], 'options' => $plan['options'], 'method_label' => $plan['method_label'], 'currency' => $currency, 'total' => 0, 'refusal' => null, 'items' => []];
        }
        $items   = OrderLines::itemsFor($order, $units);
        $preview = OrderEditor::preview($order, ['items' => $items]);

        return [
            'is_whole' => false, 'amount' => abs((int) $preview['difference']), 'direction' => $preview['difference'] < 0 ? 'back' : ($preview['difference'] > 0 ? 'charge' : 'none'), 'method' => $preview['settlement']['action'], 'options' => $preview['settlement']['options'], 'method_label' => OrderPayments::summary($order)['method_label'],
            'currency' => $currency, 'total' => (int) $preview['proposed']['total'], 'refusal' => $preview['violations'] ? implode(' ', array_values($preview['violations'])) : (!$preview['changes'] ? 'Nothing would change on the Storefront order.' : null), 'items' => $items,
        ];
    }

    private static function edited(PalletSyncConflict $conflict, Order $order, SalesOrder $so): array
    {
        $isCanceled = OrderSync::isCanceled($order);
        $wanted     = OrderLines::wanted($order);
        $current    = OrderLines::current($so);
        $rows       = OrderLines::differences($isCanceled ? [] : $wanted['lines'], $current);
        $same       = collect($current)->reject(fn ($line, $key) => collect($rows)->contains('key', $key))->map(fn ($line, $key) => ['key' => $key, 'name' => $line['items'][0]->product?->name, 'storefront' => $line['quantity'], 'pallet' => $line['quantity']])->values()->all();
        $progress   = Fulfilment::progress([$so])[$so->uuid];
        $less       = (int) collect($rows)->sum(fn ($row) => max(0, $row['pallet'] - $row['storefront']));
        $picked     = Selling::picked($so);
        $address    = OrderLines::address($order);
        // what applying would do, tried and taken back
        $tried = null;
        $why   = null;
        try {
            $units = [];
            foreach ($rows as $row) {
                $left = max(0, $row['pallet'] - $row['storefront']);
                foreach ($current[$row['key']]['items'] ?? [] as $item) {
                    $take                            = min($left, OrderAllocation::outstanding($item));
                    $take > 0 && $units[$item->uuid] = $take;
                    $left -= $take;
                }
                if ($left > 0) {
                    throw new \RuntimeException("{$left} of {$row['name']} have shipped already. Keep Pallet, and take them back as a return.");
                }
            }
            $tried = $units && Rights::refusal('pallet cancel sales-order') === null ? SalesCancelling::preview($so, ['units' => $units, 'reason' => 'Changed on Storefront']) : null;
        } catch (\RuntimeException $refused) {
            $why = $refused->getMessage();
        }

        return [
            'is_canceled'   => $isCanceled, 'lines' => [...$rows, ...$same], 'totals' => ['storefront' => $isCanceled ? 0 : $wanted['total'], 'pallet' => (int) $so->total], 'currency' => $order->getMeta('currency'),
            'ship_to'       => ['storefront' => $address ? implode(', ', array_filter([$address['line'] ?? null, $address['city'] ?? null])) : null, 'pallet' => $so->ship_to ? implode(', ', array_filter([data_get($so->ship_to, 'line'), data_get($so->ship_to, 'city')])) : null],
            'progress'      => array_intersect_key($progress, array_flip(['stage', 'picked', 'packed', 'shipped', 'packages'])), 'less' => $less, 'more' => (int) collect($rows)->sum(fn ($row) => max(0, $row['storefront'] - $row['pallet'])), 'left' => max(0, (int) collect($current)->sum('quantity') - $less), 'picked' => (int) $picked->sum(),
            'writes'        => $tried ? ['released' => (int) collect($tried['released'])->sum('units'), 'put_backs' => array_map(fn ($back) => ['units' => $back['units'], 'to' => $back['to'], 'product' => $back['product']], $tried['put_backs'])] : ['released' => 0, 'put_backs' => []],
            'apply_refusal' => $why, 'keep' => $isCanceled ? null : static::price($order, array_map(fn ($line) => $line['quantity'], $current)),
            'can_message'   => !OrderChat::isClosed($order) && (bool) OrderChat::customerUserUuid($order),
            'refusals'      => ['apply' => $less > 0 ? Rights::refusalOf('pallet update sales-order', 'pallet cancel sales-order') : Rights::refusal('pallet update sales-order'), 'keep' => Rights::refusalOf('pallet update sales-order', 'storefront update order'), 'ask' => Rights::refusalOf('pallet update sales-order', 'storefront update order')],
        ];
    }

    /* ── Resolving ──────────────────────────────────────────────────────── */

    /**
     * @param array{how: string, warehouse_uuid?: ?string, confirm_amount?: ?int, settlement?: ?string, tell?: bool, message?: ?string} $data
     */
    public static function resolve(PalletSyncConflict $conflict, array $data): PalletSyncConflict
    {
        // one at a time for an order, and on what it is then: two people, or two clicks, never refund twice
        return Cache::lock("storefront:pallet-conflict:{$conflict->order_uuid}", 120)->block(20, fn () => static::settleBy($conflict->refresh(), $data));
    }

    private static function settleBy(PalletSyncConflict $conflict, array $data): PalletSyncConflict
    {
        $how = (string) data_get($data, 'how');
        if (!in_array($how, self::RESOLUTIONS[$conflict->kind] ?? [], true)) {
            throw new \RuntimeException('Choose how to resolve it.');
        }
        if ($conflict->status !== 'open') {
            throw new \RuntimeException('This was already resolved.', 409);
        }
        $order = static::order($conflict) ?? throw new \RuntimeException('The Storefront order could not be found.');
        $row   = PalletOrderSync::where('order_uuid', $conflict->order_uuid)->firstOrFail();
        if ($conflict->kind === 'unlinked') {
            return static::retry($conflict, $row);
        }
        $so = SalesOrder::with('items')->where('uuid', $conflict->sales_order_uuid)->first() ?? throw new \RuntimeException('The sales order could not be found.');

        match ($how) {
            'second', 'backorder' => static::decide($conflict, $row, $order, $so, $how, $data),
            'cancel'              => static::giveBack($conflict, $row, $order, $so, $data),
            'apply'               => static::apply($conflict, $row, $order, $so),
            'keep'                => static::keep($conflict, $row, $order, $so, $data),
            'ask'                 => static::ask($conflict, $row, $order, $so, $data),
        };
        static::rest($conflict);

        return $conflict->refresh();
    }

    private static function decide(PalletSyncConflict $conflict, PalletOrderSync $row, Order $order, SalesOrder $so, string $how, array $data): void
    {
        Rights::require('pallet allocate sales-order');
        $from = $how === 'second' ? (data_get($data, 'warehouse_uuid') ?: throw new \RuntimeException('Choose the warehouse to ship from.')) : null;
        OrderSync::alone($order->uuid, function () use ($so, $how, $from) {
            \Illuminate\Support\Facades\DB::transaction(function () use ($so, $how, $from) {
                foreach (OrderSync::shortLines($so) as $line) {
                    $done = Backorders::decide($so, SalesOrderItem::where('uuid', $line['item_uuid'])->firstOrFail(), $how === 'second' ? ['kind' => 'second', 'warehouse_uuid' => $from] : ['kind' => 'partial']);
                    if ($how === 'second' && ($done['held'] ?? 0) < $line['short']) {
                        throw new \RuntimeException("There are not enough {$line['name']} there any more. Look again and choose another way.", 409);
                    }
                }
            });
        });
        static::close($conflict, $how, ['warehouse_uuid' => $from]);
        $units = (int) collect((array) data_get($conflict->data, 'lines', []))->sum('short');
        if ($how === 'backorder') {
            $order->updateMeta('pallet', array_merge((array) $order->getMeta('pallet', []), ['status' => 'backordered', 'backordered' => $units]));
            OrderSync::mark($row, ['status' => 'synced'], ['text' => 'backordered']);
            // the customer hears of it only when the person resolving it said so
            if (filter_var(data_get($data, 'tell'), FILTER_VALIDATE_BOOLEAN) && $order->customer) {
                $order->customer->notify(new StorefrontOrderActivity($order, 'Backordered', trim((string) data_get($data, 'message')) ?: null));
            }
        }
        OrderSync::log($row, 'resolved', $how, ['number' => $so->order_number, 'units' => $units, 'warehouse' => $from ? Warehouse::withOnly([])->where('uuid', $from)->value('name') : null]);
    }

    /** Takes the short units off the Storefront order, with the refund that was confirmed, then off the sales order. */
    private static function giveBack(PalletSyncConflict $conflict, PalletOrderSync $row, Order $order, SalesOrder $so, array $data): void
    {
        Rights::require('pallet cancel sales-order', 'storefront update order');
        $lines = OrderSync::shortLines($so);
        if (!$lines) {
            throw new \RuntimeException('Nothing is short any more. Close this and look again.', 409);
        }
        $refund = static::refund($order, $so, $lines);
        static::change($order, $refund, $data, 'Out of stock');
        static::close($conflict, 'cancel', ['amount' => $refund['amount'], 'method' => data_get($data, 'settlement') ?: $refund['method']]);
        static::after($row, $so);
        OrderSync::log($row, 'resolved', 'cancel', ['number' => $so->order_number, 'units' => (int) collect($lines)->sum('short'), 'amount' => $refund['amount'], 'currency' => $refund['currency']]);
    }

    private static function apply(PalletSyncConflict $conflict, PalletOrderSync $row, Order $order, SalesOrder $so): void
    {
        Rights::require('pallet update sales-order');
        $isLess = OrderSync::isCanceled($order) || collect(OrderLines::differences(OrderLines::wanted($order)['lines'], OrderLines::current($so)))->contains(fn ($line) => $line['storefront'] < $line['pallet']);
        $isLess && Rights::require('pallet cancel sales-order');
        static::awake($conflict, $so);
        static::follow($row, $so, 'resolved');
        static::close($conflict->refresh(), 'apply');
    }

    /** Puts the Storefront order back to what Pallet has, with the money that moves confirmed. */
    private static function keep(PalletSyncConflict $conflict, PalletOrderSync $row, Order $order, SalesOrder $so, array $data): void
    {
        Rights::require('pallet update sales-order', 'storefront update order');
        if (OrderSync::isCanceled($order)) {
            throw new \RuntimeException('The order was canceled on Storefront and cannot be opened again there. Apply it, or take the goods back as a return.');
        }
        $price = static::price($order, array_map(fn ($line) => $line['quantity'], OrderLines::current($so)));
        static::change($order, $price, $data, 'Already packed');
        static::awake($conflict, $so);
        static::close($conflict, 'keep', ['amount' => $price['amount'], 'direction' => $price['direction']]);
        static::after($row, $so);
        OrderSync::log($row, 'resolved', 'keep', ['number' => $so->order_number, 'amount' => $price['amount'], 'currency' => $price['currency'], 'direction' => $price['direction']]);
    }

    /** Sends the customer a message from the store and keeps the order from shipping until it is settled. */
    private static function ask(PalletSyncConflict $conflict, PalletOrderSync $row, Order $order, SalesOrder $so, array $data): void
    {
        Rights::require('pallet update sales-order', 'storefront update order');
        $text = trim((string) data_get($data, 'message'));
        if ($text === '') {
            throw new \RuntimeException('Write what to ask the customer.');
        }
        $channel = OrderChat::isClosed($order) ? null : OrderChat::openStore($order, session('user'));
        if (!$channel) {
            throw new \RuntimeException('This order has no chat with the customer.');
        }
        $so->on_hold_at || Selling::hold($so, 'Waiting for the customer’s answer on Storefront');
        $message = ChatMessage::create(['company_uuid' => $channel->company_uuid, 'chat_channel_uuid' => $channel->uuid, 'sender_uuid' => OrderChat::join($channel, session('user'), OrderChat::ROLE_STORE)->uuid, 'content' => $text]);
        $message->load(['sender.user', 'attachments.file', 'receipts']);
        $message->notifyParticipants();
        $conflict->update(['data' => array_merge((array) $conflict->data, ['asked_at' => now()->toIso8601String(), 'asked_text' => $text, 'asked_by' => session('user')])]);
        OrderSync::log($row, 'resolved', 'ask', ['number' => $so->order_number]);
    }

    /** The order was only on hold for this. */
    private static function awake(PalletSyncConflict $conflict, SalesOrder $so): void
    {
        if (data_get($conflict->data, 'asked_at') && $so->on_hold_at) {
            Selling::resume($so);
        }
    }

    private static function retry(PalletSyncConflict $conflict, PalletOrderSync $row): PalletSyncConflict
    {
        OrderSync::alone($row->order_uuid, fn () => OrderSync::reconcile($row->order_uuid));
        $conflict->refresh();
        if ($conflict->status === 'open') {
            $names = implode(', ', array_filter(array_column((array) data_get($conflict->data, 'missing', []), 'name')));
            throw new \RuntimeException("{$names} still has no Pallet product. Link it first.");
        }

        return $conflict;
    }

    /** The same once Storefront was changed: that stands, so what fails here is kept to be tried again. */
    private static function after(PalletOrderSync $row, SalesOrder $so): void
    {
        try {
            static::follow($row, $so);
        } catch (\Throwable $e) {
            report($e);
            $row->update(['state' => 'failed', 'tries' => 0]);
            OrderSync::log($row, 'failed', 'failed', ['why' => $e instanceof \RuntimeException && !$e instanceof \Illuminate\Database\QueryException ? $e->getMessage() : 'Something went wrong. It is tried again.']);
        }
    }

    /** Brings the sales order to what the Storefront order is now. */
    private static function follow(PalletOrderSync $row, SalesOrder $so, string $event = 'edited'): void
    {
        OrderSync::alone($row->order_uuid, function () use ($row, $so, $event) {
            $order = Order::with(['payload.entities', 'payload.dropoff', 'customer'])->where('uuid', $row->order_uuid)->firstOrFail();
            $so    = $so->fresh(['items']);
            if (OrderSync::isCanceled($order)) {
                in_array($so->status, SalesOrder::ENDED, true) || OrderSync::cancel($row, $so, $event === 'resolved' ? 'resolved' : 'canceled');

                return;
            }
            OrderSync::match($row, $so, $order, OrderLines::wanted($order), StoreMaps::rules(PalletStoreMap::where('uuid', $row->map_uuid)->first()), $event);
        });
    }

    /** Changes the Storefront order the way its own console does, and only for the amount that was confirmed. */
    private static function change(Order $order, array $price, array $data, string $reason): void
    {
        if ($price['refusal']) {
            throw new \RuntimeException($price['refusal']);
        }
        if (!is_numeric(data_get($data, 'confirm_amount')) || (int) data_get($data, 'confirm_amount') !== (int) $price['amount']) {
            throw new \RuntimeException('The amount is ' . PurchaseDocument::money((int) $price['amount'], $price['currency']) . '. Check it and confirm again.', 409);
        }
        $method = data_get($data, 'settlement') ?: $price['method'];
        $tell   = filter_var(data_get($data, 'tell'), FILTER_VALIDATE_BOOLEAN);
        if ($price['is_whole']) {
            $answer = app(OrderController::class)->rejectOrder(new Request(['order' => $order->uuid, 'reason' => $reason, 'refund' => true, 'settlement' => $method]));
            if ($answer instanceof JsonResponse && $answer->getStatusCode() >= 400) {
                throw new \RuntimeException(data_get($answer->getData(true), 'errors.0') ?? data_get($answer->getData(true), 'error') ?? 'Storefront could not cancel the order.');
            }

            return;
        }
        OrderEditor::apply($order, ['items' => $price['items'], 'confirm_total' => $price['total'], 'settlement' => $method, 'notify_customer' => $tell, 'notify_driver' => false]);
    }
}
