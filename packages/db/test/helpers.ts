import { dedupeKey, recallDraftSchema, type RecallDraft } from '@recallradar/core';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import type { D1Database } from '../src/client';
import { recomputeCanonicalRecalls } from '../src/repositories/recalls';
import {
  upsertSourceRecord,
  type SourceRecordWriteResult,
} from '../src/repositories/source-records';

const migrations = import.meta.glob('../migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const migrationStatements = Object.entries(migrations)
  .sort(([left], [right]) => left.localeCompare(right))
  .flatMap(([, sql]) => sql.split('--> statement-breakpoint'))
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0);

export interface TestDb {
  mf: Miniflare;
  d1: D1Database;
  dispose(): Promise<void>;
}

/** Fresh Miniflare D1 with every committed migration applied. */
export async function createTestDb(): Promise<TestDb> {
  // Miniflare 5 takes a `workers` array; the converter keeps the familiar
  // single-worker option shape used across the repo.
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } };',
      compatibilityDate: '2026-12-01',
      d1Databases: { DB: 'test' },
    }),
  );
  const d1 = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const statement of migrationStatements) await d1.prepare(statement).run();
  return { mf, d1, dispose: () => mf.dispose() };
}

/** A valid normalized draft with sensible defaults. */
export function makeDraft(overrides: Partial<RecallDraft> = {}): RecallDraft {
  return recallDraftSchema.parse({
    source: 'cpsc',
    sourceId: 'cpsc-1',
    title: 'Acme blender recall',
    productName: 'Acme Blender',
    category: 'consumer-product',
    severity: 'medium',
    recalledAt: '2024-06-03',
    ...overrides,
  });
}

/** Persist one draft and rebuild the canonical projection it affects. */
export async function ingestDraft(
  d1: D1Database,
  draft: RecallDraft,
  raw: unknown = draft,
): Promise<SourceRecordWriteResult> {
  const result = await upsertSourceRecord(d1, {
    source: draft.source,
    sourceId: draft.sourceId,
    raw,
    normalized: draft,
    dedupeKey: dedupeKey(draft),
    fetchedAt: '2024-06-10T00:00:00.000Z',
  });
  if (result.affectedDedupeKeys.length > 0) {
    await recomputeCanonicalRecalls(d1, result.affectedDedupeKeys);
  }
  return result;
}

export async function countRows(
  d1: D1Database,
  table: 'source_records' | 'recalls' | 'ingest_runs',
): Promise<number> {
  const row = await d1.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}
