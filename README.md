# RecallRadar

[![CI](https://github.com/arinbalyan/recall-radar/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arinbalyan/recall-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Know what you own, know what's been recalled.**

RecallRadar is a privacy-first, open-source web app that keeps a local inventory of
what you own (barcode, VIN, model number, or manual entry), ingests official product
recall feeds, and tells you which of your things may be recalled — with severity, the
official notice, and the remedy.

Your inventory never leaves your device. Matching runs in the browser.

> Status: MVP in development. Commands below are the real interface once each milestone
> lands; see `AGENTS.md` for the authoritative list.

## Quick start

```bash
pnpm install
pnpm dev          # web + api
pnpm test         # unit and integration tests
pnpm lint
pnpm typecheck
```

## Non-goals for v0

- No accounts, no server-side inventory, no email/push notifications yet.
- No EU/Australia/FSIS ingestion (documented adapters only).
- No receipt OCR, no photo inventory, no mobile app.
- No legal or medical advice; we link to official notices and never claim an item is safe.
- No paid data providers (GS1, commercial UPC databases).

## Docs

- `AGENTS.md` — contributor and agent rules, commands, matching policy.
- `docs/prior-art.md` — the landscape and what we do differently.
- `docs/architecture.md`, `docs/data-sources.md`, `docs/matching.md`, `docs/privacy.md`.
- `openspec/` — capability specs and the current change plan.

## Development workflow

`main` is the stable branch; `dev` is the integration branch. All work lands on `dev`
through reviewed commits, CI must be green, and `dev` is merged into `main` only when the
change has been properly tested. Feature branches branch off `dev` and target it with a
pull request.

## License

MIT. Recall data belongs to the official agencies; we link to their notices.
