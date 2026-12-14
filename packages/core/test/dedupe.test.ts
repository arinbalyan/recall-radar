import { describe, expect, it } from 'vitest';
import { canonicalId, dedupeKey, dedupeRecalls, isoWeekKey } from '../src';
import type { RecallDraft } from '../src';

function draft(overrides: Partial<RecallDraft> = {}): RecallDraft {
  return {
    source: 'cpsc',
    sourceId: 'cpsc-1',
    title: 'Widget recall',
    brand: 'Acme',
    productName: 'Widget',
    model: 'YZ-400',
    category: 'consumer-product',
    severity: 'medium',
    recalledAt: '2024-06-05',
    identifiers: [],
    lotCodes: [],
    ...overrides,
  };
}

describe('isoWeekKey', () => {
  it('returns ISO year-weeks, including year boundaries', () => {
    expect(isoWeekKey('2024-01-01')).toBe('2024-W01');
    expect(isoWeekKey('2024-06-03')).toBe('2024-W23');
    expect(isoWeekKey('2024-06-09')).toBe('2024-W23');
    expect(isoWeekKey('2024-06-10')).toBe('2024-W24');
    expect(isoWeekKey('2021-01-01')).toBe('2020-W53');
  });

  it('returns unknown for impossible dates instead of throwing', () => {
    expect(isoWeekKey('2024-02-31')).toBe('unknown');
    expect(isoWeekKey('not-a-date')).toBe('unknown');
  });
});

describe('dedupeKey', () => {
  it('normalizes brand, model, product tokens and the ISO week', () => {
    const first = draft({
      brand: 'Acme, Inc.',
      model: 'yz 400',
      productName: 'Widget Pro',
      recalledAt: '2024-06-03',
    });
    const second = draft({
      brand: 'Acme',
      model: 'YZ-400',
      productName: 'Pro widget',
      recalledAt: '2024-06-07',
    });
    const nextWeek = draft({ recalledAt: '2024-06-10' });

    expect(dedupeKey(first)).toBe(dedupeKey(second));
    expect(dedupeKey(first)).not.toBe(dedupeKey(nextWeek));
  });

  it('is stable for drafts without brand or model', () => {
    const value = draft({ brand: undefined, model: undefined });
    expect(dedupeKey(value)).toBe(dedupeKey({ ...value }));
  });
});

describe('canonicalId', () => {
  it('is a deterministic r_ + 16 hex character id', () => {
    const key = dedupeKey(draft());
    const id = canonicalId(key);
    expect(id).toMatch(/^r_[0-9a-f]{16}$/);
    expect(canonicalId(key)).toBe(id);
    expect(canonicalId(`${key}-other`)).not.toBe(id);
  });
});

describe('dedupeRecalls', () => {
  it('merges two sources of the same product/week', () => {
    const first = draft({
      source: 'cpsc',
      sourceId: 'cpsc-1',
      sourceUrl: 'https://cpsc.example/1',
      severity: 'medium',
      recalledAt: '2024-06-05',
      publishedAt: '2024-06-06',
      identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }],
      lotCodes: ['B', 'A'],
      hazard: 'Short hazard',
    });
    const second = draft({
      source: 'health-canada',
      sourceId: 'hc-9',
      sourceUrl: 'https://hc.example/9',
      severity: 'critical',
      recalledAt: '2024-06-03',
      publishedAt: '2024-06-04',
      identifiers: [{ kind: 'ndc', value: '12345678901', source: 'structured' }],
      lotCodes: ['C', 'A'],
      hazard: 'A much longer hazard description',
    });

    const merged = dedupeRecalls([first, second]);
    expect(merged).toHaveLength(1);
    const recall = merged[0]!;

    expect(recall.id).toBe(canonicalId(recall.dedupeKey));
    expect(recall.severity).toBe('critical');
    expect(recall.recalledAt).toBe('2024-06-03');
    expect(recall.publishedAt).toBe('2024-06-04');
    expect(recall.updatedAt).toBe('2024-06-06T00:00:00.000Z');
    expect(recall.identifiers.map((identifier) => identifier.kind).sort()).toEqual([
      'gtin',
      'ndc',
    ]);
    expect(recall.sources.map((source) => source.source)).toEqual(['cpsc', 'health-canada']);
    expect(recall.sources.map((source) => source.sourceUrl)).toEqual([
      'https://cpsc.example/1',
      'https://hc.example/9',
    ]);
    expect(recall.lotCodes).toEqual(['A', 'B', 'C']);
    expect(recall.hazard).toBe('A much longer hazard description');
  });

  it('keeps distinct products as separate recalls', () => {
    const merged = dedupeRecalls([
      draft({ productName: 'Widget' }),
      draft({ productName: 'Gadget' }),
      draft({ recalledAt: '2024-07-01' }),
    ]);
    expect(merged).toHaveLength(3);
  });

  it('prefers a structured identifier over an extracted duplicate', () => {
    const merged = dedupeRecalls([
      draft({ identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'extracted' }] }),
      draft({ identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }] }),
    ]);
    expect(merged[0]?.identifiers).toEqual([
      { kind: 'gtin', value: '00012345678905', source: 'structured' },
    ]);
  });

  it('caps the merged lot codes at 50', () => {
    const first = Array.from({ length: 40 }, (_, index) => `L${index}`);
    const second = Array.from({ length: 40 }, (_, index) => `M${index}`);
    const merged = dedupeRecalls([draft({ lotCodes: first }), draft({ lotCodes: second })]);
    expect(merged[0]?.lotCodes).toHaveLength(50);
  });

  it('is independent of input order', () => {
    const first = draft({ source: 'cpsc', severity: 'medium' });
    const second = draft({ source: 'nhtsa', severity: 'high' });
    expect(dedupeRecalls([first, second])).toEqual(dedupeRecalls([second, first]));
  });
});
