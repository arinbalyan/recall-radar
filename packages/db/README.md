# @recallradar/db

Drizzle ORM schema, migrations and repositories for Cloudflare D1.

## Schema

| Table            | Purpose                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `source_records` | Immutable-ish source layer: raw payload, normalized draft, content hash, dedupe key. PK `(source, source_id)`, index on `dedupe_key`. |
| `recalls`        | Canonical projection read by the API: merged display fields, identifier/lot/source unions. Unique `dedupe_key`, indexes on `recalled_at`, `severity`, `category`. |
| `ingest_runs`    | Per-source run status (`running`/`ok`/`error`), timing, counters and error message.            |

The projection is a pure function of the source layer: ingest upserts source records, then
`recomputeCanonicalRecalls` rebuilds only the dedupe keys affected by the batch.

## Repositories

- `source-records.ts` - `upsertSourceRecord` (SHA-256 content hash of the canonical raw
  payload; unchanged content performs no write and changed content reports old and new
  dedupe keys).
- `recalls.ts` - `recomputeCanonicalRecalls`, `listRecalls` (cursor pagination ordered by
  `recalled_at DESC, id DESC` with a base64url cursor, filters for source/category/
  severity/text) and `getRecall`.
- `ingest-runs.ts` - `startIngestRun`, `finishIngestRun`, `getSourceHealth`.

## Migrations

```sh
pnpm db:generate        # drizzle-kit generate -> migrations/*.sql
pnpm db:migrate:local   # apply to the local D1 (offline)
pnpm db:migrate:remote  # apply to the deployed D1
```

`wrangler.toml` declares the `DB` binding with `database_name = "recallradar"` and
`migrations_dir = "migrations"`. Its `database_id` is a placeholder and must be replaced
with the real id from `wrangler d1 create recallradar` before deploying. Local migrations
work offline and store state under `.wrangler/` (git-ignored).

The local/remote scripts invoke the workspace's `wrangler` install (declared by
`apps/api`) with `--config packages/db/wrangler.toml`, so no second copy is needed.

## Tests

Integration tests run against a real D1 in Miniflare: each test file boots a fresh
Miniflare instance, applies every committed migration, and exercises the repositories
through the `D1Database` binding.
