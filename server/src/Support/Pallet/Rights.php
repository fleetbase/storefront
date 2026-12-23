<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\Models\CompanyUser;
use Fleetbase\Models\Permission;
use Fleetbase\Pallet\Support\Access;
use Fleetbase\Support\Auth;

/**
 * Who may do what with orders in both: Fleetbase's permissions and nothing else. Stores and their orders ask
 * Storefront's, sales orders ask Pallet's.
 */
class Rights
{
    /** Why somebody may not, or null. @param string $permission `storefront update store` or `pallet cancel sales-order` */
    public static function refusal(string $permission): ?string
    {
        [$extension, $action, $resource] = explode(' ', $permission);
        if ($extension === 'pallet') {
            return Access::isInstalled() ? Access::refusal("{$action} {$resource}") : null;
        }
        $user = Auth::getUserFromSession();
        if (!$user || $user->isAdmin() || !Permission::where('name', 'storefront *')->exists()) {
            return null;
        }
        $member = CompanyUser::where('company_uuid', session('company'))->where('user_uuid', $user->uuid)->first();
        if ($member && ($member->hasRole('Administrator') || $member->getAllPermissions()->whereIn('name', [$permission, "storefront * {$resource}", 'storefront *'])->isNotEmpty())) {
            return null;
        }

        return "You do not have permission to {$action} {$resource}s in Storefront. An administrator can give it to you in IAM.";
    }

    /** The first of these somebody lacks, or null. */
    public static function refusalOf(string ...$permissions): ?string
    {
        foreach ($permissions as $permission) {
            if ($why = static::refusal($permission)) {
                return $why;
            }
        }

        return null;
    }

    public static function require(string ...$permissions): void
    {
        if ($why = static::refusalOf(...$permissions)) {
            throw new \RuntimeException($why, 403);
        }
    }
}
