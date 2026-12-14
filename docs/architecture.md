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

## Related docs

- `docs/data-sources.md` — source endpoints and adapter details.
- `docs/matching.md` — matching tiers and rules.
- `docs/privacy.md` — data flows and privacy guarantees.
- `docs/prior-art.md` — how this compares to existing tools.
- `AGENTS.md` — commands, conventions and definition of done.
