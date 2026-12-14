# RecallRadar

[![CI](https://github.com/arinbalyan/recall-radar/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arinbalyan/recall-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Know what you own, know what's been recalled.**

RecallRadar is a privacy-first, open-source web app that keeps an inventory of what you
own (GTIN/UPC, NDC, VIN, brand/model, or manual entry), ingests official product-recall
notices from public government sources, and tells you which of your things may be
recalled. Every match shows a confidence tier, the reasons for the match, the hazard,
severity and remedy as published, and a link to the official notice. We never make a
safety judgement ourselves.

Your inventory never leaves your device. Matching runs in the browser.

## Status

Honest snapshot of the repository today:

- **Done:** the shared domain kernel (`packages/core`): types, identifier normalization,
  tiered matching with `reasons[]`, ranking and dedupe; the D1 schema and repositories;
  five source adapters (CPSC, openFDA, NHTSA, Health Canada, UK OPSS) with fixtures and
  tests; the ingest pipeline with a daily cron; and the read-only public API with
  pagination, the versioned offline index and per-source health.
- **In progress:** the web app. What exists is the React shell; local inventory
  management, barcode/VIN add flows, the match list and PWA offline support are being
  built against the specs in `openspec/`.
- **Planned:** end-to-end browser tests, demo inventory examples and deployment
  configuration.

The commands below are the real interface of the repository, not aspirational.

## Features

- **Local inventory** in IndexedDB: items with identifiers, labels, notes and purchase
  dates, plus export, import and delete. No account and no server copy.
- **Add by barcode, VIN or manual entry**, with identifier normalization and validation.
- **Five official recall sources** ingested daily: CPSC, openFDA (food/drug/device),
  NHTSA, Health Canada and UK OPSS.
- **Tiered matching with reasons**: Tier 0 exact identifier, Tier 1 exact brand + model,
  Tier 2 possible ("confirm"), Tier 3 weak search-only. Nothing below Tier 1 ever
  auto-alerts.
- **Offline PWA**: installable, matches against the last downloaded recall index.

## Quick start

Requires Node >= 22.12 and pnpm (see `package.json` for the pinned version).

```bash
pnpm install
pnpm dev          # web + api
pnpm test         # unit and integration tests
pnpm lint
pnpm typecheck
pnpm build
```

Other useful commands (`ingest`, database migrations, deploys) are listed in
[AGENTS.md](AGENTS.md).

## Non-goals for v0

- No accounts, no server-side inventory, no email/push notifications yet.
- No EU/Australia/FSIS ingestion (documented adapters only).
- No receipt OCR, no photo inventory, no mobile app.
- No legal or medical advice; we link to official notices and never claim an item is safe.
- No paid data providers (GS1, commercial UPC databases).

## Privacy

No accounts, no cookies, no telemetry, no analytics, no ad SDKs and no server-side
inventory. Inventory lives only in your browser; the API serves public recall data and
accepts none of yours. The only automatic traffic is downloading the public recall index,
and optional VIN/barcode lookups are explicit, one item at a time, and name the recipient
first.

Read the full model, including the data inventory, threat model and limits, in
[docs/privacy.md](docs/privacy.md). Architecture and trust boundaries are in
[docs/architecture.md](docs/architecture.md); official sources and adapters are in
[docs/data-sources.md](docs/data-sources.md).

## Docs

- [AGENTS.md](AGENTS.md) - contributor and agent rules, commands, matching policy.
- [docs/architecture.md](docs/architecture.md) - packages, data flow, API routes.
- [docs/data-sources.md](docs/data-sources.md) - official feeds and adapters.
- [docs/matching.md](docs/matching.md) - matching tiers and rules.
- [docs/privacy.md](docs/privacy.md) - privacy model.
- [docs/prior-art.md](docs/prior-art.md) - the landscape and what we do differently.
- `openspec/` - capability specs and the current change plan.

## Development workflow

All work happens on `dev`: feature branches branch off `dev` and target it with a pull
request. `main` is the stable branch and receives `dev` only after the tests pass and the
change has been reviewed. Every commit must pass lint, typecheck and tests.

## License

MIT. Recall data belongs to the official agencies; we link to their notices.
