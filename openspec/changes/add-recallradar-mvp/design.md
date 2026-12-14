# Design: RecallRadar MVP

## Context

Greenfield repository. See `proposal.md` for motivation and the five capability specs for
behavioral requirements. Constraints that shape this design:

- Deploy target is the Cloudflare free tier: Workers, D1, Cron Triggers, Pages.
- Inventory is private and lives only in the browser; the server serves public recall data.
- Five public sources with different shapes, no API keys, and one pull per day.
- Matching must be deterministic and shared between the web app, tests and future clients.
- No native dependencies, no paid services, no telemetry.

## Goals / Non-Goals

**Goals:**

- One normalized recall model that can absorb five heterogeneous sources and later more.
- Idempotent ingest with raw-payload auditability and per-source failure isolation.
- A pure, explainable, conservative matcher that runs offline in the browser.
- A small read-only API and a versioned offline index.
- Boundary-enforced monorepo where `core` has zero I/O.

**Non-Goals:**

- Real-time ingest, notifications, accounts or server-side inventory.
- Reverse-engineering EU Safety Gate or bypassing bot protection for FSIS/Australia.
- OCR, receipt parsing, or a mobile app in this MVP.
- Full-text search ranking beyond the tier model.

## Decisions

### D1. pnpm workspace with `core` as the shared kernel

`packages/core` holds domain types, Zod schemas, normalization, matching, confidence and
dedupe; `apps/web` and `apps/api` both depend on it through `index.ts`. Boundaries are
enforced with eslint-plugin-boundaries. *Alternatives:* a single app with a `shared/`
folder (rejected: no enforceable dependency direction, web could import server code), or
Nx/Turborepo (rejected: extra tooling for no build-graph need at this size).

### D2. Layered persistence: immutable source records + derived canonical recalls

D1 stores:

- `source_records`: PK `(source, source_id)`; raw payload, normalized JSON, content hash,
  fetched timestamp, dedupe key.
- `recalls`: the canonical projection read by the API: id, dedupe key, merged display
  fields, severity, identifier union, official links.
- `ingest_runs`: per-source run status, timing, counters, error message.

Ingest writes source records, then recomputes only the canonical rows affected by that
batch from all source records sharing the dedupe key. Nothing is ever thrown away, and the
projection is a pure function of the source layer. *Alternatives:* canonical-only storage
(rejected: loses audit trail and makes dedupe irreversible), or full rebuild every run
(rejected: memory and D1 write cost on the free tier).

### D3. Deterministic cross-source dedupe key

Normalized identity is `brand | model | product tokens | ISO-week(announcedAt)`. Records
with the same key are merged: identifier union, official-URL set, maximum severity,
deterministic field selection (severity desc, then source order, then lexicographic).
Canonical id is `sha256(dedupeKey)` truncated. *Alternatives:* union-find clustering with
date windows (rejected for MVP: non-incremental and unstable ids), or exact recall-number
matching (rejected: numbers are source-specific and never collide across agencies).

### D4. Indexed matching instead of item × recall scans

`buildMatchIndex(recalls)` creates maps for GTIN-14, NDC-11, VIN, normalized brand and
model tokens. `matchItem(item, index)` then evaluates only candidates sharing an
identifier, brand or token, producing tiered matches with `reasons[]`. The engine is pure
and total: same inputs, same ordered output. *Alternatives:* brute-force comparison
(rejected: 1k items × 50k recalls in a browser), or server-side matching (rejected:
violates privacy).

### D5. Tier rules as an explicit, testable policy

Tier 0 = exact VIN/NDC/GTIN. Tier 1 = exact normalized brand + model with category
compatibility. Tier 2 = brand + ≥1 model token + category + date compatibility. Tier 3 =
description similarity, only on explicit search. `shouldAlert` is exactly `tier <= 1`.
Category conflicts demote; a purchase date after the announcement demotes to Tier 3.
Every rule has positive and negative tests, including the "no Tier-2 auto-alert" property.

### D6. Versioned sharded offline index

`GET /v1/index/manifest` returns `{ version, generatedAt, total, shards[] }` with ETag;
`GET /v1/index/shards/:id` returns a JSON array of compact recalls. The web app stores
shards in IndexedDB and only re-downloads when the version changes. *Alternatives:* one
giant JSON (rejected: poor caching and memory), or service-worker caching only (rejected:
the index must be queryable offline and update independently of the app shell).

### D7. Cursor pagination over a stable sort

Listing is ordered by `(announced_at DESC, id ASC)`; the cursor is the base64url of that
pair. D1 prepared statements via Drizzle make pages cheap. *Alternatives:* offset
pagination (rejected: duplicates/gaps when ingest inserts rows).

### D8. Ingest as an isolated pipeline with injected fetch

`SourceAdapter.fetch(ctx)` receives `fetch`, User-Agent, timeout and logger, so adapters
are testable with fixtures. The pipeline runs adapters independently, records each run,
skips unchanged records by content hash, and recomputes affected canonical keys. *Why:*
a source outage or schema drift must never damage other sources.

### D9. Web: React + Vite + Dexie + PWA, no server state

Pages: Matches, Inventory, Add, Settings. Dexie tables: `items`, `indexShards`,
`indexMeta`, `settings`. Matching runs in the client on index update or item change.
`vite-plugin-pwa` (injectManifest) caches the shell; the index is managed by Dexie.
Barcode uses `BarcodeDetector` when present, `@zxing/browser` otherwise. Third-party
lookups (NHTSA VIN decode, barcode identity) are explicit, disclosed, and never automatic.

### D10. Offline-first testing strategy

Vitest per package against fixtures; Playwright for the PWA with a mocked API via route
interception. Live source checks are a separate opt-in script (`pnpm test:smoke`), so CI
needs no network and no keys.

## Risks / Trade-offs

- [Source payload drift breaks an adapter] → Defensive normalizers, one fixture per
  source, per-source health with error text, adapter isolation.
- [D1 free-tier write limits during daily ingest] → Content-hash skip of unchanged
  records, incremental openFDA windows, batched upserts, per-source counters.
- [False positives from reused UPCs or generic brands] → Exact identifier is Tier 0 by
  policy, but the UI shows the product name and notice; Tier 2 is never an alert. The
  limitation is documented in `docs/matching.md`.
- [False negatives from missing identifiers] → Brand/model/token tiers plus explicit
  user search; adapter normalizers extract identifiers where the source provides them.
- [Offline index growth] → Shards, ETag, versioned manifest, IndexedDB storage; only
  matching-relevant fields are shipped.
- [Privacy leak through third-party lookups] → Disabled by default, explicit confirmation
  naming the recipient, one item at a time; no inventory in URLs or bodies.
- [Worker CPU/memory limits during parsing] → Per-source runs, bounded batches, no
  full-corpus rebuild; CPSC full pull is filtered locally but written incrementally.
- [Canonical id churn when normalized identity changes] → Index versions are explicit;
  clients re-sync on version change. Documented as an accepted MVP trade-off.

## Migration Plan

Greenfield. Deploy order: create D1 database and apply migrations → deploy Worker with
cron → trigger one manual ingest → verify `/health` and `/v1/index/manifest` → deploy the
Pages app → install and verify offline mode. Rollback: redeploy the previous Worker/Pages
version; D1 data is exported with `wrangler d1 export` before schema changes. No user data
exists server-side to migrate.

## Open Questions

- Whether NHTSA exposes a VIN-specific recall lookup (the vehicle decode endpoint is
  confirmed). The adapter will verify during implementation; the matching spec already
  treats VIN as Tier 0 only when the recall carries a VIN, so no spec changes either way.
