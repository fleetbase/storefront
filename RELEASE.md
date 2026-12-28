> v0.6.2 ~ "Storefront on phones and tablets, and network invites that arrive"

---
## Fixed

- **The network invite email can be sent again.** It named a view that does not exist. Needs core-api 2.1.2.
- **Storefront fits phones and tablets.**
  - Products: categories sit above the products on a phone, and the toolbar wraps on phones and upright tablets.
  - Promotions: the toolbar wraps and the tabs scroll sideways.
  - Catalog editor: the product table scrolls sideways, so product names stay readable.
  - The save bar's buttons wrap under the status.

---
## New

- **Email previews.** Registers this extension's emails with the new previews in System admin › Messaging: when each is sent, who gets it, and sample data to show it with. Needs core-api 2.1.2; on an older one it does nothing.

---
## Upgrading

- No migrations and no new settings.
- **Install core-api 2.1.2 with it.** On an older core-api the network invite email still fails.

---
## Need help?
- [GitHub Discussions](https://github.com/fleetbase/fleetbase/discussions)
- [Discord](https://discord.gg/HnTqQ6zAVn)
