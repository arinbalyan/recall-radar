# AGENTS.md

RecallRadar is a privacy-first, open-source web app that keeps an inventory of what you
own (GTIN/UPC, NDC, VIN, brand/model, or manual entry), ingests official product-recall
notices, and tells you which of your things may be recalled. Every match cites the
official notice. We never make a safety judgement ourselves.

- License: MIT. No accounts, no telemetry, no paid services, no GPU.
- Planning system: OpenSpec (`openspec/`). Read `openspec/project.md` before planning.
- The npm scope is `@recallradar`.

## Repo layout

```
apps/web/          React + Vite PWA (Cloudflare Pages). Inventory lives in IndexedDB.
apps/api/          Hono worker: public recall API + daily cron ingest (Cloudflare Workers).
packages/core/     Domain types, normalization, matching, confidence, dedupe. No I/O.
packages/ingest/   One adapter per source: cpsc, openfda, nhtsa, health-canada, uk-opss.
packages/db/       Drizzle schema, migrations, repositories (D1).
packages/ui/       Shared React components.
packages/config/   Shared ESLint/TS/Vitest presets.
fixtures/          Captured sample payloads per source (no secrets, no personal data).
examples/          Demo inventory JSON + expected matches.
docs/              architecture, data-sources, matching, privacy, prior-art.
openspec/          Planning artifacts and capability specs.
```

Reserved for later (do not create): `packages/ingest-eu`, `packages/ingest-au`,
`packages/ingest-fsis`, `packages/identity`, `packages/notify`, `apps/mobile`.

## Exact commands

Requires Node >= 20 and pnpm (see `package.json` for the pinned version).

| Task                       | Command                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| Install                    | `pnpm install`                                                              |
| Dev (web + api)            | `pnpm dev`                                                                  |
| Dev web only               | `pnpm --filter @recallradar/web dev`                                        |
| Dev api only               | `pnpm --filter @recallradar/api dev`                                        |
| Build all                  | `pnpm build`                                                                |
| Test all                   | `pnpm test`                                                                 |
| E2E (Playwright)           | `pnpm test:e2e`                                                             |
| Lint                       | `pnpm lint`                                                                 |
| Typecheck                  | `pnpm typecheck`                                                            |
| DB generate migration      | `pnpm db:generate`                                                          |
| DB migrate (local D1)      | `pnpm db:migrate:local`                                                     |
| DB migrate (remote D1)     | `pnpm db:migrate:remote`                                                    |
| Ingest locally             | `pnpm ingest`                                                               |
| Ingest one source          | `pnpm ingest -- --source cpsc`                                              |
| Live smoke tests (network) | `pnpm test:smoke`                                                           |
| Deploy API                 | `pnpm deploy:api`                                                           |
| Deploy web                 | `pnpm deploy:web`                                                           |
| Validate OpenSpec change   | `pnpm openspec:validate` (`openspec validate add-recallradar-mvp --strict`) |

CI is offline: it runs lint, typecheck, unit tests and build against recorded fixtures.
Live smoke tests are opt-in and never required.

## Matching-confidence rules (authoritative)

Tiers, from strongest to weakest:

- **Tier 0 — exact**: VIN, NDC or GTIN/UPC matches after normalization. Auto-alert.
- **Tier 1 — strong**: normalized exact brand + model, and category agrees (equal, or
  unknown on one side). Auto-alert.
- **Tier 2 — possible**: brand matches, at least one model token overlaps, category
  agrees, and the date window is compatible. Shown as "possible match, confirm" and
  **never** auto-alerts.
- **Tier 3 — weak**: description similarity only. Shown only after an explicit user
  search.

Rules:

- `shouldAlert(match)` is true only for Tier 0 and Tier 1. Never alert below Tier 1.
- Every match carries `reasons[]` (e.g. "exact model", "brand matches", "recall date
  after purchase") so the UI can explain itself.
- If categories are both known and differ, demote at least one tier.
- Lot codes live in free text: show the official notice and ask the user to check the
  lot. Do not pretend to parse it reliably.
- Rank by tier, then severity. Alert fatigue is a safety failure too.
- Every false-positive path gets a test. Adding a new tier or rule requires updating
  `docs/matching.md` and `examples/expected-matches.json`.

## Source-adapter contract

Adapters live in `packages/ingest/src/<source>.ts`, are registered in
`packages/ingest/src/index.ts`, and implement `SourceAdapter` from
`packages/ingest/src/types.ts`:

```ts
interface SourceAdapter<Raw = unknown> {
  readonly id: SourceId;
  readonly displayName: string;
  readonly officialPortal: string;
  fetch(ctx: FetchContext): Promise<Raw[]>; // HTTP only; injected fetch
  normalize(raw: Raw): RecallDraft | null; // pure; null for unusable records
}
```

- `fetch` must send a descriptive User-Agent (`RecallRadar/<version> (+repo url)`), one
  daily pull per source, with backoff and timeouts.
- `normalize` is pure and must never throw on a single malformed record; the pipeline
  counts and reports skipped records.
- A source failure may never break other sources: each run is isolated and recorded in
  `ingest_runs`/`source_health`.
- Never discard the raw payload: it is stored alongside the normalized record for audit.
- Adapters import from `core`/`db` only; no adapter reaches into an app.
- Every adapter ships with a captured fixture in `fixtures/<source>/` and a test that
  parses it.

## Privacy rules

- Inventory data (identifiers, labels, notes, purchase dates) lives only in the
  browser's IndexedDB. No RecallRadar endpoint accepts inventory data.
- The API is read-only public recall data; no accounts, cookies, or server-side user data.
- No telemetry, analytics, trackers, or ad SDKs anywhere. Do not log inventory payloads.
- Optional third-party lookups are explicit and user-initiated, one item at a time, and
  say who receives the data: NHTSA VIN decode, Open Food Facts / UPCitemdb barcode
  lookup. They are never automatic and never part of ingest.
- Adding an inventory item must issue zero network requests. Verify with the browser
  network inspector; this is an acceptance test.
- Fixtures and examples contain no personal data and no secrets.

## Dependency boundaries (enforced by eslint-plugin-boundaries in CI)

- `core` imports no app, no DB, no network, no DOM.
- `ingest` → `core`, `db` only; one adapter per file behind the common interface.
- `db` → `core` only.
- `apps/api` → `ingest`, `db`, `core`.
- `apps/web` → `core`, `ui`; it must never import `db` or server code.
- `ui` → `core` types only.
- Public APIs go through each package's `index.ts`; no deep imports across packages.

## Commit and PR conventions

- Conventional Commits with a package scope: `feat(core): add GTIN normalization`,
  `fix(ingest): tolerate missing CPSC URL`, `docs: ...`, `test: ...`, `chore: ...`.
- Small commits; one logical change each. Every commit passes lint, typecheck and tests.
- Open a draft PR early and keep it updated. PR description: what, why, test plan,
  screenshots for UI, and links to the OpenSpec change.
- Never commit secrets, `.dev.vars`, tokens, or personal data.
- Report milestones: what works, exact commands, what fails, next step.

## Docs

All docs live in `docs/` (plus this file and `README.md`). Update the relevant doc in the
same change as the code: `architecture.md`, `data-sources.md`, `matching.md`,
`privacy.md`, `prior-art.md`. OpenSpec capability specs live under `openspec/specs/`
after archiving.

## Definition of done

A task is done when:

1. Code, tests, and a doc line exist; regression fixtures for bug fixes.
2. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass locally.
3. Boundary lint passes and `core` still has zero I/O imports.
4. No new paid service, secret, telemetry, or non-offline CI dependency.
5. The OpenSpec task is ticked and `openspec validate` passes.
6. Privacy and matching acceptance criteria from the change spec still hold.
