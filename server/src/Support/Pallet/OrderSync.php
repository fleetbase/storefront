<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Support\Holds;
use Fleetbase\Pallet\Support\OrderAllocation;
use Fleetbase\Pallet\Support\Packing;
use Fleetbase\Pallet\Support\SalesCancelling;
use Fleetbase\Pallet\Support\Selling;
use Fleetbase\Storefront\Models\Checkout;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletStoreMap;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Support\AppReview;
use Fleetbase\Storefront\Support\OrderPayments;
use Fleetbase\Storefront\Support\Storefront;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Keeps the orders of mapped stores in step with Pallet: holds while a customer pays, a sales order once there is an
 * order, its edits and its cancellation.
 *
 * The store side only says that something happened (`checkout()`, `order()`); the work is queued after the commit and
 * never throws, so nothing here can stop a checkout, a payment or an order. Every job compares the two sides and does
 * what is missing, so running one twice changes nothing.
 */
class OrderSync
{
    public const CHANNEL = 'storefront';

    /** Fields of the sales order the store keeps; see `locks()`. */
    public const LOCKED = ['customer_uuid', 'ship_to', 'prices', 'payment'];

    private const TRIES = 5;

    /** The sync itself writes what it keeps from everybody else. */
    protected static bool $isWriting = false;

    /* ── What Storefront calls ──────────────────────────────────────────── */

    /** A checkout started, was priced again, or ended. */
    public static function checkout(?string $uuid): void
    {
        static::later($uuid, 'holdFor');
    }

    /** An order was placed, edited or canceled. */
    public static function order(?string $uuid): void
    {
        static::later($uuid, 'reconcile');
    }

    private static function later(?string $uuid, string $job): void
    {
        try {
            if ($uuid && StoreMaps::ready() && PalletStoreMap::where('is_active', true)->exists()) {
                dispatch(static function () use ($uuid, $job) {
                    OrderSync::attempt($uuid, $job);
                })->afterCommit();
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** Runs a job and keeps what went wrong. @param 'holdFor'|'reconcile' $job */
    public static function attempt(string $uuid, string $job): void
    {
        try {
            static::alone($uuid, fn () => static::$job($uuid));
        } catch (\Throwable $e) {
            report($e);
            try {
                static::failed($uuid, $job, $e);
            } catch (\Throwable $again) {
                report($again);
            }
        }
    }

    /** Runs something on an order while no job does. */
    public static function alone(string $uuid, callable $do): mixed
    {
        return Cache::lock("storefront:pallet-sync:{$uuid}", 60)->block(15, $do);
    }

    private static function failed(string $uuid, string $job, \Throwable $why): void
    {
        $order = $job === 'reconcile' ? Order::where('uuid', $uuid)->first() : null;
        $map   = $order ? StoreMaps::forOrder($order) : null;
        if (!$map) {
            return;
        }
        $row = static::row($order, $map);
        $row->fill(['state' => 'failed', 'tries' => $row->tries + 1, 'data' => array_merge((array) $row->data, ['error' => static::sentence($why)])])->save();
        static::log($row, 'failed', 'failed', ['why' => static::sentence($why)]);
    }

    /** What to tell staff: a refusal in its own words, anything else without its inner details. */
    private static function sentence(\Throwable $why): string
    {
        return get_class($why) === \RuntimeException::class ? $why->getMessage() : 'Something went wrong. It is tried again.';
    }

    /** Runs something as the organization, whoever is asking. */
    public static function within(string $company, callable $do): mixed
    {
        $before = session('company');
        session(['company' => $company]);
        try {
            return $do();
        } finally {
            session(['company' => $before]);
        }
    }

    /* ── Checkout ───────────────────────────────────────────────────────── */

    /** The checkout's holds, as they should be now: what its cart takes, or nothing once it ended. */
    public static function holdFor(string $uuid): void
    {
        $checkout = Checkout::withTrashed()->where('uuid', $uuid)->first();
        if (!$checkout) {
            return;
        }
        static::within((string) $checkout->company_uuid, function () use ($checkout) {
            // an order took them over, or is about to
            if ($checkout->order_uuid || PalletOrderSync::where('checkout_uuid', $checkout->uuid)->exists()) {
                return;
            }
            $cart    = $checkout->cartAtCheckout() ?? $checkout->cart;
            $items   = $checkout->trashed() ? collect() : collect($cart?->items ?? []);
            $network = $checkout->network_uuid;
            $stores  = ProductLink::table('stores')->whereIn('public_id', $items->map(fn ($item) => data_get($item, 'store_id'))->filter()->unique())->pluck('uuid', 'public_id');
            $plans   = $items->groupBy(fn ($item) => $stores[data_get($item, 'store_id')] ?? $checkout->store_uuid)->map(function ($mine, $store) use ($network) {
                $map = StoreMaps::for($store, $network);

                return $map && $map->company_uuid === session('company') && StoreMaps::rules($map)['reserve'] ? ['map' => $map, 'lines' => static::cartLines($mine)] : null;
            })->filter();

            $wanted = $plans->flatMap(fn ($plan) => collect($plan['lines'])->map(fn ($line) => $line + ['map' => $plan['map']]))->values();
            $held   = static::holdsOf($checkout->uuid);
            $sum    = fn ($rows, $product) => $rows->groupBy($product)->map(fn ($same) => (int) $same->sum('quantity'))->sortKeys()->all();
            $isSame = $sum($wanted, fn ($line) => "{$line['map']->warehouse_uuid}|{$line['product_uuid']}|{$line['variant_uuid']}") === $sum($held, fn ($hold) => "{$hold->warehouse_uuid}|{$hold->product_uuid}|{$hold->variant_uuid}");
            if ($isSame && ($held->isEmpty() || $held->min('expires_at')?->gt(now()->addMinute()))) {
                return;
            }

            $logged  = PalletSyncLog::where('checkout_uuid', $checkout->uuid)->where('event', 'checkout')->first();
            $minutes = $wanted->map(fn ($line) => StoreMaps::rules($line['map'])['hold_minutes'])->min();
            $ends    = $minutes ? now()->addMinutes($minutes) : null;
            $units   = 0;
            $lines   = [];
            DB::transaction(function () use ($held, $wanted, $checkout, $ends, &$units, &$lines) {
                foreach ($held as $hold) {
                    Holds::release($hold, null, 'Checkout changed or ended');
                }
                foreach ($wanted as $line) {
                    $got     = static::hold($checkout, $line, $ends);
                    $units += $got;
                    $lines[] = ['name' => $line['name'], 'sku' => $line['sku'], 'asked' => $line['quantity'], 'held' => $got];
                }
            });
            if ($wanted->isEmpty()) {
                $logged?->update(['expires_at' => null, 'result' => 'ended']);

                return;
            }
            $entry = ['company_uuid' => session('company'), 'map_uuid' => $wanted[0]['map']->uuid, 'checkout_uuid' => $checkout->uuid, 'order_id' => $checkout->public_id, 'event' => 'checkout', 'result' => $units > 0 ? 'held' : 'nothing', 'data' => ['units' => $units, 'lines' => $lines, 'minutes' => $minutes, 'ends' => $ends?->toIso8601String()], 'expires_at' => $units > 0 ? $ends : null];
            $logged ? $logged->update($entry) : PalletSyncLog::create($entry);
        });
    }

    /** A cart's items in Pallet's products, one line per product and variant. What is not linked holds nothing. */
    private static function cartLines(Collection $items): array
    {
        $found = OrderLines::resolve($items->map(fn ($item) => ['product_id' => data_get($item, 'product_id'), 'name' => data_get($item, 'name'), 'quantity' => max(1, (int) data_get($item, 'quantity', 1)), 'options' => OrderLines::options(data_get($item, 'variants', []))]))['found'];

        return $found->filter(fn ($item) => ProductLink::current($item['product'])['reserve_on_order'])->groupBy('key')->map(fn ($same) => ['product_uuid' => $same[0]['product']->uuid, 'variant_uuid' => $same[0]['variant']?->uuid, 'name' => $same[0]['name'], 'sku' => $same[0]['variant']?->sku ?: $same[0]['product']->sku, 'quantity' => (int) $same->sum('quantity')])->values()->all();
    }

    /** Holds what is free of a line, up to what was asked: a customer is never stopped for it. */
    private static function hold(Checkout $checkout, array $line, $ends): int
    {
        $units = min($line['quantity'], (int) Holds::rows($line['product_uuid'], $line['variant_uuid'], $line['map']->warehouse_uuid, null, true)->sum('available_quantity'));
        if ($units > 0) {
            Holds::hold([
                'product_uuid' => $line['product_uuid'], 'variant_uuid' => $line['variant_uuid'], 'warehouse_uuid' => $line['map']->warehouse_uuid, 'quantity' => $units, 'type' => 'hard', 'expires_at' => $ends, 'held_for' => 'checkout', 'note' => "Checkout {$checkout->public_id} on Storefront",
                'meta'         => ['source' => 'storefront', 'storefront_checkout_uuid' => $checkout->uuid, 'storefront_store_uuid' => $line['map']->store_uuid],
            ]);
        }

        return $units;
    }

    /** What a checkout still holds. @return Collection<int, InventoryReservation> */
    public static function holdsOf(?string $checkout): Collection
    {
        return $checkout ? InventoryReservation::where('company_uuid', session('company'))->where('status', 'active')->whereNull('sales_order_uuid')->where('meta->storefront_checkout_uuid', $checkout)->orderBy('id')->get() : collect();
    }

    /** Lets holds go that ran out, and says so. */
    public static function expire(): int
    {
        $done = 0;
        foreach (PalletSyncLog::where('event', 'checkout')->whereNotNull('expires_at')->where('expires_at', '<=', now())->orderBy('id')->limit(200)->get() as $entry) {
            try {
                $done += static::within($entry->company_uuid, function () use ($entry) {
                    $entry->update(['expires_at' => null]);
                    if (PalletOrderSync::where('checkout_uuid', $entry->checkout_uuid)->exists()) {
                        return 0;
                    }
                    static::holdsOf($entry->checkout_uuid)->each(fn ($hold) => Holds::release($hold, null, 'Checkout hold expired'));
                    PalletSyncLog::create(['company_uuid' => $entry->company_uuid, 'map_uuid' => $entry->map_uuid, 'checkout_uuid' => $entry->checkout_uuid, 'order_id' => $entry->order_id, 'event' => 'expired', 'result' => 'released', 'data' => ['units' => (int) data_get($entry->data, 'units')]]);

                    return 1;
                });
            } catch (\Throwable $e) {
                report($e);
            }
        }

        return $done;
    }

    /* ── The order ──────────────────────────────────────────────────────── */

    /** Puts Pallet in step with an order: makes its sales order, changes it or cancels it, or raises a conflict. */
    public static function reconcile(string $uuid): ?PalletOrderSync
    {
        $order = Order::with(['payload.entities', 'payload.dropoff', 'customer'])->where('uuid', $uuid)->first();
        if (!$order || !$order->getMeta('storefront_id') && !$order->getMeta('is_master_order')) {
            return null;
        }
        // a cart over several stores: an order for each, and one that only delivers them
        if ($order->getMeta('is_master_order')) {
            foreach (Order::whereIn('public_id', (array) $order->getMeta('related_orders', []))->pluck('uuid') as $one) {
                static::attempt($one, 'reconcile');
            }

            return null;
        }
        if (AppReview::isReviewOrder($order) || Storefront::isBookingOrder($order)) {
            return null;
        }

        return static::within($order->company_uuid, function () use ($order) {
            $known = PalletOrderSync::where('order_uuid', $order->uuid)->first();
            $map   = $known?->map_uuid ? PalletStoreMap::where('uuid', $known->map_uuid)->first() : StoreMaps::forOrder($order);
            // orders that were there before the store was mapped stay out of it
            if (!$map || (!$known && (!$map->is_active || $order->created_at->lt($map->started_at)))) {
                return null;
            }
            $row = $known ?? static::row($order, $map);
            $so  = static::salesOrder($row);

            static::$isWriting = true;
            try {
                $so ? static::follow($row, $map, $order, $so) : static::create($row, $map, $order);
            } finally {
                static::$isWriting = false;
            }

            return $row->refresh();
        });
    }

    public static function row(Order $order, PalletStoreMap $map): PalletOrderSync
    {
        return PalletOrderSync::firstOrCreate(['order_uuid' => $order->uuid], [
            'company_uuid'  => $order->company_uuid, 'map_uuid' => $map->uuid, 'order_id' => $order->public_id, 'state' => 'new', 'tries' => 0,
            'checkout_uuid' => ($checkout = $order->getMeta('checkout_id')) ? Checkout::withTrashed()->where('public_id', $checkout)->value('uuid') : null,
        ]);
    }

    /** The order's sales order, also when the row lost it: one made before a crash is found, not made again. */
    public static function salesOrder(PalletOrderSync $row): ?SalesOrder
    {
        $order = SalesOrder::where('company_uuid', $row->company_uuid)->where('channel', self::CHANNEL)->where(fn ($any) => $any->where('uuid', $row->sales_order_uuid ?? '')->orWhere('meta->storefront->order_uuid', $row->order_uuid))->first();
        if ($order && $row->sales_order_uuid !== $order->uuid) {
            $row->update(['sales_order_uuid' => $order->uuid]);
        }

        return $order;
    }

    /** When an order of this store becomes a sales order. The one place to change that. */
    public static function isDue(Order $order, array $rules): bool
    {
        return $rules['create_on'] === 'placed' || OrderPayments::isCashOnDelivery($order) || (int) $order->getMeta('total', 0) <= 0 || OrderPayments::summary($order)['amount_paid'] > 0;
    }

    public static function isCanceled(Order $order): bool
    {
        return in_array((string) $order->status, ['canceled', 'cancelled', 'order_canceled'], true);
    }

    private static function create(PalletOrderSync $row, PalletStoreMap $map, Order $order): void
    {
        $rules = StoreMaps::rules($map);
        if (static::isCanceled($order)) {
            if ($row->state !== 'canceled') {
                static::holdsOf($row->checkout_uuid)->each(fn ($hold) => Holds::release($hold, null, 'Canceled on Storefront'));
                $row->update(['state' => 'canceled']);
                static::log($row, 'canceled', 'not_created');
                Conflicts::settle($row, null, 'canceled');
            }

            return;
        }
        if (!static::isDue($order, $rules)) {
            $row->state !== 'waiting' && static::log($row, 'placed', 'waiting');
            $row->update(['state' => 'waiting']);

            return;
        }
        $wanted = OrderLines::wanted($order);
        if (!$wanted['lines'] && !$wanted['missing']) {
            return;
        }
        $event = OrderPayments::isCashOnDelivery($order) || $rules['create_on'] === 'placed' ? 'placed' : 'paid';
        if ($wanted['missing']) {
            $row->update(['state' => 'conflict']);
            Conflicts::raise($row, 'unlinked', ['missing' => $wanted['missing']], $event);

            return;
        }

        $result = DB::transaction(function () use ($row, $rules, $order, $wanted, $map) {
            $so = Selling::save(null, static::header($order, $wanted) + [
                'channel' => self::CHANNEL, 'channel_reference' => $order->public_id, 'warehouse_uuid' => $map->warehouse_uuid, 'currency' => $order->getMeta('currency'), 'customer_note' => $order->notes, 'allow_partial' => true, 'short_rule' => 'ask',
                'meta'    => ['storefront' => ['order_uuid' => $order->uuid, 'order_id' => $order->public_id, 'checkout_uuid' => $row->checkout_uuid, 'map_uuid' => $map->uuid]],
                'lines'   => array_values($wanted['lines']),
            ]);
            $so = Selling::place($so, true);
            // in one step, so nobody else gets the units in between
            $let = static::holdsOf($row->checkout_uuid)->each(fn ($hold) => Holds::release($hold, null, "Became a hold of {$so->order_number}"))->sum('quantity');

            return ['order' => $so, 'let' => (int) $let] + static::allocate($so, $rules);
        });
        PalletSyncLog::where('checkout_uuid', $row->checkout_uuid)->whereNotNull('checkout_uuid')->where('event', 'checkout')->update(['expires_at' => null]);

        $so = $result['order'];
        $row->fill(['sales_order_uuid' => $so->uuid, 'state' => $result['short'] > 0 ? 'conflict' : 'synced', 'tries' => 0, 'data' => array_merge((array) $row->data, ['checkout_units' => $result['let'], 'held' => $result['held'], 'error' => null])])->save();
        static::mark($row, ['lines' => 'synced', 'ship_to' => 'synced', 'payment' => 'synced', 'status' => 'synced']);
        Conflicts::settle($row, 'unlinked', 'linked');
        static::log($row, $event, 'created', ['number' => $so->order_number, 'units' => array_sum(array_column($wanted['lines'], 'quantity')), 'held' => $result['held'], 'from_checkout' => $result['let'], 'why' => $result['why']]);
        $result['short'] > 0 && static::short($row, $so, $event);
    }

    /** What of the order is in the sales order's head. */
    private static function header(Order $order, array $wanted): array
    {
        $customer = $order->customer;
        // the customer of a network can belong to its operator, not to the store's organization
        $isOurs = $customer && Contact::where('company_uuid', session('company'))->where('uuid', $customer->uuid)->exists();

        return [
            'contact'         => ['name' => $customer?->name, 'email' => $customer?->email, 'phone' => $customer?->phone], 'ship_to' => OrderLines::address($order), 'shipping' => $wanted['shipping'],
            'delivery_method' => $order->getMeta('is_pickup') ? 'pickup' : 'own_fleet', 'ship_by' => $order->scheduled_at?->toIso8601String(),
        ] + ($isOurs ? ['customer_uuid' => $customer->uuid] : []);
    }

    /** Holds stock for the order. What stops it is told, not thrown: the order stays to be allocated by hand. @return array{held: int, short: int, why: ?string} */
    private static function allocate(SalesOrder $so, array $rules): array
    {
        if (!$rules['convert']) {
            return ['held' => 0, 'short' => 0, 'why' => null];
        }
        try {
            $done = OrderAllocation::allocate($so, ['short' => 'ask', 'from' => 'Storefront']);

            return ['held' => $done['held'], 'short' => $done['short'], 'why' => null];
        } catch (\RuntimeException $refused) {
            if ($refused instanceof \Illuminate\Database\QueryException) {
                throw $refused;
            }

            return ['held' => 0, 'short' => 0, 'why' => $refused->getMessage()];
        }
    }

    private static function short(PalletOrderSync $row, SalesOrder $so, string $event): void
    {
        $lines = static::shortLines($so);
        $lines ? Conflicts::raise($row, 'oversold', ['lines' => $lines], $event) : $row->update(['state' => 'synced']);
    }

    /** Lines of the order there is no stock for and nobody decided about. */
    public static function shortLines(SalesOrder $so): array
    {
        $entry = OrderAllocation::forCompany($so->company_uuid)->firstWhere('uuid', $so->uuid);
        $items = $so->items()->with(['product', 'variant'])->get()->keyBy('uuid');

        return collect($entry['lines'] ?? [])->filter(fn ($line) => $line['short'] > 0 && !data_get($line['decision'], 'kind') && isset($items[$line['item_uuid']]))->map(fn ($line) => [
            'item_uuid' => $line['item_uuid'], 'product_uuid' => $line['product_uuid'], 'variant_uuid' => $line['variant_uuid'], 'name' => Selling::line($items[$line['item_uuid']])['name'], 'sku' => Selling::line($items[$line['item_uuid']])['sku'], 'ordered' => (int) $line['ordered'], 'short' => (int) $line['short'],
        ])->values()->all();
    }

    /* ── After it exists ────────────────────────────────────────────────── */

    /** Whether somebody already picks, or has. */
    public static function isStarted(SalesOrder $so): bool
    {
        return $so->items->sum('quantity_fulfilled') > 0 || Selling::picked($so)->sum() > 0 || Selling::stops($so)->whereHas('pickList', fn ($list) => $list->where('status', 'in_progress'))->exists();
    }

    /** The store changed or canceled an order that is in Pallet. */
    private static function follow(PalletOrderSync $row, PalletStoreMap $map, Order $order, SalesOrder $so): void
    {
        $rules = StoreMaps::rules($map);
        if (static::isCanceled($order)) {
            if (in_array($so->status, SalesOrder::ENDED, true)) {
                $row->state !== 'canceled' && $so->status === 'cancelled' && $row->update(['state' => 'canceled']);
                Conflicts::settle($row, null, 'canceled');

                return;
            }
            if (static::isStarted($so) || !$rules['edits']) {
                Conflicts::raise($row, 'edited', ['is_canceled' => true, 'is_started' => static::isStarted($so)], 'canceled');
                $row->update(['state' => 'conflict']);

                return;
            }
            static::cancel($row, $so);

            return;
        }
        if (in_array($so->status, SalesOrder::ENDED, true)) {
            return;
        }

        $wanted = OrderLines::wanted($order);
        if ($wanted['missing']) {
            Conflicts::raise($row, 'unlinked', ['missing' => $wanted['missing']], 'edited');
            $row->update(['state' => 'conflict']);

            return;
        }
        $rows   = OrderLines::differences($wanted['lines'], OrderLines::current($so));
        $isMove = ($to = OrderLines::address($order)) && Selling::address($to) != $so->ship_to;
        if (!$rows) {
            // the same again: somebody changed it back, or Pallet was changed to match
            Conflicts::settle($row, 'edited', 'same_again');
            Conflicts::settle($row, 'unlinked', 'linked');
        }
        if (!$rows && !$isMove && (int) $so->total === $wanted['total']) {
            $row->state !== 'synced' && !Conflicts::isOpen($row) && $row->update(['state' => 'synced', 'tries' => 0]);

            return;
        }
        if ((!$rules['edits'] || static::isStarted($so)) && ($rows || $so->items->sum('quantity_fulfilled') > 0 || !$rules['edits'])) {
            Conflicts::raise($row, 'edited', ['lines' => $rows, 'is_started' => static::isStarted($so)], 'edited');
            $row->update(['state' => 'conflict']);

            return;
        }
        static::match($row, $so, $order, $wanted, $rules);
    }

    /**
     * Makes the sales order what the store's order is now. Units that were picked come off and go back on the shelf,
     * and a packed carton is opened to take them out.
     *
     * @return array{held: int, short: int, why: ?string}
     */
    public static function match(PalletOrderSync $row, SalesOrder $so, Order $order, array $wanted, array $rules, string $event = 'edited'): array
    {
        $wasWriting        = static::$isWriting;
        static::$isWriting = true;
        try {
            $rows   = OrderLines::differences($wanted['lines'], OrderLines::current($so));
            $result = DB::transaction(function () use ($so, $order, $wanted, $rules) {
                $so = SalesOrder::whereKey($so->getKey())->lockForUpdate()->firstOrFail();
                if (static::isStarted($so)) {
                    $less = [];
                    foreach (OrderLines::current($so) as $key => $line) {
                        $off = $line['quantity'] - (int) ($wanted['lines'][$key]['quantity'] ?? 0);
                        foreach ($line['items']->reverse() as $item) {
                            $take                           = min(max(0, $off), OrderAllocation::outstanding($item));
                            $take > 0 && $less[$item->uuid] = $take;
                            $off -= $take;
                        }
                        if ($off > 0) {
                            throw new \RuntimeException("{$off} of {$line['items'][0]->product?->name} have shipped already. Take them back as a return.");
                        }
                    }
                    if ($less) {
                        SalesCancelling::cancel($so, ['units' => $less, 'reason' => 'Changed on Storefront', 'by_rule' => true]);
                        static::unpack($so);
                        $so = $so->fresh();
                    }
                }
                if (!in_array($so->status, SalesOrder::ENDED, true)) {
                    $so = Selling::save($so, static::header($order, $wanted) + ['lines' => static::merged($so, $wanted['lines'])]);
                }

                return ['order' => $so] + static::allocate($so, $rules);
            });
        } finally {
            static::$isWriting = $wasWriting;
        }
        $row->fill(['state' => $result['short'] > 0 ? 'conflict' : 'synced', 'tries' => 0, 'data' => array_merge((array) $row->data, ['error' => null])])->save();
        static::mark($row, ['lines' => 'synced', 'ship_to' => 'synced', 'payment' => 'synced']);
        Conflicts::settle($row, 'unlinked', 'linked');
        static::log($row, $event, 'applied', ['number' => $so->order_number, 'changes' => $rows, 'why' => $result['why']]);
        $result['short'] > 0 ? static::short($row, $result['order'], $event) : Conflicts::settle($row, 'oversold', 'in_stock');

        return $result;
    }

    /** The sales order's lines with the store's units and prices. */
    private static function merged(SalesOrder $so, array $wanted): array
    {
        $lines = [];
        foreach (OrderLines::current($so) as $key => $line) {
            $left  = (int) ($wanted[$key]['quantity'] ?? 0);
            $last  = $line['items']->count() - 1;
            foreach ($line['items']->values() as $at => $item) {
                $now   = Selling::line($item);
                $units = $at === $last ? $left : min($left, $now['quantity']);
                $left -= $units;
                if ($units > 0) {
                    $lines[] = ['quantity' => $units, 'unit_price' => $wanted[$key]['unit_price'] ?? $now['unit_price']] + $now;
                }
            }
        }

        return [...$lines, ...array_values(array_diff_key($wanted, OrderLines::current($so)))];
    }

    /** Opens the cartons of an order whose packed units were taken off, so the station sees it has to be packed again. */
    private static function unpack(SalesOrder $so): void
    {
        $show = Packing::show($so->fresh());
        if (!collect($show['issues'])->contains('kind', 'over')) {
            return;
        }
        $over = collect($show['lines'])->filter(fn ($line) => $line['packed'] > $line['picked']);
        // the person taking units off an order does not have to be one who packs
        $user = session('user');
        session(['user' => null]);
        try {
            foreach ($show['cartons'] as $carton) {
                $mine = collect($carton['items'])->filter(fn ($item) => $over->contains('key', $item['key']));
                $mine->isNotEmpty() && $carton['status'] !== 'open' && Packing::edit($so, $carton['uuid'], ['status' => 'open']);
            }
        } finally {
            session(['user' => $user]);
        }
    }

    public static function cancel(PalletOrderSync $row, SalesOrder $so, string $event = 'canceled'): array
    {
        $done = DB::transaction(function () use ($so) {
            $done = SalesCancelling::cancel($so, ['reason' => 'Customer cancelled', 'note' => 'Canceled on Storefront', 'by_rule' => true]);
            $done['put_backs'] && static::unpack($so);

            return $done;
        });
        $row->update(['state' => 'canceled']);
        static::mark($row, ['lines' => 'synced', 'status' => 'synced']);
        static::log($row, $event, 'canceled', ['number' => $so->order_number, 'units' => $done['units'], 'put_backs' => count($done['put_backs'])]);
        Conflicts::settle($row, null, 'canceled');

        return $done;
    }

    /** Why nobody changes these on the sales order: the store keeps them. */
    public static function locks(SalesOrder $so): array
    {
        if ($so->channel !== self::CHANNEL || static::$isWriting || !PalletOrderSync::where('sales_order_uuid', $so->uuid)->exists()) {
            return [];
        }

        return array_map(fn ($field) => ['field' => $field, 'why' => 'This order came from Storefront. Change it there; Pallet follows until picking starts.'], self::LOCKED);
    }

    /* ── Every minute ───────────────────────────────────────────────────── */

    /** Ends what ran out, and does what the queue missed. */
    public static function sweep(): void
    {
        if (!StoreMaps::ready()) {
            return;
        }
        try {
            static::expire();
            $maps = PalletStoreMap::where('is_active', true)->get();
            foreach ($maps->groupBy('company_uuid') as $company => $mine) {
                // placed lately and not seen: the queue was down
                $orders = Order::where('company_uuid', $company)->where('type', 'storefront')->whereBetween('created_at', [max($mine->min('started_at'), now()->subDay()), now()->subMinutes(2)])->orderBy('created_at')->limit(200)->get(['uuid', 'meta'])->reject(fn ($order) => $order->getMeta('is_master_order'))->pluck('uuid');
                $orders->diff(PalletOrderSync::where('company_uuid', $company)->whereIn('order_uuid', $orders)->pluck('order_uuid'))->each(fn ($uuid) => static::attempt($uuid, 'reconcile'));
                $mine->filter(fn ($map) => StoreMaps::rules($map)['push'])->isNotEmpty() && Cache::add("storefront:pallet-push:{$company}", true, now()->addSeconds(290)) && static::push($company, $mine);
            }
            PalletOrderSync::where(fn ($any) => $any->where('state', 'waiting')->orWhere(fn ($again) => $again->where('state', 'failed')->where('tries', '<', self::TRIES)))->where('updated_at', '<', now()->subMinute())->orderBy('updated_at')->limit(50)->pluck('order_uuid')->each(fn ($uuid) => static::attempt($uuid, 'reconcile'));
            Conflicts::sweep();
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** Tells the mapped stores which linked products can be sold. */
    private static function push(string $company, Collection $maps): void
    {
        static::within($company, function () use ($company, $maps) {
            $maps   = $maps->filter(fn ($map) => StoreMaps::rules($map)['push']);
            $stores = $maps->pluck('store_uuid')->merge(ProductLink::table('network_stores')->whereIn('network_uuid', $maps->whereNull('store_uuid')->pluck('network_uuid'))->whereNull('deleted_at')->pluck('store_uuid'))->filter()->unique();
            $sold   = ProductLink::table('products')->whereIn('store_uuid', $stores)->whereNull('deleted_at')->pluck('uuid');
            \Fleetbase\Pallet\Models\Product::withOnly([])->where('company_uuid', $company)->whereIn('storefront_product_uuid', $sold)->pluck('uuid')->each(fn ($uuid) => ProductLink::touch($uuid));
        });
    }

    /* ── What is kept ───────────────────────────────────────────────────── */

    /** @param array<string, string> $fields field → how it stands */
    public static function mark(PalletOrderSync $row, array $fields, array $with = []): void
    {
        $now = now()->toIso8601String();
        $row->update(['fields' => array_merge((array) $row->fields, array_map(fn ($state) => ['at' => $now, 'state' => $state] + $with, $fields))]);
    }

    public static function log(PalletOrderSync $row, string $event, string $result, array $data = []): PalletSyncLog
    {
        return PalletSyncLog::create(['company_uuid' => $row->company_uuid, 'map_uuid' => $row->map_uuid, 'order_uuid' => $row->order_uuid, 'order_id' => $row->order_id, 'checkout_uuid' => $row->checkout_uuid, 'sales_order_uuid' => $row->sales_order_uuid, 'event' => $event, 'result' => $result, 'data' => array_filter($data, fn ($value) => $value !== null)]);
    }
}
