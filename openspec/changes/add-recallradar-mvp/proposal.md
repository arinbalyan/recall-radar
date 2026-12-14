# Proposal: RecallRadar MVP

## Why

Product recalls are published across fragmented government feeds (CPSC, FDA, NHTSA,
Health Canada, UK OPSS), and nobody checks them against their own possessions. People
keep using dangerous car seats, appliances, food and medications for months. Existing
recall portals are browse-and-search websites; home-inventory apps are built for
insurance paperwork, not safety. RecallRadar closes that gap: it keeps a local
inventory of what you own and matches official recall notices to it, conservatively and
with citations.

## What Changes

- New pnpm monorepo with `apps/web`, `apps/api` and `packages/{core,ingest,db,ui,config}`.
- Five ingest adapters (CPSC, openFDA, NHTSA, Health Canada, UK OPSS) normalized into one
  recall schema, deduplicated across sources, and upserted idempotently into D1.
- Daily Cloudflare Cron ingest plus a read-only public Hono API with pagination, a
  compact offline index, and per-source health.
- Browser-local inventory (IndexedDB) with barcode scan, VIN entry, and manual entry.
  No inventory data is ever sent to the server.
- Client-side tiered matching (Tier 0 exact identifiers, Tier 1 exact brand+model,
  Tier 2 possible, Tier 3 weak search-only) with `reasons[]` and an invariant that
  nothing below Tier 1 auto-alerts.
- Installable PWA with offline support, severity, hazard, remedy, and official-notice
  links.
- Documentation (`docs/`), fixtures for every source, demo inventory and expected
  matches, CI with dependency-boundary enforcement.

## Capabilities

### New Capabilities

- `recall-ingest`: source adapters, normalization, idempotent upsert, per-source health,
  cron scheduling, raw-payload retention.
- `recall-api`: public read-only recall API, pagination, compact offline index,
  health endpoint, no user data.
- `inventory`: browser-local inventory items and identifiers, add via barcode/VIN/manual,
  never transmitted to the server.
- `matching`: deterministic tiered matching, confidence rules, reasons, dedupe-aware
  ranking, no auto-alert below Tier 1.
- `web-app`: installable PWA, inventory UI, match list, offline index, privacy-preserving
  network behavior.

### Modified Capabilities

- None (greenfield).

## Impact

- New repository content only; no existing systems are modified.
- Runtime dependencies: Hono, Drizzle ORM, Zod, React, Vite, Tailwind, Dexie,
  vite-plugin-pwa, barcode detection libraries, Vitest, Playwright.
- External services: public recall endpoints listed in `docs/data-sources.md`; optional
  openFDA key raises rate limits but is never required.
- Deploy: Cloudflare Workers, D1, Cron Triggers, Pages (free tier).
