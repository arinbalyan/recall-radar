import { canonicalId, dedupeKey } from '@recallradar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { D1Database } from '../src/client';
import { getRecall, recomputeCanonicalRecalls } from '../src/repositories/recalls';
import { upsertSourceRecord } from '../src/repositories/source-records';
import { countRows, createTestDb, ingestDraft, makeDraft, type TestDb } from './helpers';

describe('source records', () => {
  let ctx: TestDb;
  let d1: D1Database;

  beforeAll(async () => {
    ctx = await createTestDb();
    d1 = ctx.d1;
  });

  afterAll(async () => {
    await ctx.dispose();
  });

  it('is unchanged when the same record is ingested twice', async () => {
    const draft = makeDraft({ sourceId: 'unchanged-1' });
    const first = await ingestDraft(d1, draft, { id: 1, remedy: 'Refund' });
    expect(first.status).toBe('inserted');

    const rowsBefore = await countRows(d1, 'source_records');
    const second = await ingestDraft(d1, draft, { id: 1, remedy: 'Refund' });

    expect(second.status).toBe('unchanged');
    expect(second.affectedDedupeKeys).toEqual([]);
    expect(await countRows(d1, 'source_records')).toBe(rowsBefore);
  });

  it('updates a changed record and reports both dedupe keys', async () => {
    const original = makeDraft({ sourceId: 'changed-1', productName: 'Original Changed Widget' });
    const first = await ingestDraft(d1, original, { version: 1 });
    expect(first.status).toBe('inserted');

    const changed = makeDraft({
      sourceId: 'changed-1',
      productName: 'Changed Toaster Widget',
      remedy: 'Stop using it',
    });
    const updated = await upsertSourceRecord(d1, {
      source: changed.source,
      sourceId: changed.sourceId,
      raw: { version: 2 },
      normalized: changed,
      dedupeKey: dedupeKey(changed),
      fetchedAt: '2024-06-11T00:00:00.000Z',
    });

    expect(updated.status).toBe('updated');
    expect(updated.affectedDedupeKeys).toContain(dedupeKey(original));
    expect(updated.affectedDedupeKeys).toContain(dedupeKey(changed));

    const canonical = await recomputeCanonicalRecalls(d1, updated.affectedDedupeKeys);
    expect(canonical).toHaveLength(1);
    expect(canonical[0]?.remedy).toBe('Stop using it');
    expect(await getRecall(d1, canonicalId(dedupeKey(original)))).toBeNull();
  });

  it('merges two sources sharing a dedupe key into one canonical recall', async () => {
    const cpsc = makeDraft({
      source: 'cpsc',
      sourceId: 'merge-cpsc',
      brand: 'Acme',
      model: 'X1',
      productName: 'Acme Blender',
      recalledAt: '2024-06-03',
      identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }],
    });
    const healthCanada = makeDraft({
      source: 'health-canada',
      sourceId: 'merge-hc',
      brand: 'Acme',
      model: 'X1',
      productName: 'Blender Acme',
      recalledAt: '2024-06-05',
      identifiers: [{ kind: 'ndc', value: '12345-678-90', source: 'structured' }],
    });
    expect(dedupeKey(cpsc)).toBe(dedupeKey(healthCanada));

    await ingestDraft(d1, cpsc);
    await ingestDraft(d1, healthCanada);

    const key = dedupeKey(cpsc);
    const recall = await getRecall(d1, canonicalId(key));
    expect(recall).not.toBeNull();
    expect(recall?.sources).toHaveLength(2);
    expect(recall?.sources.map((source) => source.source).sort()).toEqual([
      'cpsc',
      'health-canada',
    ]);
    expect(recall?.identifiers).toHaveLength(2);
  });

  it('keeps row counts stable across a double ingest', async () => {
    const drafts = [
      makeDraft({ sourceId: 'double-1', productName: 'Double One', recalledAt: '2024-05-01' }),
      makeDraft({ sourceId: 'double-2', productName: 'Double Two', recalledAt: '2024-05-02' }),
    ];

    for (const draft of drafts) await ingestDraft(d1, draft);
    const sourceRows = await countRows(d1, 'source_records');
    const recallRows = await countRows(d1, 'recalls');

    for (const draft of drafts) await ingestDraft(d1, draft);

    expect(await countRows(d1, 'source_records')).toBe(sourceRows);
    expect(await countRows(d1, 'recalls')).toBe(recallRows);
  });
});
