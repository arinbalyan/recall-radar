# Architecture

RecallRadar is a pnpm monorepo with a pure shared kernel, a read-only public API, and a
local-first web client.

```
                 official recall sources (5)
                            │ daily cron
                            ▼
  apps/api (Hono, Cloudflare Worker) ──► D1 (source_records, recalls, ingest_runs)
        │                                        │
        │ GET /v1/recalls, /v1/index, /health     │
        ▼                                        ▼
  apps/web (React PWA) ──► IndexedDB ──► packages/core matching ──► matches UI
        ▲
  packages/ui (shared components)   packages/core (pure domain kernel)
```

## Packages

| Path              | Responsibility                                                                                                                 | May import             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `packages/core`   | Domain types and Zod schemas, identifier/text normalization, tiered matching, confidence, dedupe. Pure, deterministic, no I/O. | itself                 |
| `packages/ingest` | One `SourceAdapter` per official source (cpsc, openfda, nhtsa, health-canada, uk-opss), HTTP helper, registry.                 | `core`, `db`           |
| `packages/db`     | Drizzle schema, migrations, repositories for D1.                                                                               | `core`                 |
| `packages/ui`     | Shared React components.                                                                                                       | `core`                 |
| `packages/config` | Shared TS/ESLint/Vitest/Prettier presets.                                                                                      | itself                 |
| `apps/api`        | Hono worker: public recall API, cron ingest entrypoint.                                                                        | `core`, `ingest`, `db` |
| `apps/web`        | React + Vite PWA: local inventory, index sync, client-side matching.                                                           | `core`, `ui`           |

Dependency direction is enforced by `eslint-plugin-boundaries` in CI. `core` never
imports an app, the database, the network or the DOM.

## Data flow

1. **Ingest** (daily cron): each adapter fetches its public feed, normalizes records, and
   the pipeline upserts `source_records` by `(source, source_id)` with the raw payload and
   content hash. Affected canonical rows in `recalls` are recomputed by dedupe key.
2. **Serve**: the Worker exposes paginated recalls, a versioned sharded offline index,
   and per-source health. It never accepts user data.
3. **Match**: the PWA downloads the index into IndexedDB, stores inventory locally, and
   runs `packages/core` matching in the browser. Matches are ranked by tier then
   severity, each with `reasons[]` and official notice links.

## Public API (`apps/api`)

The API is a read-only Hono worker backed by D1. Every route is `GET` (`OPTIONS` is
answered for CORS); any other method returns `405` and writes nothing. There are no
accounts, cookies or inventory endpoints.

Error responses always use `{ "error": { "code", "message" } }` with `400
invalid_query`, `404 not_found`, `405 method_not_allowed` or `500 internal_error`.
CORS allows any origin for reads with no credentials. Responses are public and
cacheable: recalls and health `max-age=60`, the manifest `max-age=300`, and index
shards `max-age=31536000, immutable`.

| Route                      | Response                              | Notes                                                              |
| -------------------------- | ------------------------------------- | ------------------------------------------------------------------ |
| `GET /v1/recalls`          | `{ data: Recall[], nextCursor }`      | Cursor pagination and filters; see below.                           |
| `GET /v1/recalls/:id`      | `Recall`                              | `404` when the id is unknown.                                       |
| `GET /v1/index/manifest`   | `IndexManifest`                       | ETag / `304` on `If-None-Match`.                                    |
| `GET /v1/index/shards/:id` | `CompactRecall[]`                     | ETag / `304`; `404` for a shard outside the current version.       |
| `GET /health`             | `HealthResponse`                      | Per-source ingest status; never secrets or stack traces.           |

### `GET /v1/recalls`

Query parameters: `limit` (integer 1..100, default 25), `cursor` (opaque), `source`,
`category`, `severity` and `q` (free text over title, product name, brand and model).
Invalid values, an out-of-range limit or a malformed cursor return `400
invalid_query`. The page is ordered by `(recalledAt DESC, id DESC)`; `nextCursor` is
`null` on the last page. The cursor is opaque base64url of that sort pair, so pages
have no duplicates or gaps while ingest inserts rows.

`Recall` fields: `id`, `dedupeKey`, `title`, `productName`, optional `brand`, `model`,
`hazard`, `remedy`, `publishedAt`, `category`, `severity`, `recalledAt`, `identifiers[]`,
`lotCodes[]`, `sources[]` (official notice refs with `source`, `sourceId`,
`sourceUrl?`) and `updatedAt`.

### Offline index

`GET /v1/index/manifest` returns
`{ version, generatedAt, total, shardSize, shards: [{ id, count }] }`. `version` is a
deterministic FNV-1a hash of the sorted `id:updatedAt` pairs, `generatedAt` is the
latest recall `updatedAt` (epoch when empty), and `shardSize` is 500. A shard id is
`<version>-<n>`, so shards are immutable per version: the client re-downloads only when
the manifest version changes. The manifest ETag is `"<version>"`; a shard's ETag is its
id. `If-None-Match` returns `304` with no body.

A shard is an array of compact recalls: `id`, `title`, `productName`, optional `brand`
and `model`, `category`, `severity`, `identifiers`, `recalledAt` and `sources`.
Downloading every shard reconstructs the manifest `total` with no duplicate ids.

### `GET /health`

Returns `{ ok, service, version, sources }` with `service: "recallradar-api"`. Every one
of the five source ids is present even when it never ran. Each source has `status`
(`never`, `running`, `ok` or `error`), `lastRunAt` (string or null), `counts` (last run
counters such as drafts/errors/affected, or null) and `error` (one bounded line, or
null). `ok` is false only when a source is in `error`. API keys, raw payloads and stack
traces are never included.

## Ingest pipeline and cron

`runIngest` (`apps/api/src/pipeline.ts`) runs each adapter in isolation: it opens an
`ingest_runs` row, upserts drafts by `(source, sourceId)` with the raw payload, collects
affected dedupe keys, closes the run with status and counters, and recomputes canonical
recalls once per run. One adapter throwing (or a source returning no drafts with
errors) marks only that source as `error`; the others always run. Logs contain counts
and error messages only, never payloads.

The Worker's `scheduled` handler runs the ingest through `ctx.waitUntil` and is
configured in `wrangler.toml`:

```toml
[triggers]
crons = ["0 6 * * *"]
```

That is one daily pull at 06:00 UTC. There is intentionally no admin HTTP route; to
trigger it locally use `wrangler dev --test-scheduled` and request
`/__scheduled?cron=0+6+*+*+*`.

## Deploy configuration

`apps/api/wrangler.toml` declares the worker (`name = "recallradar-api"`,
`main = "src/index.ts"`) and its D1 binding:

```toml
[[d1_databases]]
binding = "DB"
database_name = "recallradar"
database_id = "00000000-0000-0000-0000-000000000000"
```

The zero UUID is a placeholder so local development and `wrangler deploy --dry-run`
work without an account; the real `database_id` printed by `wrangler d1 create
recallradar` is set at deploy. Migrations are applied with `pnpm db:migrate:local` or
`pnpm db:migrate:remote` using `packages/db/wrangler.toml`. The web app deploys to
Cloudflare Pages (`pnpm deploy:web`), the API with `pnpm deploy:api`. No secrets are
committed; the optional openFDA key is a Worker secret.

## Trust boundaries

- The server holds only public recall data. There are no accounts and no inventory
  endpoints.
- Inventory, notes and purchase data exist only in IndexedDB on the user's device.
- Third-party lookups (NHTSA VIN decode, barcode identity services) are explicit,
  user-initiated and disclosed. See `docs/privacy.md`.

## Deploy topology

Cloudflare free tier: Workers (`apps/api`) with a daily Cron Trigger, D1 for recall data,
Pages for the static PWA (`apps/web`). Configuration lives in `apps/api/wrangler.toml`
and the Pages deploy script; no secrets are committed.

## Modularity and acceptance checks

Dependency direction is also proven by building the API with the web app absent.
These are the checks for this change, with the observed results.

1. The API builds when `apps/web` is moved aside:

   ```sh
   tmp=$(mktemp -d)
   mv apps/web "$tmp/web"
   pnpm --filter @recallradar/api build
   mv "$tmp/web" apps/web
   rmdir "$tmp"
   git status --short
   ```

   Observed: the worker built with `wrangler deploy --dry-run --outdir dist`
   (`Total Upload: 1226.68 KiB / gzip: 223.01 KiB`); after restoring `apps/web`,
   `git status --short` showed only the intended doc/test changes, with no moved
   directory or build artifact left behind (it was empty on the pre-change tree).

2. `packages/core` has no app, database, network or DOM imports:

   ```sh
   rg -n "from '(node:|@recallradar/(db|ingest)|react|hono|drizzle|cloudflare)" packages/core/src
   ```

   Observed: no matches. The only external import is `zod` in `types.ts`; everything
   else is relative.

3. Full gate:

   ```sh
   pnpm lint && pnpm typecheck && pnpm test && pnpm build
   ```

   Observed: lint clean; typecheck passed for all 7 packages/apps; 139 tests passed
   (core 45, db 9, web 30, ingest 30, api 25; ui has no tests); build passed, including
   the Vite web bundle and the API wrangler dry-run.

## Related docs

- `docs/data-sources.md` — source endpoints and adapter details.
- `docs/matching.md` — matching tiers and rules.
- `docs/privacy.md` — data flows and privacy guarantees.
- `docs/prior-art.md` — how this compares to existing tools.
- `AGENTS.md` — commands, conventions and definition of done.
