# RecallRadar

**Know what you own, know what's been recalled.**

## Product summary

RecallRadar is a privacy-first, open-source web app. A user builds an inventory of what
they own (barcode/GTIN, NDC, VIN, brand/model, or manual entry), the browser stores it
locally in IndexedDB, and the app matches it against official product-recall notices
ingested daily from public government sources. Every match shows a confidence tier, the
reasons for the match, the hazard, severity and remedy as published, and a link to the
official notice. We never make a safety judgement ourselves.

Target experience:

```
Add a thing:  scan barcode → "Baby monitor, brand X, model YZ-400"
RecallRadar:  ⚠ Possible recall (high confidence) — Brand X YZ-400
              Hazard: battery can overheat. Remedy: refund.
              Official notice: https://...
              Why matched: exact model + brand, sold 2024-03..2024-07
```

## Stack

- TypeScript strict, Node >= 20 for local dev, pnpm workspaces.
- Deploy target: Cloudflare free tier — Workers + D1 + Cron Triggers + Pages.
- API: Hono. DB: D1 with Drizzle ORM. Schemas: Zod.
- Web: React + Vite + Tailwind; local state via IndexedDB (Dexie); barcode via the
  browser `BarcodeDetector` API with a JS fallback; PWA via the Vite PWA plugin.
- Matching: pure TypeScript in `packages/core` (deterministic, unit-tested, no I/O).
- Tests: Vitest for packages, Playwright for the web app; recorded fixtures keep CI
  offline.
- Lint/format: ESLint + Prettier; dependency boundaries via eslint-plugin-boundaries.
- No native deps, no paid services, no telemetry. MIT.

## MVP scope

- Inventory stored locally in the browser (IndexedDB): add by barcode scan, VIN, or
  manual brand/model/category. Photo/OCR is a later milestone.
- Ingest five official sources on a daily cron into D1: CPSC, openFDA (food/drug/device),
  NHTSA, Health Canada, UK OPSS.
- Normalize into one recall schema, deduplicated across sources.
- Serve a compact recall index + search API from a Cloudflare Worker.
- Match client-side in the shared core package; show exact and possible matches with a
  confidence tier and the reason for each match.
- Link every match to the official notice and show hazard, severity, remedy.
- PWA: installable, works offline with the last downloaded index.
- No accounts, no server-side user data, no telemetry.

## Non-goals for v0

- No accounts, no server-side inventory, no email/push notifications yet.
- No EU/Australia/FSIS ingestion (documented adapters only).
- No receipt OCR, no photo inventory, no mobile app.
- No legal or medical advice; we link to official notices and never claim an item is safe.
- No paid data providers (GS1, commercial UPC databases).

## Conventions and constraints

- Conventional Commits with package scope; small commits; draft PR early.
- Public package APIs via `index.ts`; no deep imports across packages.
- `core` has no I/O (no network, DB, DOM, filesystem).
- One source adapter per file behind `SourceAdapter`; adapter failures are isolated.
- Raw source payloads are retained next to normalized records for auditability.
- Every feature has a doc line and a test; every bug fix has a regression fixture.
- CI is offline and requires no API keys.
- Privacy: inventory never leaves the device; no telemetry; optional third-party
  lookups are explicit and user-initiated.
- Matching is conservative: never auto-alert below Tier 1; every match explains itself.
- Definition of done and exact commands: see `AGENTS.md`.
