# Tasks

## 1. Research and planning (M0)

- [x] 1.1 Research recall portals, consumer recall apps, home inventory apps and product-identity data; write `docs/prior-art.md` with the comparison table and "what we do differently". Verify: at least 10 rows with links and no unsourced claims.
- [x] 1.2 Write `AGENTS.md` covering project, layout, exact commands, matching rules, adapter contract, privacy, boundaries, commits, docs and definition of done. Verify: every required section is present and commands match `package.json`.
- [x] 1.3 Run `openspec init`, fill `openspec/project.md`, and create change `add-recallradar-mvp` with proposal, design, tasks and five delta specs. Verify: `openspec status --change add-recallradar-mvp` lists all artifacts.
- [x] 1.4 Validate the planning artifacts before implementation. Verify: `openspec validate add-recallradar-mvp --strict` passes.

## 2. Monorepo scaffold and CI (M1)

- [x] 2.1 Create root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.editorconfig`, MIT `LICENSE` and README skeleton. Verify: `pnpm install` succeeds from a clean checkout.
- [x] 2.2 Add `packages/config` with shared TypeScript, ESLint (flat config + eslint-plugin-boundaries), Prettier and Vitest presets. Verify: `pnpm lint` runs on the empty workspace without errors.
- [x] 2.3 Scaffold `packages/core`, `packages/ingest`, `packages/db`, `packages/ui`, `apps/api`, `apps/web`, each with `package.json`, `tsconfig.json`, `src/index.ts` and a minimal build. Verify: `pnpm build` and `pnpm typecheck` pass.
- [x] 2.4 Add a minimal Hono worker (`/health` → ok) and a minimal React app shell. Verify: `pnpm --filter @recallradar/api build` and `pnpm --filter @recallradar/web build` succeed.
- [x] 2.5 Add `.github/workflows/ci.yml` running install, lint, typecheck, test and build offline. Verify: the same command sequence passes locally in one shell.
- [x] 2.6 Add dependency-boundary rules matching `AGENTS.md` plus a deliberate violation test that must fail lint. Verify: violating import fails, compliant import passes.
- [x] 2.7 Write `docs/architecture.md` skeleton and README quick start. Verify: documented commands run as written.

## 3. Core domain, normalization and matching (M2)

- [x] 3.1 Define `SourceId`, `Severity`, `ProductCategory`, `Identifier`, `Recall`, `InventoryItem`, `Match` and their Zod schemas in `packages/core`. Verify: unit tests parse valid and reject invalid samples.
- [x] 3.2 Implement identifier normalization (GTIN-14 from UPC/EAN, NDC-11, VIN, brand/model folding). Verify: tests cover UPC/EAN/GTIN convergence, NDC 10↔11 digit, VIN case/whitespace.
- [x] 3.3 Implement text tokenization and similarity helpers used by Tier 2/3. Verify: tests cover punctuation, stopwords and short tokens.
- [x] 3.4 Implement `buildMatchIndex` and `matchItem` with Tier 0–3, category compatibility and date rules, producing `reasons[]`. Verify: tests for VIN exact, UPC exact, brand+model exact, category conflict demotion, date incompatibility, weak Tier 2.
- [x] 3.5 Implement ranking and `shouldAlert`. Verify: property test that no Tier 2/3 match ever alerts, and stable ordering across repeated runs.
- [x] 3.6 Implement dedupe key and canonical merge (identifier union, best severity, official URL set, deterministic field choice). Verify: tests for merging two sources and keeping distinct recalls separate.
- [x] 3.7 Write `docs/matching.md` with tiers, rules and known limits. Verify: every rule in the doc has a corresponding test name.

## 4. Fixtures and source adapters (M2–M3)

- [x] 4.1 Capture trimmed live payloads for all five sources into `fixtures/<source>/` with a README and no personal data or secrets. Verify: every fixture parses as JSON/XML/RSS/Atom and contains no URLs with tokens.
- [x] 4.2 Define `SourceAdapter`, `FetchContext`, the registry and a shared HTTP helper (User-Agent, timeout, retry with backoff). Verify: unit tests for timeout, retry limit and User-Agent header.
- [x] 4.3 Implement the CPSC adapter. Verify: fixture test normalizes records and a malformed record is skipped, not fatal.
- [x] 4.4 Implement the openFDA adapter for food, drug and device. Verify: fixture tests per endpoint, optional key path tested with and without a key.
- [x] 4.5 Implement the NHTSA adapter and VIN-decode helper. Verify: fixture test and 17-character VIN validation; document whether a VIN-specific recall endpoint exists.
- [x] 4.6 Implement the Health Canada RSS adapter(s). Verify: fixture test parses each configured category feed.
- [x] 4.7 Implement the UK OPSS Atom adapter. Verify: fixture test normalizes entries and handles missing fields.
- [x] 4.8 Write `docs/data-sources.md` with endpoint, status, fields used, limits and blocked sources. Verify: each adapter's endpoints match the doc.

## 5. Database, ingest pipeline and API (M3)

- [x] 5.1 Add Drizzle schema for `source_records`, `recalls`, `ingest_runs` and generate the first migration. Verify: `pnpm db:migrate:local` applies cleanly to a fresh local D1.
- [x] 5.2 Implement repositories: upsert source record by content hash, list affected dedupe keys, recompute canonical rows, list/get recalls, read health. Verify: integration tests with D1 cover insert, update, idempotent re-run and health.
- [x] 5.3 Implement the ingest pipeline runner (per-source isolation, counters, errors, logging without payloads). Verify: double-run test shows zero new rows the second time and one failing adapter does not affect others.
- [x] 5.4 Wire the cron trigger (daily) and a manual trigger entrypoint. Verify: scheduled handler tested locally and documented.
- [x] 5.5 Implement `/v1/recalls` (cursor, filters) and `/v1/recalls/:id` with Zod validation and error handling. Verify: route tests for first page, cursor continuation, filters, 400 and 404.
- [x] 5.6 Implement `/v1/index/manifest`, `/v1/index/shards/:id` and ETag/304. Verify: tests that shards reconstruct the manifest total without duplicate ids.
- [x] 5.7 Implement `/health` with per-source status and no secrets. Verify: test asserts all five sources and no key/stack fields.
- [x] 5.8 Document API routes and deploy configuration in `docs/architecture.md`. Verify: every route in the doc exists in tests.

## 6. Web app: inventory, matching UI, PWA (M4)

- [ ] 6.1 Define Dexie tables (`items`, `indexShards`, `indexMeta`, `settings`) and repositories. Verify: tests with fake-indexeddb for CRUD, persistence and export/import round trip.
- [ ] 6.2 Implement the API client and index sync (manifest, version check, shard download). Verify: mocked-fetch tests for first sync, up-to-date skip and error with previous index retained.
- [x] 6.3 Build inventory list, edit and delete with the manual add form. Verify: component tests and Playwright add-then-reload persistence.
- [ ] 6.4 Build barcode scanning (BarcodeDetector + JS fallback) and VIN entry with the explicit NHTSA disclosure. Verify: tests for both decode paths, denied camera and no request when decoding is declined.
- [ ] 6.5 Build the match list: tier labels, severity, hazard, remedy, reasons, official links, "Possible match, confirm" without alert styling. Verify: component tests per tier and a link assertion.
- [ ] 6.6 Add PWA manifest, icons and injectManifest service worker. Verify: Playwright offline reload shows inventory and last index.
- [x] 6.7 Add the privacy acceptance test: adding an item issues no inventory-bearing network request. Verify: Playwright intercepts all requests and asserts none contain inventory fields.
- [ ] 6.8 Write `docs/privacy.md` with the data-flow table and the third-party disclosure rules. Verify: doc matches the network test behavior.

## 7. Dedupe tuning, integration and release (M5)

- [x] 7.1 Create `examples/demo-inventory.json` and `examples/expected-matches.json`; add a test that runs them through the matcher. Verify: expected matches (including one weak possible case) are reproduced exactly.
- [ ] 7.2 Add a cross-source dedupe integration test using overlapping CPSC/Health Canada fixtures. Verify: one canonical recall with the identifier union and both links.
- [ ] 7.3 Run the full acceptance suite: unit, integration, Playwright and boundary checks. Verify: all green in one `pnpm test && pnpm test:e2e` run.
- [ ] 7.4 Verify modularity: remove `apps/web`, confirm `apps/api` still builds; inspect `core` imports. Verify: both commands documented in the test plan.
- [ ] 7.5 Finalize `README.md` (non-goals, quick start), `docs/architecture.md`, `docs/data-sources.md`, `docs/matching.md`, `docs/privacy.md`. Verify: every documented command runs; links resolve.
- [ ] 7.6 Add `wrangler.toml` for the API (D1 binding, daily cron), Pages config for the web app, and deploy instructions without secrets. Verify: `wrangler deploy --dry-run` succeeds for the API.
- [ ] 7.7 Run `openspec validate --strict`, tick this file, and archive the change. Verify: `openspec list --specs` shows the five capabilities after archiving.

## Workflow follow-up

- Deploy to Cloudflare only when account credentials are available; not required for the MVP to be complete.
- Optional M6 (client-side label OCR with Tesseract.js, receipt parsing) is a non-goal for v0 and would be a new OpenSpec change.
