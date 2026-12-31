<?php

namespace Fleetbase\Storefront\Imports;

use Illuminate\Support\Collection;
use Maatwebsite\Excel\Concerns\ToCollection;
use Maatwebsite\Excel\Concerns\WithHeadingRow;

class ProductsImport implements ToCollection, WithHeadingRow
{
    /**
     * @return void
     */
    public function collection(Collection $rows): void
    {
        return;
    }
}
