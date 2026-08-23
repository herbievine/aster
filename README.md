# aster — groceries, recipes, batch cooking

Installable PWA that learns what food costs you and where, then plans a week of
batch cooking around the cheapest way to buy it. Backed by a small Hono API over
SQLite.

Three things, in the order they feed each other:

1. **Receipts become prices.** Photograph a till roll; Google Vision reads it,
   a parser turns the rows into line items, and you confirm them. Each line is
   normalised into €/kg, €/L or €/unit, so what you paid at Lidl in March is
   comparable to what you paid at Carrefour last week.
2. **Recipes.** What you cook, keyed on the protein, the equipment it needs, how
   long it takes, and what goes in it. Ingredients link to products, which is
   what gives a recipe a price.
3. **The weekly plan.** Say how many meals you want. It proposes them — cheapest
   first, but varied, and never the same thing you had last week. Adjust
   individually, then it becomes a shopping list grouped by whichever shop is
   cheapest for each item, with everything you already own ticked off.

## The price model

**Cheapest means cheapest among the shops you have actually been to.** There is
no shelf data and no scraping. A vendor has a price for a product because you
once bought it there and scanned the receipt, which means the app is useless on
day one and gets better every week.

Two consequences worth knowing:

- A price older than `PRICE_WINDOW_DAYS` (120) stops counting. Beyond about a
  season a stale observation is worse than none — it wins the comparison against
  a shop you checked last week and sends you across town for a number that no
  longer exists. The full history is still shown on the product page.
- An ingredient with no price counts as **not free** when ranking suggestions.
  Counting it as zero made the recipes the app knew least about rank cheapest,
  which is exactly backwards. The number on screen stays the honest
  priced-only total; the imputation only affects ordering.

Money is whole cents everywhere. SQLite has no decimal type, and a euro-valued
float cannot hold 8.99, so summing a shopping list in floats drifts.

## Units

Three canonical units — `kg`, `L`, `unit` — fixed per product, because a price
history is only comparable if every entry is in the same one. Anything written
on a receipt or in a recipe converts into it; a conversion that would cross
between mass and volume is **refused rather than guessed**. 500 g of oil and
0.5 L of oil are only the same if you know its density, and this app does not.
Such a line is still stored, just without a comparable price.

## Reading a receipt

`apps/api/src/lib/receipt.ts`. Vision returns words and where they sat on the
page, not structure. Two things make reading them more than a sort.

**The photo is rarely upright.** A receipt is long and thin, so it gets
photographed sideways as often as not. Vision reads rotated text fine but
reports boxes in image coordinates, which means "same row" is not "same y".
The page is straightened first using the text's own baseline direction — a
word's first-to-second vertex runs along its baseline whatever the page
rotation — after which rows can be clustered horizontally. Tested at 90, -90,
180 and 7 degrees.

**"The last price on the row" is wrong.** It holds on a French till roll with
one price column. A Belgian one prints three — `Prijs`, `Totaal`, and `LG`, the
returnable-glass deposit that is `0,00` on almost every line — so the last
number is a deposit and every line reads as costing nothing.

The total is identified by arithmetic instead: on a priced row, one number is
the quantity times another. That holds whatever order the columns are in and
whatever else is printed beside them, so it needs no knowledge of the layout.
Verified against a real 13-line Etterbeek receipt, where `quantity x Prijs`
reproduces `Totaal` on every line and the parse reconciles to the printed
`Goederen` total exactly.

> `Goederen` (goods) is preferred over `Te betalen` (amount tendered) when a
> receipt prints both, because the latter includes the bottle deposit — which
> is not a line, and would make an otherwise perfect parse look 30 cents wrong.

The cases that matter, all covered by `pnpm test`:

| On the receipt | Read as |
| --- | --- |
| `PLT BLC FILET 8,09` then `0,900 kg x 8,99 EUR/kg` | 0.9 kg for 8,09 → 8,99/kg |
| `RIZ LONG 1KG 1,89` | 1 kg for 1,89 → 1,89/kg |
| `YAOURT NATURE 4 x 0,45 1,80` | 4 units for 1,80 |
| `0,508 kg Haché Bœuf 24,45 12,42 0,00` | 0.508 kg for 12,42 → 24,45/kg |
| `2 Yaourt Entier 2,92 5,84 0,30` | 2 units for 5,84, deposit ignored |
| a label too long for its row, numbers on the next | one item |
| `TOTAL`, `Te betalen`, `Leeggoed`, `BANCONTACT` | not groceries |

Noise words are French *and* Dutch, because Brussels tills print either.

Reading is a **job, not a request**. A read takes 20-110 seconds and Cloudflare
gives a proxied request 100 seconds before returning a 524 and discarding
whatever the origin was about to say — so `POST /receipts/scan` answers `202`
with a job id and the client polls. The poll returns `200` even for a failed
read, because the request succeeded; the answer is just "it didn't work, and
here's why". Putting that explanation in a 5xx would hand it back to the proxy
to throw away, which is the whole problem the job exists to route around.

Jobs live in memory with a 15-minute TTL. A scan in flight is worth nothing
after a restart — the photo is still on the phone — so persisting it would buy
nothing and cost a table.

**Nothing is saved straight from a photo.** `POST /receipts/scan` proposes;
`POST /receipts` stores what you confirmed. OCR misreads a decimal often enough
that auto-saving would poison the price history, and a price wrong by a factor
of a thousand goes on winning every "cheapest shop" comparison forever precisely
because it is wrong. The review screen also checks the parsed lines against the
receipt's printed total, which is the cheap way to catch a dropped row.

Confirming a line records a **product alias** for that vendor, so the same shop's
next receipt categorises itself. Aliases are per-vendor because labels are:
Lidl's `PLT BLC` and Carrefour's `FIL POULET` are the same chicken, and nothing
about the strings says so.

## Suggesting a week

`apps/api/src/lib/planning.ts`. Deterministic, no model in the loop — the same
inputs give the same plan, which is what makes "adjust it individually"
comprehensible: swapping one meal does not reshuffle the other three.

Greedy, cheapest-per-serving first, with penalties for repeating a protein
already in the plan and for anything cooked recently. Picking the N cheapest
outright would hand you the same lentil stew four times, which is the failure
mode the whole app exists to avoid: a plan you will not eat costs more than the
one you did not pick.

## Stack

- **web** — Vite + React + TypeScript, shadcn/ui (Tailwind v4), TanStack Router
  (file-based; `src/routeTree.gen.ts` is generated by the Vite plugin — do not
  edit it), TanStack Query, zustand for the theme, `vite-plugin-pwa`. Served as
  static files by nginx.
- **api** — Hono on Node, Drizzle + better-sqlite3. Migrations in
  `apps/api/drizzle` are applied at boot.

API types are hand-written in `apps/web/src/lib/types.ts` rather than inferred
through hono's RPC client, which is what the sibling projects do. With five
mounted routers that inference is the slowest thing in the build and produces
unreadable errors. `pnpm typecheck` still fails on either side if they drift.

### Routes

Mobile-first, with a bottom tab bar. `src/routes/_app.tsx` renders the tab bar
around the five tabs; the scanner, editors and shopping list sit outside it
because each owns its bottom edge with a fixed action bar.

| File | URL | |
| --- | --- | --- |
| `_app.index.tsx` | `/` | this week, and recent receipts |
| `_app.plan.tsx` | `/plan` | the weekly batch-cook flow |
| `_app.recipes.tsx` | `/recipes` | what you know how to cook |
| `_app.prices.tsx` | `/prices` | every product, at its best price |
| `_app.settings.tsx` | `/settings` | theme, shops, OCR status |
| `scan.tsx` | `/scan` | photograph a receipt, confirm the lines |
| `plan.$id.tsx` | `/plan/<id>` | the shopping list, grouped by shop |
| `recipe.$id.tsx` | `/recipe/<id>` | recipe editor (`/recipe/new` to add) |
| `product.$id.tsx` | `/product/<id>` | one product's price history |

`/recipe/new` is the only thing distinguishing a new recipe from an existing
one — no separate route, no `isNew` flag, so the form has exactly one shape.

> **Migrations run with foreign keys off** (`src/db/index.ts`), then
> `PRAGMA foreign_key_check` before turning them back on. SQLite cannot alter a
> table in place, so drizzle emits rebuilds ending in `DROP TABLE`; with foreign
> keys on, that DROP fires `ON DELETE CASCADE` and takes every child row with
> it. Drizzle writes `PRAGMA foreign_keys=OFF` into those migrations, but the
> pragma is a no-op inside a transaction and the migrator uses one, so it has to
> be set on the connection instead. Getting this wrong empties every price you
> have ever recorded while leaving `receipts` intact — silent, and only visible
> later.

web and api are **separate origins**, so the API needs CORS configured
(`CORS_ORIGIN`).

## API

No `/api` prefix — the API is its own host.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | public; used by the container healthcheck |
| `GET` | `/meta` | closed vocabularies, and whether OCR is configured |
| `GET` | `/vendors` | shops, with receipt counts |
| `GET` `POST` | `/products` | list with cheapest price; create |
| `GET` `PATCH` `DELETE` | `/products/:id` | detail with per-vendor prices and history |
| `POST` | `/receipts/scan` | start reading a photo; `202 {jobId}`, writes nothing |
| `GET` | `/receipts/scan/:jobId` | poll it: `pending` / `done` / `error` / `expired` |
| `GET` `POST` | `/receipts` | history; store a confirmed receipt |
| `GET` `DELETE` | `/receipts/:id` | |
| `GET` `POST` | `/recipes` | |
| `GET` `PUT` `DELETE` | `/recipes/:id` | `PUT` is a full replace |
| `POST` | `/plans/suggest` | propose meals; writes nothing |
| `GET` `POST` | `/plans` | |
| `GET` `DELETE` | `/plans/:id` | plan, list, and totals grouped by shop |
| `PUT` | `/plans/:id/recipes` | swap meals; regenerates the list |
| `PATCH` | `/plans/:id/items/:itemId` | tick something off as already owned |

Everything except `/health` requires `Authorization: Bearer $API_TOKEN` when
`API_TOKEN` is set.

Deleting a product leaves its receipt lines behind as uncategorised
(`ON DELETE SET NULL`) — the money was still spent, and removing a mis-created
product should not erase a receipt you photographed.

The shopping list is **stored, not derived on read**. `owned` is a decision you
make in your kitchen and would be lost on every refresh; the vendor and price
are frozen with it, so a receipt scanned mid-week cannot silently reprice the
list in your hand.

## Env

**api** (runtime)
- `GOOGLE_VISION_API_KEY` — enables receipt scanning. Everything else works
  without it; the key is checked at call time, not at boot, so an absent key
  never takes the app down.
- `API_TOKEN` — bearer token; when empty, auth is open
- `CORS_ORIGIN` — allowed web origin; defaults to `*`
- `PORT` — default `3000`
- `DATA_DIR` — SQLite location (default `/data` in Docker, `apps/api/data` locally)

**web** (baked in at **build** time, not runtime)
- `VITE_API_URL` — public URL of the API
- `VITE_API_TOKEN` — same value as `API_TOKEN`

> Because both web vars are compiled into the bundle, **changing them requires
> rebuilding the web image** — restarting the container is not enough.

## Develop

```bash
pnpm install
pnpm dev          # api on :3000, web on :3001
pnpm lint         # biome check
pnpm typecheck    # tsc --noEmit, both apps
pnpm test         # receipt parser + unit conversion checks
pnpm lint:fix
```

> `pnpm dev` runs under turbo's strict env mode, so it only forwards env vars
> turbo declares — `PORT=3010 pnpm dev` silently keeps port 3000. To override,
> run the app's own script: `cd apps/api && PORT=3010 pnpm dev`.

## Deploy (marvin)

Raw Docker Compose behind Caddy, with Cloudflare Tunnel terminating TLS.

- Compose file + `.env` live on marvin at `~/aster.herbievine.com`
  (the compose file is host-specific and not tracked here).
- Hosts: `aster.herbievine.com` (web) and `aster-api.herbievine.com` (api).
  Cloudflare's universal TLS only covers single-level subdomains, so the API gets
  `<name>-api`, not `api.<name>`. Routes live in `/opt/edge/Caddyfile` and
  `/opt/edge/cloudflared/config.yml`.
- SQLite persists in the `aster_aster-data` volume mounted at `/data`.

```bash
cd ~/aster.herbievine.com
git pull
docker compose -f docker-compose.pi.yml up -d --build
```

`apps/web/nginx.conf` marks `index.html`, `sw.js`, `registerSW.js` and the
manifest `no-cache` while letting Vite's fingerprinted `/assets/` be cached
forever. Those four are the only files that point at a new build, so without it
a browser keeps serving a cached shell and its precached bundle long after a
deploy — which looks exactly like the deploy not working.
