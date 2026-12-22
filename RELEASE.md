> v0.6.0 ~ "Storefront in the window UI, with Pallet inventory"

---
## New

**Storefront in the window UI.** Every Storefront page but the dashboard opens as a window over the console's live map, and its record forms open as sheets.
- **Dock and menu.** Storefront's pages sit in the dock flyout as sections (Sales, Catalog, Marketing, Store, an open network's pages and the networks a store belongs to), with the store and network switcher at the top. The active store or network is the crumb after Storefront, and switches stores from there.
- **Tables.** Orders, customers and trucks, and a network's stores, trucks, orders, customers and categories, use the console's shared table: saved views, column chips, filters, density and a selection bar.
- **Sheets.** Stores, locations, hours, gateways, notification channels, catalogs, networks, customers, the product editor, orders, the truck panel and the promotion builder open as sheets over their page. Cancelling a create sheet leaves nothing behind.
- **Settings** for stores and networks follow the console's settings layout, one page per group: General, Branding and media, Locations and hours, Checkout rules, Payment gateways, Alerts, Order messages, Notification channels, API keys and more.
- **Loading** shows each page's shape at once: the dashboard's widgets, the catalogs' cards and Promotions' tables.

**Products.**
- A category sidebar (All products, the category tree with counts, smart groups, Uncategorised) and a Table / Grid switch remembered per user.
- **Drag to reorder.** A category's products, and the categories themselves, drag into the order the storefront app lists them (or move with Alt+↑/↓). The public product list follows that order when no sort is asked.
- The product sheet steps through the list behind it with ‹ › or K / J.
- A new product starts as a draft, with a "Before it can be published" checklist (name, price, category, image).

**Catalogs, networks and promotions.**
- Catalogs as a table or cards, edited in a sheet whose navigation is the catalog's categories.
- A network overview with its stores, invitations, recent orders and figures; invitations open in their own window.
- Promotions, campaigns, segments and redemptions share one layout: hub tabs, a KPI strip, status pills that filter on the server, search and New.

**Trucks and maps.**
- Trucks have Map, Table and Grid views. The map shows each truck on the console's map with a hover card and Open truck.
- Food trucks and a network's stores use Fleet-Ops' marker labels and cards (name, serving or online, orders, zone, menu, driver, address, phone).
- The order and truck maps use the company's map tiles from Fleet-Ops' map settings and follow the console's light or dark theme.

**Pallet inventory (optional).** When Pallet is installed beside Storefront, Storefront adds itself to Pallet: a Storefront tab on Pallet products, product and variant links, a category field, and the stock endpoints a store uses. A linked product's price, name and image reach its Storefront product, and orders of a mapped store become sales orders in Pallet and stay in step. Neither module requires the other.

**Chats.** An order's chat is found whichever app started it (Fleet-Ops, Navigator or Storefront), so no second thread is started.

---
## Faster

- The dashboard's KPI tiles share one analytics request, and the products summary counts every status in one grouped query.

---
## Fixed

- Customers are no longer sent what the store and the driver write to each other: pushes, inbox entries and live events skip the private driver thread.
- Amounts are shown in their currency's own decimals, so JPY and MNT are no longer divided by a hundred (spreadsheets too), and every money field saves its amount in minor units.
- Dashboard widgets follow the Today, Week and Month toggle.
- A truck's name shows on the map as text, never as markup.
- Escape in a catalog's New category field no longer adds an unsaved category.
- Closing the product sheet no longer throws; Launch App opens in a new window.
- Every text field says what goes in it.

---
## Upgrading

- **Run the migrations** (`php artisan migrate`): `create_pallet_order_sync_tables` adds `pallet_store_maps` and `pallet_order_syncs`. They stay empty unless Pallet is installed.
- **Requires** fleetbase/core-api **^2.1.0**, `@fleetbase/ember-core` and `@fleetbase/ember-ui` **^0.5.0**, and console **>=0.10.0**. Works with Fleet-Ops 0.8.
- Pallet is optional. Install `fleetbase/pallet-api` / `@fleetbase/pallet-engine` **0.2.0** to sync products, stock and orders.
- No new settings. Money fields read their amount from `@onChange` (ember-ui 0.5).

---
## Need help?
- [GitHub Discussions](https://github.com/fleetbase/fleetbase/discussions)
- [Discord](https://discord.gg/HnTqQ6zAVn)
---
