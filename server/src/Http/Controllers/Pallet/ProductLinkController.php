<?php

namespace Fleetbase\Storefront\Http\Controllers\Pallet;

use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Models\Category;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Storefront\Support\Pallet\ProductLink;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Linking a Pallet product to one of a store: find or create, map variants, choose what stays in step.
 */
class ProductLinkController extends Controller
{
    /** GET pallet/products/{id} */
    public function show(string $id)
    {
        return $this->answer(fn () => ProductLink::state($this->product($id)), false);
    }

    /** GET pallet/products/{id}/search?store=&query= */
    public function candidates(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $product = $this->product($id);

            return ['products' => ProductLink::search($product, $request->input('store'), $request->input('query')), 'has_sku' => ProductLink::hasSku($product, $request->input('store')), 'stores' => ProductLink::stores()];
        });
    }

    /** GET pallet/products/{id}/choices?store=: the categories and catalogs a new product can go in. */
    public function choices(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $this->product($id);
            $catalogs = ProductLink::table('catalogs')->where('company_uuid', session('company'))->where('store_uuid', $request->input('store'))->whereNull('deleted_at')->orderBy('name')->get(['uuid', 'name', 'status']);
            $groups   = Category::where('for', 'storefront_catalog')->whereIn('owner_uuid', $catalogs->pluck('uuid'))->orderBy('order')->get(['uuid', 'name', 'owner_uuid'])->groupBy('owner_uuid');

            return [
                'categories' => Category::where('for', 'storefront_product')->where('company_uuid', session('company'))->where('owner_uuid', $request->input('store'))->orderBy('name')->get(['uuid', 'name'])->map->only(['uuid', 'name']),
                'catalogs'   => $catalogs->map(fn ($catalog) => ['uuid' => $catalog->uuid, 'name' => $catalog->name, 'status' => $catalog->status, 'categories' => $groups->get($catalog->uuid, collect())->map->only(['uuid', 'name'])->values()]),
            ];
        });
    }

    /** POST pallet/products/{id}/create */
    public function createProduct(Request $request, string $id)
    {
        return $this->answer(fn () => ProductLink::create($this->product($id), $request->all()));
    }

    /**
     * POST pallet/products/{id}/link { storefront_product, rules, map, move }. When another product
     * holds the link the answer is 409 with that product; `move` takes the link from it.
     */
    public function link(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $product = $this->product($id);
            $target  = ProductLink::table('products')->where('company_uuid', session('company'))->whereNull('deleted_at')->where(fn ($query) => $query->where('uuid', $request->input('storefront_product'))->orWhere('public_id', $request->input('storefront_product')))->first(['uuid', 'name', 'sku']);
            if (!$target) {
                throw new \RuntimeException('That Storefront product no longer exists.');
            }
            $holder = Product::where('company_uuid', session('company'))->where('storefront_product_uuid', $target->uuid)->where('uuid', '!=', $product->uuid)->first();
            if ($holder && !$request->boolean('move')) {
                return response()->json(['errors' => ['This Storefront product is already linked to another Pallet product.'], 'conflict' => ProductLink::holder($holder)], 409);
            }

            DB::transaction(function () use ($product, $holder, $target, $request) {
                if ($holder) {
                    ProductLink::holds($holder)->each(fn ($hold) => $hold->release());
                    $holder->variants()->update(['storefront_variant_uuid' => null]);
                    $holder->forceFill(['storefront_product_uuid' => null])->save();
                    ProductLink::log($holder, 'unlinked', "The link to {$target->name} moved to {$product->name}.");
                }
                if ($product->storefront_product_uuid !== $target->uuid) {
                    $product->variants()->update(['storefront_variant_uuid' => null]);
                }
                $product->forceFill(['storefront_product_uuid' => $target->uuid])->save();
                ProductLink::rules($product, (array) $request->input('rules', []));
                $isSkuSet = !$target->sku && $product->sku;
                if ($isSkuSet) {
                    ProductLink::table('products')->where('uuid', $target->uuid)->update(['sku' => $product->sku, 'updated_at' => now()]);
                }
                ProductLink::log($product, 'linked', "Linked to {$target->name}, " . ($product->sku && strcasecmp((string) $target->sku, $product->sku) === 0 ? 'matched by SKU.' : ($isSkuSet ? 'matched by name; SKU set on Storefront.' : 'matched by name.')));
                if ($map = (array) $request->input('map', [])) {
                    ProductLink::map($product, $map);
                }
            });

            return ProductLink::sync($product->fresh());
        });
    }

    public function unlink(string $id)
    {
        return $this->answer(function () use ($id) {
            $product = $this->product($id);
            DB::transaction(function () use ($product) {
                $product->variants()->update(['storefront_variant_uuid' => null]);
                $product->forceFill(['storefront_product_uuid' => null])->save();
                ProductLink::log($product, 'unlinked', 'Unlinked from Storefront.');
            });

            return ProductLink::state($product->fresh());
        });
    }

    /** PUT pallet/products/{id}/rules */
    public function rules(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $product = $this->product($id);
            ProductLink::rules($product, $request->all());

            return ProductLink::state($product->fresh());
        });
    }

    /** POST pallet/products/{id}/sync */
    public function sync(string $id)
    {
        return $this->answer(fn () => ProductLink::sync($this->product($id)));
    }

    /**
     * GET pallet/products/{id}/variants?storefront_product=: each variant with what it maps to
     * and the best guess, on the linked product or on one being considered.
     */
    public function variants(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $product = $this->product($id);
            $target  = $request->input('storefront_product') ?: $product->storefront_product_uuid;
            if ($target && !ProductLink::table('products')->where('company_uuid', session('company'))->where('uuid', $target)->exists()) {
                throw new \RuntimeException('That Storefront product no longer exists.');
            }

            return ProductLink::guesses($product, (string) $target);
        });
    }

    /** PUT pallet/products/{id}/variants { map: { variant: option | null | "create" } } */
    public function mapVariants(Request $request, string $id)
    {
        return $this->answer(function () use ($request, $id) {
            $product = $this->product($id);
            if (!$product->storefront_product_uuid) {
                throw new \RuntimeException('Link the product first.');
            }
            DB::transaction(fn () => ProductLink::map($product, (array) $request->input('map', [])));

            return ProductLink::state($product->fresh());
        });
    }

    /** GET pallet/categories: the product categories a Pallet category can stand for, by store. */
    public function categories()
    {
        return $this->answer(function () {
            $stores = ProductLink::stores()->keyBy('uuid');

            return ['categories' => Category::where('company_uuid', session('company'))->where('for', 'storefront_product')->orderBy('name')->get(['uuid', 'name', 'owner_uuid'])
                ->map(fn ($row) => ['uuid' => $row->uuid, 'name' => $row->name, 'store' => $stores->get($row->owner_uuid)?->name])->filter(fn ($row) => $row['store'])->values()];
        });
    }

    protected function answer(\Closure $action, bool $needsStorefront = true)
    {
        if ($needsStorefront && !ProductLink::installed()) {
            return response()->error('Storefront is not installed.', 422);
        }
        try {
            $result = $action();
        } catch (\RuntimeException $e) {
            if ($e instanceof \Illuminate\Database\QueryException) {
                throw $e;
            }

            return response()->error($e->getMessage(), 422);
        }

        return $result instanceof \Symfony\Component\HttpFoundation\Response ? $result : response()->json($result);
    }

    protected function product(string $id): Product
    {
        return Product::where('company_uuid', session('company'))->where(fn ($query) => $query->where('uuid', $id)->orWhere('public_id', $id))->firstOrFail();
    }
}
