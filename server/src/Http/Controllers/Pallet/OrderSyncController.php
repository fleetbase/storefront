<?php

namespace Fleetbase\Storefront\Http\Controllers\Pallet;

use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Support\Pallet\Conflicts;
use Fleetbase\Storefront\Support\Pallet\OrderSync;
use Fleetbase\Storefront\Support\Pallet\Rights;
use Fleetbase\Storefront\Support\Pallet\StoreMaps;
use Illuminate\Http\Request;

/**
 * Orders of stores in Pallet: which store ships from where, what the sync did, and the conflicts with their ways out.
 * Mapping and rules ask Storefront's permissions, resolving asks Pallet's for what it does to the sales order.
 */
class OrderSyncController extends Controller
{
    /** GET pallet/sync/stores */
    public function stores()
    {
        return $this->answer(fn () => ['stores' => StoreMaps::rows(), 'log' => $this->entries(PalletSyncLog::query()->limit(8)), 'conflicts' => PalletSyncConflict::where('company_uuid', session('company'))->where('status', 'open')->count(), 'refusal' => Rights::refusal('storefront update store')], 'storefront view store');
    }

    /** GET pallet/sync/stores/choices */
    public function choices()
    {
        return $this->answer(fn () => StoreMaps::choices(), 'storefront view store');
    }

    /** POST pallet/sync/stores { store_uuid, network_uuid, warehouse_uuid, rules } */
    public function map(Request $request)
    {
        return $this->answer(fn () => ['uuid' => StoreMaps::save(null, $request->only(['store_uuid', 'network_uuid', 'warehouse_uuid', 'rules']))->uuid], 'storefront update store');
    }

    /** PUT pallet/sync/stores/{id} { warehouse_uuid, rules, is_active } */
    public function change(Request $request, string $id)
    {
        return $this->answer(fn () => ['uuid' => StoreMaps::save(StoreMaps::find($id), $request->only(['warehouse_uuid', 'rules', 'is_active']))->uuid], 'storefront update store');
    }

    /** DELETE pallet/sync/stores/{id}: its orders stop coming; the ones in Pallet stay. */
    public function unmap(string $id)
    {
        return $this->answer(function () use ($id) {
            StoreMaps::find($id)->delete();

            return ['uuid' => $id];
        }, 'storefront update store');
    }

    /** GET pallet/sync/log?result=&store=&query=&before= */
    public function log(Request $request)
    {
        return $this->answer(function () use ($request) {
            $rows = $this->entries(PalletSyncLog::query()->when($request->input('store'), fn ($query, $map) => $query->where('map_uuid', $map))->when($request->input('result'), fn ($query, $result) => $result === 'problems' ? $query->whereIn('result', ['conflict', 'failed']) : $query->where('event', $result))
                ->when($request->input('query'), fn ($query, $text) => $query->where('order_id', 'like', '%' . addcslashes($text, '%_\\') . '%'))->when($request->input('before'), fn ($query, $id) => $query->where('id', '<', (int) $id))->limit(51));

            return ['log' => array_slice($rows, 0, 50), 'has_more' => count($rows) > 50];
        }, 'storefront view store');
    }

    /** GET pallet/sync/conflicts?status=open&query= */
    public function conflicts(Request $request)
    {
        return $this->answer(fn () => Conflicts::rows((string) $request->input('status', 'open'), $request->input('query')), 'pallet view sales-order');
    }

    /** GET pallet/sync/conflicts/{id} */
    public function conflict(string $id)
    {
        return $this->answer(fn () => Conflicts::show(Conflicts::find($id)), 'pallet view sales-order');
    }

    /** POST pallet/sync/conflicts/{id}/resolve { how, … }. The permission depends on the way: see Conflicts. */
    public function resolve(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $done = Conflicts::resolve(Conflicts::find($id), $request->only(['how', 'warehouse_uuid', 'confirm_amount', 'settlement', 'tell', 'message']));

            return ['uuid' => $done->uuid, 'status' => $done->status, 'resolution' => $done->resolution];
        }, null);
    }

    /** POST pallet/sync/orders/{id}: try an order that failed again. */
    public function sync(string $id)
    {
        return $this->answer(function () use ($id) {
            $row = PalletOrderSync::where('company_uuid', session('company'))->where('order_uuid', $id)->firstOrFail();
            OrderSync::alone($row->order_uuid, fn () => OrderSync::reconcile($row->order_uuid));

            return ['state' => $row->refresh()->state];
        }, 'pallet update sales-order');
    }

    private function entries($query): array
    {
        $rows   = $query->where('company_uuid', session('company'))->orderByDesc('id')->get();
        $orders = SalesOrder::withOnly([])->whereIn('uuid', $rows->pluck('sales_order_uuid')->filter()->unique())->get(['uuid', 'public_id', 'order_number'])->keyBy('uuid');
        $states = PalletSyncConflict::whereIn('uuid', $rows->map(fn ($row) => data_get($row->data, 'conflict'))->filter())->pluck('status', 'uuid');

        return $rows->map(fn ($row) => [
            'id'          => $row->id, 'at' => $row->created_at?->toIso8601String(), 'order' => ['uuid' => $row->order_uuid, 'id' => $row->order_id], 'event' => $row->event, 'result' => $row->result, 'data' => $row->data ?: null,
            'sales_order' => ($so = $orders[$row->sales_order_uuid] ?? null) ? ['id' => $so->public_id, 'number' => $so->order_number] : null, 'is_open' => ($states[data_get($row->data, 'conflict')] ?? null) === 'open',
        ])->all();
    }

    private function answer(\Closure $action, ?string $permission)
    {
        if (!StoreMaps::ready()) {
            return response()->error('Storefront’s order sync is not set up here.', 422);
        }
        if ($permission && ($why = Rights::refusal($permission))) {
            return response()->error($why, 403);
        }
        try {
            return response()->json($action());
        } catch (\RuntimeException $e) {
            if ($e instanceof \Illuminate\Database\QueryException || $e instanceof \Illuminate\Database\Eloquent\ModelNotFoundException) {
                throw $e;
            }

            return response()->error($e->getMessage(), in_array($e->getCode(), [403, 404, 409], true) ? $e->getCode() : 422);
        }
    }
}
