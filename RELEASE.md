> v0.5.2 ~ "Food trucks follow live with realtime authentication, and store channels for staff only"

---
## Highlights

- **Guests and customers can follow food trucks live with realtime authentication on.** `POST storefront/v1/food-trucks/socket-token`, called with the store or network key alone, returns a socket token and the `channels` it covers: the vehicle channels (`vehicle.<uuid>` and `vehicle.<public_id>`) of the food trucks this storefront shows, at most 100 trucks.
  - The token can subscribe to those channels and nothing else, so it carries no customer or order data. It lasts 30 minutes; fetch a new one to pick up trucks added since.
  - It answers 404 while realtime authentication is off, or when the storefront has no food truck with a vehicle, so an app can keep connecting without a token.
- **Customers can no longer subscribe to `storefront.<id>`.** That channel carries the events of every order and customer of the store, so it is now for console users and API keys of the store's organization only. A customer follows their own orders on `order.<id>` and their checkout on `checkout.<id>`, as the Storefront app already does.

---
## Upgrading

- No migrations and no new settings.
- Requires fleetbase/core-api 2.0.12 or later for realtime authentication. With realtime authentication off (the default), nothing changes.
