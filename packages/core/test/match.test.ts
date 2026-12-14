import { describe, expect, it } from 'vitest';
import {
  buildMatchIndex,
  matchInventory,
  matchItem,
  normalizeBrand,
  normalizeGtin,
  normalizeModel,
  normalizeNdc,
  normalizeVin,
  shouldAlert,
  tokenize,
} from '../src';
import type {
  InventoryItem,
  Match,
  ProductCategory,
  Recall,
  Severity,
} from '../src';

function recall(overrides: Partial<Recall> & Pick<Recall, 'id'>): Recall {
  return {
    dedupeKey: overrides.dedupeKey ?? overrides.id,
    title: 'Recall title',
    productName: 'Product',
    category: 'other',
    severity: 'medium',
    recalledAt: '2024-06-01',
    identifiers: [],
    lotCodes: [],
    sources: [{ source: 'cpsc', sourceId: overrides.id }],
    updatedAt: '2024-06-02T00:00:00.000Z',
    ...overrides,
  };
}

function item(overrides: Partial<InventoryItem> & Pick<InventoryItem, 'id'>): InventoryItem {
  return {
    label: 'Item',
    identifiers: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function expectMatchInvariants(match: Match): void {
  const label = `${match.itemId}->${match.recallId} tier ${match.tier}`;
  expect(match.reasons.length, label).toBeGreaterThan(0);
  for (const reason of match.reasons) {
    expect(typeof reason, label).toBe('string');
    expect(reason.length, label).toBeGreaterThan(0);
  }
  expect(match.confidence, label).toBeGreaterThanOrEqual(0);
  expect(match.confidence, label).toBeLessThanOrEqual(1);
  expect(match.autoAlert, label).toBe(shouldAlert(match));
  if (match.tier >= 2) {
    expect(match.autoAlert, label).toBe(false);
    expect(shouldAlert(match), label).toBe(false);
  }
}

describe('tier 0 - exact identifier', () => {
  it('matches an exact VIN and auto-alerts', () => {
    const target = recall({
      id: 'r-vin',
      category: 'vehicle',
      identifiers: [{ kind: 'vin', value: '1HGCM82633A004352', source: 'structured' }],
    });
    const owned = item({
      id: 'i-vin',
      category: 'vehicle',
      identifiers: [{ kind: 'vin', value: '1hgcm82633a004352', source: 'structured' }],
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.tier).toBe(0);
    expect(matches[0]?.autoAlert).toBe(true);
    expect(matches[0]?.reasons).toContain('exact VIN match');
    expectMatchInvariants(matches[0]!);
  });

  it('does not demote an exact VIN match because of the purchase date', () => {
    const target = recall({
      id: 'r-vin-date',
      category: 'vehicle',
      recalledAt: '2024-06-01',
      identifiers: [{ kind: 'vin', value: '1HGCM82633A004352', source: 'structured' }],
    });
    const owned = item({
      id: 'i-vin-date',
      category: 'vehicle',
      purchaseDate: '2024-07-01',
      identifiers: [{ kind: 'vin', value: '1HGCM82633A004352', source: 'structured' }],
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(0);
    expect(matches[0]?.autoAlert).toBe(true);
  });

  it('matches a UPC against its GTIN-14 form and auto-alerts', () => {
    const target = recall({
      id: 'r-gtin',
      category: 'consumer-product',
      identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }],
    });
    const owned = item({
      id: 'i-gtin',
      category: 'consumer-product',
      identifiers: [{ kind: 'gtin', value: '012345678905', source: 'structured' }],
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(0);
    expect(matches[0]?.autoAlert).toBe(true);
    expect(matches[0]?.reasons).toContain('exact GTIN match');
  });

  it('matches an NDC across 10-digit and 11-digit forms and auto-alerts', () => {
    const target = recall({
      id: 'r-ndc',
      category: 'drug',
      identifiers: [{ kind: 'ndc', value: '12345678900', source: 'structured' }],
    });
    const owned = item({
      id: 'i-ndc',
      category: 'drug',
      identifiers: [{ kind: 'ndc', value: '12345-6789-0', source: 'structured' }],
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(0);
    expect(matches[0]?.autoAlert).toBe(true);
    expect(matches[0]?.reasons).toContain('exact NDC match');
  });
});

describe('tier 1 - exact brand and model', () => {
  it('matches exact brand+model with an agreeing category and auto-alerts', () => {
    const target = recall({
      id: 'r-bm',
      brand: 'Acme, Inc.',
      model: 'yz 400',
      category: 'child-product',
    });
    const owned = item({
      id: 'i-bm',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'child-product',
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(1);
    expect(matches[0]?.autoAlert).toBe(true);
    expect(matches[0]?.reasons).toEqual(
      expect.arrayContaining(['brand matches', 'model matches', 'category agrees']),
    );
  });

  it('demotes a brand+model match below tier 1 when categories conflict', () => {
    const target = recall({
      id: 'r-vehicle',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'vehicle',
    });
    const owned = item({
      id: 'i-food',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'food',
    });
    const index = buildMatchIndex([target]);

    expect(matchItem(owned, index)).toEqual([]);

    const weak = matchItem(owned, index, { includeWeak: true });
    expect(weak).toHaveLength(1);
    expect(weak[0]?.tier).toBe(3);
    expect(weak[0]?.autoAlert).toBe(false);
    expect(weak[0]?.reasons).toEqual(
      expect.arrayContaining(['demoted: category conflict']),
    );
    expectMatchInvariants(weak[0]!);
  });
});

describe('tier 2 - possible match', () => {
  it('matches brand + one model token + category + recall after purchase', () => {
    const target = recall({
      id: 'r-possible',
      brand: 'Acme',
      model: 'YZ-450',
      category: 'consumer-product',
      recalledAt: '2024-06-01',
    });
    const owned = item({
      id: 'i-possible',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'consumer-product',
      purchaseDate: '2024-01-01',
    });
    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(2);
    expect(matches[0]?.autoAlert).toBe(false);
    expect(matches[0]?.reasons).toEqual(
      expect.arrayContaining([
        'brand matches',
        'model token overlap: yz',
        'category agrees',
        'recall date after purchase',
      ]),
    );
    expectMatchInvariants(matches[0]!);
  });

  it('keeps tier 1 when the item was purchased after the announcement', () => {
    const target = recall({
      id: 'r-past',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'child-product',
      recalledAt: '2024-06-01',
    });
    const owned = item({
      id: 'i-past',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'child-product',
      purchaseDate: '2024-07-01',
    });

    const matches = matchItem(owned, buildMatchIndex([target]));
    expect(matches[0]?.tier).toBe(1);
    expect(matches[0]?.autoAlert).toBe(true);
    expect(matches[0]?.reasons.some((reason) => reason.startsWith('purchased after recall'))).toBe(
      true,
    );
  });

  it('demotes a tier 2 match to search-only when purchased after the announcement', () => {
    const target = recall({
      id: 'r-past-token',
      brand: 'Acme',
      model: 'YZ-450',
      category: 'consumer-product',
      recalledAt: '2024-06-01',
    });
    const owned = item({
      id: 'i-past-token',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'consumer-product',
      purchaseDate: '2024-07-01',
    });
    const index = buildMatchIndex([target]);

    expect(matchItem(owned, index)).toEqual([]);

    const weak = matchItem(owned, index, { includeWeak: true });
    expect(weak[0]?.tier).toBe(3);
    expect(weak[0]?.autoAlert).toBe(false);
    expect(weak[0]?.reasons).toEqual(
      expect.arrayContaining(['demoted: purchase date']),
    );
  });
});

describe('tier 3 - weak search-only match', () => {
  const target = recall({
    id: 'r-weak',
    brand: 'Omega',
    model: 'QM-9',
    productName: 'Zeta QM-9 charger',
    title: 'Omega charger recall',
    category: 'consumer-product',
  });
  const owned = item({
    id: 'i-weak',
    label: 'Zeta QM-9 charger',
    brand: 'Zeta',
    model: 'QM-9',
    category: 'consumer-product',
  });

  it('is never returned by automatic matching', () => {
    expect(matchItem(owned, buildMatchIndex([target]))).toEqual([]);
  });

  it('is returned on explicit search with a similarity reason', () => {
    const matches = matchItem(owned, buildMatchIndex([target]), { includeWeak: true });
    expect(matches[0]?.tier).toBe(3);
    expect(matches[0]?.autoAlert).toBe(false);
    expect(matches[0]?.reasons.some((reason) => reason.startsWith('description similarity'))).toBe(
      true,
    );
    expectMatchInvariants(matches[0]!);
  });
});

describe('auto-alert invariant', () => {
  it('shouldAlert is true exactly for tiers 0 and 1', () => {
    for (const tier of [0, 1, 2, 3] as const) {
      const match: Match = {
        recallId: 'r',
        itemId: 'i',
        tier,
        confidence: 0.5,
        reasons: ['reason'],
        autoAlert: tier <= 1,
      };
      expect(shouldAlert(match), `tier ${tier}`).toBe(tier <= 1);
      if (tier >= 2) expect(match.autoAlert, `tier ${tier}`).toBe(false);
    }
  });

  it('no generated tier 2/3 match ever auto-alerts', () => {
    const categories: ProductCategory[] = [
      'food',
      'drug',
      'medical-device',
      'vehicle',
      'child-product',
      'consumer-product',
      'cosmetic',
      'other',
    ];
    const severities: Severity[] = ['low', 'medium', 'high', 'critical'];
    let generated = 0;

    for (const itemCategory of categories) {
      for (const recallCategory of categories) {
        for (const severity of severities) {
          const id = `${itemCategory}-${recallCategory}-${severity}`;
          const target = recall({
            id: `r-${id}`,
            brand: 'Acme',
            model: 'YZ-400',
            category: recallCategory,
            severity,
            recalledAt: '2024-06-01',
          });
          const owned = item({
            id: `i-${id}`,
            label: 'Acme YZ-400 device',
            brand: 'Acme',
            model: 'YZ-400',
            category: itemCategory,
            purchaseDate: '2024-01-01',
          });
          const matches = matchItem(owned, buildMatchIndex([target]), { includeWeak: true });
          for (const match of matches) {
            generated += 1;
            expectMatchInvariants(match);
          }
        }
      }
    }

    expect(generated).toBeGreaterThan(0);
  });
});

describe('deterministic ranking', () => {
  it('orders by tier, severity desc, announcement date desc, then recall id', () => {
    const recalls = [
      recall({ id: 'low', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'low', recalledAt: '2024-01-01' }),
      recall({ id: 'b', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'critical', recalledAt: '2024-01-02' }),
      recall({ id: 'c', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'critical', recalledAt: '2024-02-01' }),
      recall({ id: 'high', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'high', recalledAt: '2024-03-01' }),
      recall({ id: 'a-tie', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'critical', recalledAt: '2024-01-02' }),
    ];
    const owned = item({ id: 'i-rank', brand: 'Acme', model: 'YZ-400', category: 'child-product' });
    const matches = matchItem(owned, buildMatchIndex(recalls));
    expect(matches.map((match) => match.recallId)).toEqual(['c', 'a-tie', 'b', 'high', 'low']);
  });

  it('returns an identical ordered list across two runs', () => {
    const recalls = [
      recall({ id: 'r2', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'high' }),
      recall({ id: 'r1', brand: 'Acme', model: 'YZ-450', category: 'child-product', severity: 'high' }),
      recall({ id: 'r3', brand: 'Acme', model: 'YZ-400', category: 'vehicle', severity: 'critical' }),
      recall({ id: 'r4', productName: 'Acme YZ-400 thing' }),
    ];
    const owned = item({
      id: 'i-stable',
      label: 'Acme YZ-400 thing',
      brand: 'Acme',
      model: 'YZ-400',
      category: 'child-product',
      purchaseDate: '2024-01-01',
    });

    const first = matchInventory([owned], recalls, { includeWeak: true });
    const second = matchInventory([owned], recalls, { includeWeak: true });
    expect(first).toEqual(second);

    for (let index = 1; index < first.length; index += 1) {
      const previous = first[index - 1]!;
      const current = first[index]!;
      expect(previous.tier <= current.tier).toBe(true);
    }
  });
});

describe('indexed matching equals a naive scan', () => {
  function categoryComparison(
    itemCategory: ProductCategory | undefined,
    recallCategory: ProductCategory,
  ): 'agree' | 'conflict' | 'unknown' {
    if (itemCategory === undefined || itemCategory === 'other' || recallCategory === 'other') {
      return 'unknown';
    }
    return itemCategory === recallCategory ? 'agree' : 'conflict';
  }

  function naiveTier(owned: InventoryItem, target: Recall): 0 | 1 | 2 | null {
    const normalize = (kind: string, value: string): string | null => {
      if (kind === 'gtin') return normalizeGtin(value);
      if (kind === 'ndc') return normalizeNdc(value);
      if (kind === 'vin') return normalizeVin(value);
      return null;
    };

    for (const kind of ['vin', 'ndc', 'gtin'] as const) {
      const ownedValues = new Set(
        owned.identifiers
          .filter((identifier) => identifier.kind === kind)
          .map((identifier) => normalize(kind, identifier.value))
          .filter((value): value is string => value !== null),
      );
      const recallValues = new Set(
        target.identifiers
          .filter((identifier) => identifier.kind === kind)
          .map((identifier) => normalize(kind, identifier.value))
          .filter((value): value is string => value !== null),
      );
      if ([...ownedValues].some((value) => recallValues.has(value))) return 0;
    }

    const brand = normalizeBrand(owned.brand);
    const brandMatches = brand !== '' && brand === normalizeBrand(target.brand);
    const model = normalizeModel(owned.model);
    const modelMatches = model !== '' && model === normalizeModel(target.model);
    const category = categoryComparison(owned.category, target.category);
    const dateCompatible =
      owned.purchaseDate === undefined ||
      owned.purchaseDate === '' ||
      owned.purchaseDate <= target.recalledAt;

    if (brandMatches && modelMatches && category !== 'conflict') return 1;

    const recallTokens = new Set(tokenize(target.model ?? ''));
    const tokenOverlap = tokenize(owned.model ?? '').some((token) => recallTokens.has(token));
    if (brandMatches && tokenOverlap && category !== 'conflict' && dateCompatible) return 2;

    return null;
  }

  it('produces the same automatic tiers as a brute-force evaluation', () => {
    const recalls = [
      recall({ id: 'r-vin', category: 'vehicle', severity: 'high', identifiers: [{ kind: 'vin', value: '1HGCM82633A004352', source: 'structured' }] }),
      recall({ id: 'r-gtin', category: 'consumer-product', severity: 'critical', identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }] }),
      recall({ id: 'r-bm', brand: 'Acme', model: 'YZ-400', category: 'child-product', severity: 'medium', recalledAt: '2024-04-01' }),
      recall({ id: 'r-token', brand: 'Acme', model: 'YZ-450', category: 'food', severity: 'low', recalledAt: '2024-06-10' }),
      recall({ id: 'r-conflict', brand: 'Acme', model: 'YZ-400', category: 'vehicle', severity: 'high', recalledAt: '2024-03-01' }),
      recall({ id: 'r-other', productName: 'Acme YZ-400 charger', category: 'consumer-product' }),
    ];
    const items = [
      item({ id: 'i-vin', category: 'vehicle', purchaseDate: '2024-01-01', identifiers: [{ kind: 'vin', value: '1HGCM82633A004352', source: 'structured' }] }),
      item({ id: 'i-gtin', category: 'consumer-product', identifiers: [{ kind: 'gtin', value: '012345678905', source: 'structured' }] }),
      item({ id: 'i-child', brand: 'Acme', model: 'yz 400', category: 'child-product', purchaseDate: '2023-12-01' }),
      item({ id: 'i-food', brand: 'Acme', model: 'YZ-400', category: 'food' }),
      item({ id: 'i-past', brand: 'Acme', model: 'YZ-400', category: 'child-product', purchaseDate: '2024-07-01' }),
    ];

    const index = buildMatchIndex(recalls);
    for (const owned of items) {
      const indexed = new Map(
        matchItem(owned, index).map((match) => [match.recallId, match.tier] as const),
      );
      const naive = new Map<string, 0 | 1 | 2>();
      for (const target of recalls) {
        const tier = naiveTier(owned, target);
        if (tier !== null) naive.set(target.id, tier);
      }
      expect(Object.fromEntries(indexed), owned.id).toEqual(Object.fromEntries(naive));
    }
  });
});
