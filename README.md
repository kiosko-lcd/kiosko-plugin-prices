# kiosko-plugin-prices

A watch on products in online shops. Paste a product's link and the panel shows its price, how it moved, its lowest in 30 and 90 days and a chart of its history; it tells you when the price reaches your target, drops sharply or the product is back in stock. Prices are read a few times a day from what the shop publishes in its page for programs (schema.org data), and kept as a history on this machine. Quiet while nothing moves; a product at your price takes its tile.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![One product at your price](docs/product.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-prices`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-prices
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then add your products in **Settings → Data sources → Prices**: the link of each product's page, as your browser shows it, and a target price if you have one.

## Requirements

Nothing to install, no account, no key. Shops that publish their prices for programs, which most do, because search engines read them the same way (see [Which shops work](#which-shops-work)).

## What it does on your machine

- **Network**: only the product pages you paste (`network: user`), each at most once per period (six hours by default, never under one). **Never your local network**: addresses on it (`192.168.…`, `10.…`, `localhost`, `*.local`, `*.lan`, link-local and cloud-metadata addresses, IPv6 private ranges) are refused, before connecting and for every address a name resolves to, redirects included. Shops are on the internet, and a price watcher has no business reading your router's or your NAS's pages, nor letting a configuration someone else wrote make Kiosko read them. (The `uptime` plugin, whose job is your own services, does reach them.)
- **What it sends**: a plain `GET` saying what it is (`User-Agent: kiosko-plugin-prices/0.1.0 Kiosko (+https://kioskolcd.dev)`) and your language, so the shop answers in it. No cookies, no account, nothing about you.
- **Files**: the price history, in its data folder (`history.json`, a megabyte at most with thirty products), and the list of products the background job checks (`watch.json`).
- It runs no programs.

## How the price is read

One page per product, read like a search engine reads it, from the data the shop puts there for programs:

1. **JSON-LD** (`<script type="application/ld+json">`): the page's `Product` (also inside an `@graph`, or a `ProductGroup` with sizes and colours) and its `offers`: an `Offer`, several, or an `AggregateOffer` (`lowPrice`, said to be a *from* price). The product the page is about, not the ones it suggests; not a crossed-out price, nor one that starts later.
2. **Microdata** (`itemprop="price"`, `priceCurrency`, `availability` in a schema.org `Product` or `Offer`).
3. **OpenGraph** product tags (`product:price:amount`, `product:sale_price:amount`, `og:price:amount`).

Prices as shops write them (`54.99`, `"1.299,00 €"`, `"1,299.00"`), the currency, and the availability (in stock, few left, pre-order, out of stock). With several offers, the cheapest new one in stock, saying which ("cheapest of 4 · ⟨seller⟩", "option 38"); with sizes at different prices, the one you ask for (**Size or variant**) or the cheapest, saying which size it is, and saying so when yours is not on the page. The name and picture come from the same data unless you give a name.

A shop that publishes no price a program can read, or answers with a wall against programs (403, a "Just a moment…" or "Access Denied" page, a captcha, 429), is **said so** on the widget, and left alone for a while: half a day, then a day, then every three for a wall; as long as it asks for a 429. Its protections are never got round: no headless browsers, no browser's headers, no other addresses, no quick retries.

## Widgets

### Price — `prices/product`

One product, big: its price, how it last moved (an arrow, the percentage and what it was), the chart of its history with your target dashed across it, and below, how far it is from your target, its 30- and 90-day lows, whether it is in stock, which offer it is and when it was read. At or under your target it is framed and keeps the tile; back in stock, it says so. On a screen that takes taps, a tap shows the next product.

![Price](docs/product-bar.png)

![Back in stock](docs/product-small.png) ![In Spanish](docs/product-es.png)

![A shop that blocks programs](docs/product-blocked.png) ![In Chinese](docs/product-zh.png)

| Option | | Default |
|---|---|---|
| `product` | Which of your products | the first |
| `days` | Days in the chart (7–90) | 90 |
| `showChart` | The history chart | on |

### Prices — `prices/list`

All your products, a row each: name, price and its last move; with two lines, also the shop and how far it is from your target (or its 90-day low, or why it couldn't be read). The ones at or closest to their target first, the biggest drops first, or as in your list.

![Prices](docs/list.png)

![Two lines](docs/list-detailed.png) ![Small](docs/list-small.png)

| Option | | Default |
|---|---|---|
| `products` | Which: names or shops (`ikea.com`, `*auriculares*`, `!amazon.es`) | all |
| `sort` | `target` (closest to its target), `drop` (biggest drop) or `list` | `target` |
| `rows`, `layout` | How many rows (0: as many as fit), `one-line` or `detailed` | auto |

A **Prices** page template (Editor → New page) puts the two together.

## Data source — `prices/products`

Read every 10 minutes from the history (cheap); a shop is asked only for the products that are due, so however often it is read, each page is asked for at most once per period.

| Option | | Default |
|---|---|---|
| `products` | Up to 30: the product page's link (`url`), a `name` (empty: the page's), a `target` price (0: none), its `currency` (`auto`: the page's) and, for pages with sizes, the `variant` you want | — |
| `checkEveryMs` | How often each product is checked; never under an hour | 6 h |
| `notifyTarget` | Alert when a price reaches its target | on |
| `notifyDrop` | Alert when a price drops at least this much from the one before (0: never) | 10 % |
| `notifyRestock` | Alert when a product is back in stock | on |

The history keeps every change of the last 90 days, a point a day (the day's lowest) back to 400 days, and nothing older; a product taken off the list is forgotten two months after.

## Background job — `prices/check`

**Off until you turn it on** (Settings → Plugins → Prices). Once an hour it checks the products that are due, with the same period, history and manners as the source, so the history goes on while no widget shows it (another page, the panel asleep). With a widget on screen it mostly finds nothing to do ("Nothing was due").

## Alerts

From the source (also with no widget on screen, if you turn on **Watch for alerts without a widget** for it in Settings → Data sources):

| | |
|---|---|
| **At your price: ⟨price⟩** | The price is at or under your target (and it can be bought). Once each time it gets there |
| **Price drop: ⟨price⟩ (−12 %)** | It dropped at least `notifyDrop` from the price before, in the last day (said once; a drop that reaches the target is said as the target) |
| **Back in stock: ⟨price⟩** | It was out of stock and isn't any more |

The price goes in the title, where a panel never cuts it; the product's name and your target below.

## Which shops work

Tried on 2026-12-04 with one request to each, from Spain:

| Shop | What it answered | On the panel |
|---|---|---|
| MediaMarkt | The page, JSON-LD `Product` with four offers (its own and marketplace sellers) | The price: the cheapest offer, saying whose |
| IKEA | The page, JSON-LD | The price |
| Leroy Merlin | The page (after a redirect to the product's new address), JSON-LD | The price |
| Zalando | The page, JSON-LD `ProductGroup` with a price per size | The cheapest size's price, saying which, or the size you ask for |
| PcComponentes | 403, Cloudflare's "Just a moment…" | *This shop blocks automatic reads* |
| Decathlon | 403, Cloudflare's "Just a moment…" | *This shop blocks automatic reads* |
| El Corte Inglés | 403, Akamai's "Access Denied" | *This shop blocks automatic reads* |
| Fnac | 403, a "maintenance" page for programs | *This shop blocks automatic reads* |
| Amazon.es | The page, with no price in it for programs | *This shop doesn't publish the price in a readable format* (it may also answer with a robot check: then *blocks automatic reads*) |

Shops change their pages and their walls; a shop that blocks today may not tomorrow, and the plugin keeps trying, slowly. Amazon's prices are only available to programs through paid services (Keepa and the like), not used here.

## Tested against

- **The pages of those nine shops**, recorded with `scripts/capture-fixtures.ts` (one request each; only the parts the reader looks at, no cookies: see NOTICE) in `src/fixtures`, and read in the unit tests; and made-up pages for what none of them uses (microdata, OpenGraph tags, an `@graph`, `AggregateOffer`, crossed-out and future prices, several currencies).
- **A local web server**, in the unit tests: redirects (too many, to other schemes), pages too big or compressed into something too big, gzip and brotli, other charsets, answers that never end, non-HTML answers; and the local-network refusals (literal addresses, `localhost`, IPv4 in IPv6, local names).
- **Kiosko 0.2.28**, in a sandbox, with the plugin isolated in its own process: a bar screen in Spanish with the two widgets reading MediaMarkt, IKEA, Leroy Merlin, Zalando, PcComponentes and Amazon.es live (six requests), the target alerts raised and seen, and the job run ("Nothing was due").

## Development

```sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
node --conditions=source scripts/screenshots.ts        # docs/*.png
node --conditions=source scripts/capture-fixtures.ts   # src/fixtures: one request to each shop, 3 s apart
```

To try it in a running Kiosko without publishing: `kiosko plugins link .` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(`kiosko/` and `kiosko-plugins/kiosko-plugin-prices/`) and run `npm install` in
`kiosko/`; its workspaces link every plugin found in `../kiosko-plugins`.

## License

MIT. The shops' names, products and prices are theirs; this plugin is not related to any of them.
