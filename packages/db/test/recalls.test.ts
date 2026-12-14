import { canonicalId, dedupeKey } from '@recallradar/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '../src/client';
import { getRecall, listRecalls } from '../src/repositories/recalls';
import { createTestDb, ingestDraft, makeDraft, type TestDb } from './helpers';

describe('canonical recalls', () => {
  let ctx: TestDb;
  let d1: D1Database;

  beforeEach(async () => {
    ctx = await createTestDb();
    d1 = ctx.d1;
  });

  afterEach(async () => {
    await ctx.dispose();
  });

  async function seedPages(count: number) {
    for (let index = 0; index < count; index += 1) {
      await ingestDraft(
        d1,
        makeDraft({
          sourceId: `page-${index}`,
          productName: `Pagination product item${index}`,
          recalledAt: `2024-06-0${index + 1}`,
        }),
      );
    }
  }

  it('walks two pages with a cursor and reconstructs every id once', async () => {
    await seedPages(5);

    const first = await listRecalls(d1, { limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = await listRecalls(d1, { limit: 2, cursor: first.nextCursor ?? '' });
    expect(second.data).toHaveLength(2);
    expect(second.nextCursor).not.toBeNull();

    const third = await listRecalls(d1, { limit: 2, cursor: second.nextCursor ?? '' });
    expect(third.data).toHaveLength(1);
    expect(third.nextCursor).toBeNull();

    const ids = [...first.data, ...second.data, ...third.data].map((recall) => recall.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);

    const dates = [...first.data, ...second.data, ...third.data].map(
      (recall) => recall.recalledAt,
    );
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('filters by source, category, severity and text', async () => {
    await ingestDraft(
      d1,
      makeDraft({
        source: 'cpsc',
        sourceId: 'filter-cpsc',
        category: 'food',
        severity: 'critical',
        productName: 'Filter Blender',
        brand: 'FilterBrand',
        recalledAt: '2024-07-01',
      }),
    );
    await ingestDraft(
      d1,
      makeDraft({
        source: 'nhtsa',
        sourceId: 'filter-nhtsa',
        category: 'vehicle',
        severity: 'low',
        productName: 'Filter Sedan',
        recalledAt: '2024-07-02',
      }),
    );
    await ingestDraft(
      d1,
      makeDraft({
        source: 'health-canada',
        sourceId: 'filter-hc',
        category: 'drug',
        severity: 'medium',
        productName: 'Filter Pain Relief',
        recalledAt: '2024-07-03',
      }),
    );

    const bySource = await listRecalls(d1, { source: 'cpsc' });
    expect(bySource.data).toHaveLength(1);
    expect(bySource.data.every((recall) => recall.sources.some((s) => s.source === 'cpsc'))).toBe(
      true,
    );

    const byCategory = await listRecalls(d1, { category: 'vehicle' });
    expect(byCategory.data.map((recall) => recall.category)).toEqual(['vehicle']);

    const bySeverity = await listRecalls(d1, { severity: 'critical' });
    expect(bySeverity.data.map((recall) => recall.severity)).toEqual(['critical']);

    const byText = await listRecalls(d1, { q: 'sedan' });
    expect(byText.data).toHaveLength(1);
    expect(byText.data[0]?.productName).toBe('Filter Sedan');
  });

  it('returns one recall by id and null when unknown', async () => {
    const draft = makeDraft({ sourceId: 'lookup-1', productName: 'Lookup Widget' });
    await ingestDraft(d1, draft);

    const known = await getRecall(d1, canonicalId(dedupeKey(draft)));
    expect(known?.productName).toBe('Lookup Widget');

    expect(await getRecall(d1, 'r_0000000000000000')).toBeNull();
  });
});
