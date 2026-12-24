> v0.6.1 ~ "Paid checkouts become orders again with Fleet-Ops 0.8"

---
## Fixed

- **Checkouts with a service quote create their order again.** With Fleet-Ops 0.8.0, Storefront 0.6.0 answered 500 when it captured one, after the customer had paid, so no order was created. This affected Stripe, QPay, cash and console orders, for a single store and for several, and pickup checkouts that carried a quote.
- A delivery quote for a destination without service rates answers "No service rates available!" again instead of a 500.

---
## Removed

- Quotes and orders through Fleet-Ops' integrated vendors, which Fleet-Ops 0.8.0 removed. A `facilitator` sent to `service-quotes/from-cart` is ignored, and the quote comes from the store's service rates. A store that relied on Lalamove quotes needs service rates of its own.

---
## Upgrading

- **Requires fleetbase/fleetops-api ^0.8.0.** With Fleet-Ops 0.7, stay on Storefront 0.6.0.
- No migrations and no new settings.
- **If you ran Storefront 0.6.0 with Fleet-Ops 0.8.0, look for paid checkouts without an order**: `checkouts` with a payment, a `service_quote_uuid` and no `order_uuid`, pickup or delivery. After upgrading, sending the same `checkouts/capture` request again creates the order, once.
- Do this soon: `fleetops:purge-service-quotes` runs daily and deletes unpurchased quotes older than 48 hours, and a delivery checkout whose quote is gone can no longer be captured. Pause it until you are done.

---
## Need help?
- [GitHub Discussions](https://github.com/fleetbase/fleetbase/discussions)
- [Discord](https://discord.gg/HnTqQ6zAVn)
---
