import { index, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * D1 schema for RecallRadar (design D2: immutable source records plus a
 * derived canonical projection).
 *
 * `source_records` keeps every normalized notice together with its raw payload
 * for audit. `recalls` is the canonical, deduplicated projection the API reads.
 * `ingest_runs` records per-source run status so health never needs secrets.
 */

export const sourceRecords = sqliteTable(
  'source_records',
  {
    source: text('source').notNull(),
    sourceId: text('source_id').notNull(),
    rawJson: text('raw_json').notNull(),
    normalizedJson: text('normalized_json').notNull(),
    contentHash: text('content_hash').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    fetchedAt: text('fetched_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.source, table.sourceId] }),
    index('source_records_dedupe_key_idx').on(table.dedupeKey),
  ],
);

export const recalls = sqliteTable(
  'recalls',
  {
    id: text('id').primaryKey(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    title: text('title').notNull(),
    brand: text('brand'),
    productName: text('product_name').notNull(),
    model: text('model'),
    category: text('category').notNull(),
    severity: text('severity').notNull(),
    hazard: text('hazard'),
    remedy: text('remedy'),
    recalledAt: text('recalled_at').notNull(),
    publishedAt: text('published_at'),
    identifiersJson: text('identifiers_json').notNull(),
    lotCodesJson: text('lot_codes_json').notNull(),
    sourcesJson: text('sources_json').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('recalls_recalled_at_idx').on(table.recalledAt),
    index('recalls_severity_idx').on(table.severity),
    index('recalls_category_idx').on(table.category),
  ],
);

export const ingestRuns = sqliteTable(
  'ingest_runs',
  {
    id: text('id').primaryKey(),
    source: text('source').notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    status: text('status').notNull(),
    countsJson: text('counts_json'),
    error: text('error'),
  },
  (table) => [index('ingest_runs_source_started_at_idx').on(table.source, table.startedAt)],
);

export type SourceRecordRow = typeof sourceRecords.$inferSelect;
export type RecallRow = typeof recalls.$inferSelect;
export type IngestRunRow = typeof ingestRuns.$inferSelect;
