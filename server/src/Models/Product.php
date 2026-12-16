<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Casts\Json;
use Fleetbase\FleetOps\Models\Entity;
use Fleetbase\FleetOps\Support\Utils;
use Fleetbase\Models\Category;
use Fleetbase\Models\File;
use Fleetbase\Models\User;
use Fleetbase\Support\ApiModelCache;
use Fleetbase\Traits\HasApiModelBehavior;
use Fleetbase\Traits\HasApiModelCache;
use Fleetbase\Traits\HasMetaAttributes;
use Fleetbase\Traits\HasPublicid;
use Fleetbase\Traits\HasUuid;
use Fleetbase\Traits\Searchable;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Arr;
use Illuminate\Support\Str;
use Milon\Barcode\Facades\DNS2DFacade as DNS2D;
use Spatie\Sluggable\HasSlug;
use Spatie\Sluggable\SlugOptions;

class ProductStatus
{
    public const PUBLISHED = 'published';
    public const AVAILABLE = 'available';
    public const DRAFT     = 'draft';
}

class Product extends StorefrontModel
{
    use HasUuid;
    use HasPublicid;
    use HasApiModelBehavior;
    use HasApiModelCache;
    use HasMetaAttributes;
    use HasSlug;
    use Searchable;

    /**
     * The type of public Id to generate.
     *
     * @var string
     */
    protected $publicIdType = 'product';

    /**
     * The database table used by the model.
     *
     * @var string
     */
    protected $table = 'products';

    /**
     * Tables the cached product lists embed, so writes to them invalidate those lists
     * (read by core's ApiModelCache from fleetbase/core-api#301 on): what the storefront
     * list eager loads (addon categories with their addons, variants with their options,
     * the store), the store's networks a network storefront filters by, and the catalog
     * categories `catalogs_count` counts. The images (`files`, and the store's logo) are
     * left out: every upload in a company writes the files table, which would keep
     * product lists from ever being served from cache. FileObserver invalidates product
     * lists when a product's own files change instead, and a new store logo is written
     * to the store row.
     *
     * @var string[]
     */
    // `category`: moving a category under another changes which products a parent rolls up.
    protected $apiCacheDependencies = ['addonCategories', 'addonCategories.category', 'addonCategories.category.addons', 'variants', 'variants.options', 'store', 'store.networks', 'catalogCategories', 'category'];

    /**
     * The default database connection to use.
     *
     * @var string
     */
    protected $connection = 'storefront';

    /**
     * These attributes that can be queried.
     *
     * @var array
     */
    protected $searchableColumns = ['name', 'description', 'tags'];

    /**
     * The attributes that are mass assignable.
     *
     * @var array
     */
    protected $fillable = [
        'company_uuid',
        'primary_image_uuid',
        'created_by_uuid',
        'store_uuid',
        'category_uuid',
        'name',
        'description',
        'tags',
        'translations',
        'meta',
        'qr_code',
        'barcode',
        'youtube_urls',
        'sku',
        'price',
        'currency',
        'sale_price',
        'is_service',
        'is_bookable',
        'is_available',
        'track_inventory',
        'is_on_sale',
        'is_recommended',
        'can_pickup',
        'status',
        'slug',
    ];

    /**
     * The attributes that should be cast to native types.
     *
     * @var array
     */
    protected $casts = [
        'is_service'      => 'boolean',
        'is_bookable'     => 'boolean',
        'is_on_sale'      => 'boolean',
        'is_available'    => 'boolean',
        'track_inventory' => 'boolean',
        'is_recommended'  => 'boolean',
        'can_pickup'      => 'boolean',
        'tags'            => 'array',
        'meta'            => Json::class,
        'translations'    => Json::class,
        'youtube_urls'    => Json::class,
    ];

    /**
     * Dynamic attributes that are appended to object.
     *
     * @var array
     */
    protected $appends = ['primary_image_url', 'store_id', 'meta_array'];

    /**
     * Attributes that is filterable on this model.
     *
     * @var array
     */
    protected $filterParams = ['category_slug', 'category'];

    /**
     * Generates QR Code & Barcode on creation.
     *
     * @return void
     */
    public static function boot()
    {
        parent::boot();
        static::creating(function ($model) {
            $model->qr_code = DNS2D::getBarcodePNG($model->uuid, 'QRCODE');
            $model->barcode = DNS2D::getBarcodePNG($model->uuid, 'PDF417');
        });
    }

    /**
     * @var SlugOptions
     */
    public function getSlugOptions(): SlugOptions
    {
        return SlugOptions::create()
            ->generateSlugsFrom('name')
            ->saveSlugsTo('slug');
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo
     */
    public function createdBy()
    {
        return $this->setConnection(config('fleetbase.connection.db'))->belongsTo(User::class);
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo
     */
    public function category()
    {
        return $this->setConnection(config('fleetbase.connection.db'))->belongsTo(Category::class);
    }

    public function addonCategories(): HasMany
    {
        return $this->hasMany(ProductAddonCategory::class);
    }

    /**
     * Products that cannot be sold now: switched off, or tracking stock with none available at
     * any location (and no backorders).
     */
    public function scopeOutOfStock($query)
    {
        return $query->whereRaw(static::outOfStockCondition());
    }

    /**
     * Products tracking stock with a location at or under its low stock threshold (but not out).
     */
    public function scopeLowStock($query)
    {
        return $query->whereRaw(static::lowStockCondition());
    }

    /**
     * The out of stock test as one SQL condition on `products`, shared by the scope and the
     * products summary's conditional counts: switched off, or tracking stock with no location
     * holding sellable stock (quantity over reserved, or backorders allowed).
     */
    public static function outOfStockCondition(): string
    {
        return '(products.is_available = 0 OR (products.track_inventory = 1 AND NOT EXISTS ('
            . 'SELECT 1 FROM product_inventories'
            . ' WHERE product_inventories.product_uuid = products.uuid'
            . ' AND product_inventories.deleted_at IS NULL'
            . ' AND (product_inventories.quantity - product_inventories.reserved > 0 OR product_inventories.allow_backorder = 1))))';
    }

    /**
     * The low stock test as one SQL condition on `products` (see outOfStockCondition()).
     */
    public static function lowStockCondition(): string
    {
        return '(products.track_inventory = 1 AND EXISTS ('
            . 'SELECT 1 FROM product_inventories'
            . ' WHERE product_inventories.product_uuid = products.uuid'
            . ' AND product_inventories.deleted_at IS NULL'
            . ' AND product_inventories.low_stock_threshold IS NOT NULL'
            . ' AND product_inventories.quantity - product_inventories.reserved > 0'
            . ' AND product_inventories.quantity - product_inventories.reserved <= product_inventories.low_stock_threshold))';
    }

    /** Stock per store location or food truck, when the product tracks inventory. */
    public function inventories(): HasMany
    {
        return $this->hasMany(ProductInventory::class, 'product_uuid', 'uuid');
    }

    public function variants(): HasMany
    {
        return $this->hasMany(ProductVariant::class);
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo
     */
    public function primaryImage()
    {
        return $this->setConnection(config('fleetbase.connection.db'))->belongsTo(File::class);
    }

    public function files(): HasMany
    {
        return $this->setConnection(config('fleetbase.connection.db'))->hasMany(File::class, 'subject_uuid');
    }

    /**
     * @return HasMany
     */
    public function reviews()
    {
        return $this->hasMany(Review::class, 'subject_uuid');
    }

    /**
     * @return HasMany
     */
    public function votes()
    {
        return $this->hasMany(Vote::class, 'subject_uuid');
    }

    public function hours(): HasMany
    {
        return $this->hasMany(ProductHour::class);
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo
     */
    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsToMany
     */
    public function catalogCategories()
    {
        return $this->belongsToMany(
            CatalogCategory::class,
            'catalog_category_products',
            'product_uuid',
            'catalog_category_uuid'
        )
        ->using(CatalogProduct::class)
        ->withTimestamps();
    }

    /**
     * Correlated subselect counting the distinct catalogs a product is sold in, for
     * `addSelect(['catalogs_count' => Product::catalogsCountQuery()])` on a product list.
     * Catalog categories live in the core `categories` table (one catalog per category);
     * the pivot lives in the storefront database, so the join is database-qualified.
     */
    public static function catalogsCountQuery(): \Illuminate\Database\Query\Builder
    {
        $categoriesTable = (new Category())->getConnection()->getDatabaseName() . '.categories';

        return CatalogProduct::query()
            ->getQuery()
            ->selectRaw('count(distinct catalog_category.owner_uuid)')
            ->from('catalog_category_products', 'catalog_product')
            ->join($categoriesTable . ' as catalog_category', 'catalog_category.uuid', '=', 'catalog_product.catalog_category_uuid')
            ->whereColumn('catalog_product.product_uuid', 'products.uuid')
            ->whereNull('catalog_product.deleted_at');
    }

    /**
     * Distinct catalogs this product is sold in: the value selected by
     * `catalogsCountQuery()` when present, otherwise looked up for this one product.
     */
    public function getCatalogsCountAttribute($value): int
    {
        if ($value !== null) {
            return (int) $value;
        }

        $categoryUuids = CatalogProduct::query()->where('product_uuid', $this->uuid)->whereNull('deleted_at')->pluck('catalog_category_uuid');

        if ($categoryUuids->isEmpty()) {
            return 0;
        }

        return Category::query()->whereIn('uuid', $categoryUuids)->distinct()->count('owner_uuid');
    }

    /**
     * @return array
     */
    public function getMetaArrayAttribute()
    {
        $_meta = [];

        if (empty($this->meta)) {
            return $_meta;
        }

        foreach ($this->meta as $key => $value) {
            $_meta[] = [
                'key'   => Str::snake($key),
                'label' => Utils::smartHumanize($key),
                'value' => $value,
            ];
        }

        return $_meta;
    }

    /**
     * @return string
     */
    public function getPrimaryImageUrlAttribute()
    {
        $default   = $this->primaryImage->url ?? null;
        $secondary = $this->files->first()->url ?? null;
        $backup    = 'https://flb-assets.s3.ap-southeast-1.amazonaws.com/static/image-file-icon.png';

        return $default ?? $secondary ?? $backup;
    }

    /**
     * @return string
     */
    public function getStoreIdAttribute()
    {
        return static::attributeFromCache($this, 'store.public_id', function () {
            return $this->store()->select(['public_id'])->first()->public_id;
        });
    }

    /**
     * Set the price as only numbers.
     *
     * @void
     */
    public function setPriceAttribute($value)
    {
        $this->attributes['price'] = Utils::numbersOnly($value);
    }

    /**
     * Set the sale price as only numbers.
     *
     * @void
     */
    public function setSalePriceAttribute($value)
    {
        $this->attributes['sale_price'] = Utils::numbersOnly($value);
    }

    /**
     * Sets or updates addon categories for the product.
     *
     * This function iterates over each addon category in the given array. If the category exists (identified by UUID),
     * it updates the existing category. Otherwise, it creates a new category and adds it to the product.
     *
     * @param array $addonCategories An array of addon categories data. Each category should have keys like 'uuid',
     *                               'excluded_addons', 'max_selectable', and 'is_required'.
     *
     * @return Product returns the instance of the Product for method chaining
     */
    public function setAddonCategories(array $addonCategories = []): Product
    {
        $updatedQuietly = false;
        foreach ($addonCategories as $addonCategory) {
            // get uuid if set
            $id = data_get($addonCategory, 'uuid');

            $upsertableAddonCategory = [
                'product_uuid'    => $this->uuid,
                'category_uuid'   => data_get($addonCategory, 'category_uuid'),
                'excluded_addons' => data_get($addonCategory, 'excluded_addons'),
                'max_selectable'  => data_get($addonCategory, 'max_selectable'),
                'is_required'     => data_get($addonCategory, 'is_required'),
            ];

            // update product addon category
            if (Str::isUuid($id)) {
                ProductAddonCategory::where('uuid', $id)->update($upsertableAddonCategory);
                $updatedQuietly = true;
                continue;
            }

            // create new product addon category
            ProductAddonCategory::create($upsertableAddonCategory);
        }

        // Builder updates raise no model events, so the cached product lists are invalidated here
        if ($updatedQuietly) {
            ApiModelCache::invalidateModelCache(new ProductAddonCategory(), $this->company_uuid);
        }

        return $this;
    }

    /**
     * Sets or updates product variants for the product.
     *
     * Iterates through each variant in the provided array. If the variant exists (identified by UUID), it updates
     * the variant with new values. If it doesn't exist, a new variant is created. Also handles the setting or
     * updating of product variant options.
     *
     * @param array $variants An array of product variants data. Each variant should have keys like 'uuid', 'name',
     *                        'description', 'translations', 'meta', 'is_multiselect', 'is_required', 'min', 'max',
     *                        and 'options'.
     *
     * @return Product returns the instance of the Product for method chaining
     */
    public function setProductVariants(array $variants = []): Product
    {
        $variantsUpdatedQuietly = false;
        $optionsUpdatedQuietly  = false;
        foreach ($variants as $variant) {
            $id = data_get($variant, 'uuid');

            if (Str::isUuid($id)) {
                // Update the existing product variant with new values if any changed
                ProductVariant::where('uuid', $id)->update([
                    'name'           => data_get($variant, 'name'),
                    'description'    => data_get($variant, 'name'),
                    'translations'   => data_get($variant, 'translations', []),
                    'meta'           => data_get($variant, 'meta', []),
                    'is_multiselect' => data_get($variant, 'is_multiselect'),
                    'is_required'    => data_get($variant, 'is_required'),
                    'min'            => data_get($variant, 'min') ?? 0,
                    'max'            => data_get($variant, 'max') ?? 100,
                ]);
                $variantsUpdatedQuietly = true;

                // Update product variant options if applicable
                if (is_array($variant['options'])) {
                    foreach ($variant['options'] as $option) {
                        $optionId = data_get($option, 'uuid');

                        if (Str::isUuid($optionId)) {
                            // make sure additional cost is always numbers only
                            if (isset($option['additional_cost'])) {
                                $option['additional_cost'] = Utils::numbersOnly($option['additional_cost']);
                            }

                            // additional cost can never be null
                            if ($option['additional_cost'] === null) {
                                $option['additional_cost'] = 0;
                            }

                            $productVariantOptionInput = Arr::except($option, ['uuid', 'created_at', 'updated_at']);
                            ProductVariantOption::where('uuid', $option['uuid'])->update($productVariantOptionInput);
                            $optionsUpdatedQuietly = true;
                            continue;
                        }

                        $option['product_variant_uuid'] = $id;
                        ProductVariantOption::create($option);
                    }
                }

                continue;
            }

            $variant['created_by_uuid'] = session('user');
            $variant['company_uuid']    = session('company');
            $variant['product_uuid']    = $this->uuid;

            $productVariantInput = Arr::except($variant, ['options']);
            $productVariant      = ProductVariant::create($productVariantInput);

            if (is_array($variant['options'])) {
                foreach ($variant['options'] as $option) {
                    $option['product_variant_uuid'] = $productVariant->uuid;
                    ProductVariantOption::create($option);
                }
            }
        }

        // Builder updates raise no model events, so the cached product lists are invalidated here
        if ($variantsUpdatedQuietly) {
            ApiModelCache::invalidateModelCache(new ProductVariant(), $this->company_uuid);
        }
        if ($optionsUpdatedQuietly) {
            ApiModelCache::invalidateModelCache(new ProductVariantOption(), $this->company_uuid);
        }

        return $this;
    }

    /**
     * Finds products that match the specified search query, store, and network.
     *
     * @param string      $search  the search query to use to find products
     * @param string|null $store   The store to search for products in. If null, all stores are searched.
     * @param int         $limit   the maximum number of products to return
     * @param string|null $network The network to search for products on. If null, the session network is used.
     *
     * @return \Illuminate\Database\Eloquent\Collection the collection of products that match the search query, store, and network
     */
    public static function findFromNetwork($search, $store = null, $limit = 20, $network = null): ?\Illuminate\Database\Eloquent\Collection
    {
        $network = session('storefront_network', $network);

        $results = static::whereHas('store', function ($query) use ($network, $store) {
            if ($store) {
                $query->where('public_id', $store);
            }

            $query->activeInNetwork($network);
        })
            ->search($search)
            ->whereIsAvailable(1)
            ->whereStatus('published')
            ->limit($limit)
            ->get();

        return $results;
    }

    /**
     * Converts a Product model instance to an Entity object, which represents a more detailed and structured form of the product data.
     *
     * This function utilizes the properties of the Product model along with any additional attributes provided to construct a new Entity object.
     * The Entity object contains detailed information about the product, including identifiers, names, pricing information, and meta attributes.
     * Meta attributes can be dynamically added to extend the data structure with additional custom information.
     *
     * @param array $additionalAttributes Optional. Additional attributes that can be merged into the product's meta information.
     *                                    This array can include any custom data under the 'meta' key, which is merged with the default meta attributes.
     *                                    Default is an empty array.
     *
     * @return Entity Returns a new Entity object populated with product information and any additional meta attributes.
     *                The Entity object is structured with a set of predefined keys (e.g., company_uuid, photo_uuid) and can be customized with additional meta attributes.
     *
     * @example
     * // Example usage:
     * $product = new Product();
     * $entity = $product->toEntity(['meta' => ['custom_attribute' => 'value']]);
     */
    public function toEntity(array $additionalAttributes = []): Entity
    {
        $meta = data_get($additionalAttributes, 'meta', []);

        return new Entity([
            'company_uuid' => session('company'),
            'photo_uuid'   => $this->primary_image_uuid,
            'internal_id'  => $this->public_id,
            'name'         => $this->name,
            'description'  => $this->description,
            'currency'     => $this->currency,
            'sku'          => $this->sku,
            'price'        => $this->price,
            'sale_price'   => $this->sale_price,
            'type'         => 'storefront-product',
            ...$additionalAttributes,
            'meta'         => [
                'product_id' => $this->public_id,
                'image_url'  => $this->primary_image_url,
                ...$meta,
            ],
        ]);
    }

    /**
     * Creates a new Entity from the Product model instance and saves it to the database.
     *
     * This function first converts the Product model to an Entity object using the toEntity method. It then saves this Entity object to the
     * database, ensuring that all product details are persisted. This is particularly useful when the Product model needs to be
     * represented and stored as an Entity for operations that require a more complex data structure or additional business logic.
     *
     * @param array $additionalAttributes Optional. Additional attributes that can be passed to the toEntity method to include custom
     *                                    meta information in the Entity creation process. Default is an empty array.
     *
     * @return Entity Returns the Entity object after saving it to the database. This object contains all the product information along
     *                with any additional attributes that were passed.
     *
     * @example
     * // Example usage:
     * $product = new Product();
     * $entity = $product->createAsEntity(['meta' => ['custom_attribute' => 'value']]);
     */
    public function createAsEntity(array $additionalAttributes = []): Entity
    {
        $entity = $this->toEntity($additionalAttributes);
        $entity->save();

        return $entity;
    }
}
