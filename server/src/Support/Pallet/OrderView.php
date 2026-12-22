<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Support\OrderAllocation;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Support\OrderPayments;

/** What Pallet's sales order list and document show of the store's order behind one. */
class OrderView
{
    /** A row of the list: read from the order itself, so a page of orders asks nothing more. */
    public static function row(SalesOrder $order): ?array
    {
        $from = $order->channel === OrderSync::CHANNEL ? data_get($order->meta, 'storefront') : null;

        return $from ? ['id' => data_get($from, 'order_id')] : null;
    }

    public static function document(SalesOrder $so): ?array
    {
        $row   = $so->channel === OrderSync::CHANNEL && StoreMaps::ready() ? PalletOrderSync::where('sales_order_uuid', $so->uuid)->first() : null;
        $order = $row ? Order::with(['customer', 'transaction'])->where('uuid', $row->order_uuid)->first() : null;
        if (!$order) {
            return null;
        }
        $payment = OrderPayments::summary($order);
        $fields  = (array) $row->fields;
        $open    = PalletSyncConflict::where('order_uuid', $row->order_uuid)->where('status', 'open')->get(['uuid', 'kind', 'data']);
        $isOpen  = fn (string ...$kinds) => $open->whereIn('kind', $kinds)->isNotEmpty();
        $state   = fn (string $field, string $fallback = 'synced') => ['at' => data_get($fields, "{$field}.at"), 'state' => data_get($fields, "{$field}.state", $fallback), 'text' => data_get($fields, "{$field}.text")];

        return [
            'order'     => ['uuid' => $order->uuid, 'id' => $order->public_id, 'at' => $order->created_at?->toIso8601String(), 'status' => $order->status], 'store' => $order->getMeta('storefront'), 'network' => $order->getMeta('storefront_network'), 'customer' => $order->customer?->name,
            'payment'   => ['state' => $payment['state'], 'method' => $payment['method_label'], 'amount' => $payment['total'], 'currency' => $payment['currency'], 'refunded' => $payment['amount_refunded'], 'at' => $payment['amount_paid'] > 0 ? $order->created_at?->toIso8601String() : null],
            'is_pickup' => (bool) $order->getMeta('is_pickup'), 'ship_by' => $order->scheduled_at?->toIso8601String(), 'holds' => ['checkout' => (int) data_get($row->data, 'checkout_units'), 'order' => (int) OrderAllocation::holdsOf($so)->sum('quantity')], 'is_started' => OrderSync::isStarted($so), 'state' => $row->state, 'error' => data_get($row->data, 'error'),
            'conflicts' => $open->map(fn ($one) => ['uuid' => $one->uuid, 'kind' => $one->kind, 'is_canceled' => (bool) data_get($one->data, 'is_canceled')])->values()->all(),
            'fields'    => [
                ['field' => 'lines', 'way' => 'in', 'is_open' => $isOpen('edited', 'unlinked')] + $state('lines'),
                ['field' => 'ship_to', 'way' => 'in', 'is_open' => false] + $state('ship_to'),
                ['field' => 'status', 'way' => 'back', 'is_open' => false] + $state('status'),
                ['field' => 'tracking', 'way' => 'back', 'is_open' => false] + $state('tracking', 'on_ship'),
                ['field' => 'payment', 'way' => 'in', 'is_open' => false] + array_merge($state('payment'), ['state' => $payment['state']]),
            ],
        ];
    }

    /** What the sync did to this order, for its Activity tab. */
    public static function timeline(SalesOrder $so): array
    {
        if ($so->channel !== OrderSync::CHANNEL || !StoreMaps::ready()) {
            return [];
        }

        return PalletSyncLog::where('sales_order_uuid', $so->uuid)->orderBy('id')->limit(200)->get()->map(fn ($entry) => [
            'kind' => 'storefront', 'label' => 'Storefront', 'action' => static::sentence($entry), 'id' => "storefront-{$entry->id}", 'at' => $entry->created_at?->toIso8601String(), 'by' => null, 'why' => data_get($entry->data, 'why'), 'meta' => ['order' => $entry->order_id],
        ])->all();
    }

    private static function sentence(PalletSyncLog $entry): string
    {
        return match (true) {
            $entry->result === 'created'  => 'Came from Storefront',
            $entry->result === 'conflict' => ['oversold' => 'Short of stock for Storefront', 'edited' => 'Changed on Storefront after picking started', 'unlinked' => 'Storefront added a product that is not linked'][data_get($entry->data, 'kind')] ?? 'Differs from Storefront',
            $entry->result === 'applied'  => 'Storefront change applied',
            $entry->result === 'canceled' => 'Canceled on Storefront',
            $entry->result === 'sent'     => ['shipped' => 'Storefront told it shipped', 'delivered' => 'Storefront told it was delivered', 'undone' => 'Storefront told the shipment was undone'][$entry->event] ?? 'Storefront told',
            $entry->event === 'resolved'  => ['second' => 'Conflict resolved: ships from another warehouse', 'backorder' => 'Conflict resolved: backordered', 'cancel' => 'Conflict resolved: canceled and refunded on Storefront', 'keep' => 'Conflict resolved: Storefront changed back', 'ask' => 'Customer asked on Storefront'][$entry->result] ?? 'Conflict resolved',
            default                       => 'Storefront sync failed',
        };
    }

    /** `?storefront_sync=conflict` on the list. */
    public static function filter($orders, string $state)
    {
        if (!StoreMaps::ready()) {
            return $orders;
        }
        $open = PalletSyncConflict::where('company_uuid', session('company'))->where('status', 'open')->whereNotNull('sales_order_uuid')->limit(2000)->pluck('sales_order_uuid');

        return $state === 'conflict' ? $orders->whereIn('uuid', $open) : $orders->where('channel', OrderSync::CHANNEL)->whereNotIn('uuid', $open);
    }
}
