> v0.5.1 ~ "An APNs dependency chain Composer accepts again"

---
## Highlights

- **`laravel-notification-channels/apn` 6.2 and later is accepted.** The requirement is now `^5.5|^6.2`. Since 2026-12-04 Composer refuses every 3.x release of `web-token/jwt-library` on security advisories, and apn 5.5 can only reach that line. apn 6.2+ reaches a patched jwt-library 4. Version 0.5.0 required `^5.5` alone, which held a whole Fleetbase install on the refused chain.
- **No code change.** Apple pushes still go through `edamov/pushok`, whose API is the same in the versions either range installs.

---
## Upgrading

- **PHP 8.4 is needed to get the fixed chain.** apn 6.2+ requires PHP `^8.4`. On PHP 8.2 or 8.3 Composer can still only pick apn 5.5, which it refuses on the advisories.
- Upgrade `fleetbase/core-api` to v2.0.7 alongside this release; it accepts the same range.
- No migrations.
