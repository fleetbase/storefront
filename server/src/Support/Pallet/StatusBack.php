<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Flow\Activity;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\FleetOps\Models\Proof;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Models\SalesReturn;
use Fleetbase\Pallet\Models\Shipment;
use Fleetbase\Pallet\Support\PurchaseDocument;
use Fleetbase\Pallet\Support\SalesReturns;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletStoreMap;
use Fleetbase\Storefront\Support\OrderInsights;

/**
 * What Pallet tells the store about an order: that it shipped, with its tracking, and that it was delivered, with the
 * proof. The customer hears of it the way they hear of any step of their order.
 */
class StatusBack
{
    private static function row(?SalesOrder $so): ?PalletOrderSync
    {
        return $so && $so->channel === OrderSync::CHANNEL ? PalletOrderSync::where('sales_order_uuid', $so->uuid)->first() : null;
    }

    private static function isOn(PalletOrderSync $row): bool
    {
        return (bool) StoreMaps::rules(PalletStoreMap::withTrashed()->where('uuid', $row->map_uuid)->first())['status_back'];
    }

    /**
     * The order the customer placed is already one in Fleet-Ops, so our own driver delivers that one and nobody is sent
     * twice. It is collected at the warehouse the goods leave from, unless a driver set off or it collects at several stores.
     */
    public static function delivery(SalesOrder $so, Shipment $shipment): ?Order
    {
        $row   = static::row($so);
        $order = $row ? Order::with('payload')->where('uuid', $row->order_uuid)->first() : null;
        if ($order && ($master = $order->getMeta('master_order_id'))) {
            return Order::where('company_uuid', $row->company_uuid)->where('public_id', $master)->first();
        }
        $from = $so->warehouse?->place_uuid;
        if ($order?->payload && $from && !$order->started && $order->payload->pickup_uuid !== $from) {
            $order->payload->update(['pickup_uuid' => $from]);
            OrderSync::log($row, 'shipped', 'collect_at', ['number' => $shipment->number, 'warehouse' => $so->warehouse->name]);
        }

        return $order;
    }

    /** What shipping an order writes in Storefront, for Pallet's ship screen. */
    public static function writes(SalesOrder $so, ?Shipment $shipment = null): array
    {
        $row = static::row($so);

        return $row && static::isOn($row) ? [['name' => "Storefront {$row->order_id}", 'text' => $shipment?->posted_at ? 'Marked shipped, with its tracking' : 'Is marked shipped, with its tracking, and the customer is told']] : [];
    }

    /** @param 'shipped'|'delivered'|'undone' $event */
    public static function shipment(Shipment $shipment, string $event): void
    {
        $so  = $shipment->salesOrder()->with('items')->first();
        $row = static::row($so);
        if (!$row || !static::isOn($row) || !($order = Order::with(['payload', 'customer'])->where('uuid', $row->order_uuid)->first()) || OrderSync::isCanceled($order)) {
            return;
        }
        try {
            OrderSync::within($row->company_uuid, fn () => match ($event) {
                'shipped'   => static::shipped($row, $order, $so, $shipment),
                'delivered' => static::delivered($row, $order, $so, $shipment),
                'undone'    => static::undone($row, $order, $shipment),
                default     => null,
            });
        } catch (\Throwable $e) {
            report($e);
            OrderSync::log($row, $event, 'failed', ['number' => $shipment->number]);
        }
    }

    private static function shipped(PalletOrderSync $row, Order $order, SalesOrder $so, Shipment $shipment): void
    {
        $parcels = collect((array) data_get($order->getMeta('pallet'), 'shipments', []))->reject(fn ($one) => data_get($one, 'number') === $shipment->number)->push(array_filter([
            'number' => $shipment->number, 'carrier' => $shipment->carrier, 'service' => $shipment->service, 'tracking_number' => $shipment->tracking_number, 'tracking_url' => $shipment->tracking_url, 'shipped_at' => ($shipment->posted_at ?? now())->toIso8601String(), 'expected_at' => $shipment->expected_at?->toIso8601String(),
        ]))->values()->all();
        $isAll   = $so->items->every(fn ($item) => \Fleetbase\Pallet\Support\OrderAllocation::outstanding($item) === 0);
        $was     = (string) $order->status;
        $order->updateMeta('pallet', ['status' => $isAll ? 'shipped' : 'partly_shipped', 'shipments' => $parcels]);
        // a part of it leaves the order where it is until the rest goes too
        // a driver who delivers this very order moves it through its own steps, which the customer hears of already
        $isOwn = $shipment->fleetops_order_uuid === $order->uuid;
        if ($isAll && !$isOwn && $was !== 'shipped' && !OrderInsights::isFinished($order)) {
            $row->update(['data' => array_merge((array) $row->data, ['status_before' => $was])]);
            $tracking = trim("{$shipment->carrier} {$shipment->tracking_number}");
            $order->updateActivity(new Activity(['key' => 'shipped', 'code' => 'shipped', 'status' => 'Shipped', 'details' => $tracking ? "Your order is on its way with {$tracking}." : 'Your order is on its way.', 'logic' => [], 'events' => [], 'complete' => false]));
        }
        OrderSync::mark($row, ['status' => 'synced', 'tracking' => 'synced'], ['text' => $isAll ? 'shipped' : 'partly_shipped']);
        OrderSync::log($row, 'shipped', 'sent', ['number' => $shipment->number, 'tracking' => $shipment->tracking_number]);
    }

    private static function delivered(PalletOrderSync $row, Order $order, SalesOrder $so, Shipment $shipment): void
    {
        $pallet              = (array) $order->getMeta('pallet', []);
        $pallet['shipments'] = collect((array) data_get($pallet, 'shipments', []))->map(fn ($one) => data_get($one, 'number') === $shipment->number ? array_merge((array) $one, ['delivered_at' => $shipment->delivered_at?->toIso8601String()]) : $one)->all();
        $isAll               = $so->items->every(fn ($item) => \Fleetbase\Pallet\Support\OrderAllocation::outstanding($item) === 0) && !Shipment::where('sales_order_uuid', $so->uuid)->where('status', '!=', 'cancelled')->whereNull('delivered_at')->exists();
        $pallet['status']    = $isAll ? 'delivered' : data_get($pallet, 'status', 'shipped');
        $order->updateMeta('pallet', $pallet);
        $proof = $shipment->fleetops_order_uuid ? Proof::where('order_uuid', $shipment->fleetops_order_uuid)->orderByDesc('created_at')->first() : null;
        if ($isAll && $shipment->fleetops_order_uuid !== $order->uuid && !OrderInsights::isFinished($order)) {
            $order->complete($proof);
        }
        OrderSync::mark($row, ['status' => 'synced'], ['text' => $isAll ? 'delivered' : 'partly_delivered', 'proof' => $proof?->public_id]);
        OrderSync::log($row, 'delivered', 'sent', ['number' => $shipment->number, 'proof' => $proof?->public_id]);
    }

    /** The shipment was taken back, so the store's order is where it was. The customer is not told a second time. */
    private static function undone(PalletOrderSync $row, Order $order, Shipment $shipment): void
    {
        $pallet              = (array) $order->getMeta('pallet', []);
        $pallet['shipments'] = collect((array) data_get($pallet, 'shipments', []))->reject(fn ($one) => data_get($one, 'number') === $shipment->number)->values()->all();
        $pallet['status']    = $pallet['shipments'] ? 'partly_shipped' : null;
        $order->updateMeta('pallet', $pallet);
        if ($order->status === 'shipped') {
            $order->forceFill(['status' => data_get($row->data, 'status_before') ?: 'preparing'])->saveQuietly();
        }
        OrderSync::mark($row, ['status' => 'synced', 'tracking' => 'synced'], ['text' => $pallet['status'] ?? 'not_shipped']);
        OrderSync::log($row, 'undone', 'sent', ['number' => $shipment->number]);
    }

    /** What crediting a return would give back in the store. Nothing is refunded from here: staff do that on the order. */
    public static function credits(SalesReturn $return, bool $isPreview = true): array
    {
        $so  = SalesOrder::where('uuid', $return->sales_order_uuid)->first();
        $row = static::row($so);
        if (!$row) {
            return [];
        }
        $amount = (int) ($isPreview ? data_get(SalesReturns::figures($return), 'total', 0) : $return->credit_total);

        return [['name' => "Storefront {$row->order_id}", 'text' => 'Nothing is refunded from Pallet. Refund ' . PurchaseDocument::money($amount, $so->currency) . ' on the order in Storefront', 'url' => null]];
    }
}
