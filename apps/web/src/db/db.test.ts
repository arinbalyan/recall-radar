import type { InventoryItem, Recall } from '@recallradar/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../test/reset-db';
import {
  db,
  deleteInventoryItem,
  getIndexMeta,
  getSetting,
  listInventory,
  listRecalls,
  putInventoryItem,
  replaceRecallIndex,
  setSetting,
} from './db';

const ITEM: InventoryItem = {
  id: 'item-1',
  label: 'Acme blender',
  brand: 'Acme',
  model: 'B-3000',
  category: 'consumer-product',
  identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
  createdAt: '2024-06-01T10:00:00.000Z',
};

function recall(id: string, updatedAt: string): Recall {
  return {
    id,
    dedupeKey: `key-${id}`,
    title: `Recall ${id}`,
    brand: 'Acme',
    productName: 'Blender',
    category: 'consumer-product',
    severity: 'high',
    recalledAt: '2024-05-01',
    identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
    lotCodes: [],
    sources: [
      { source: 'cpsc', sourceId: `cpsc-${id}`, sourceUrl: 'https://example.test/notice' },
      { source: 'openfda', sourceId: `fda-${id}` },
    ],
    updatedAt,
  };
}

beforeEach(async () => {
  await resetDb();
});

describe('inventory helpers', () => {
  it('stores, lists newest first, and deletes items', async () => {
    const older: InventoryItem = { ...ITEM, id: 'older', createdAt: '2024-01-01T00:00:00.000Z' };
    const newer: InventoryItem = { ...ITEM, id: 'newer', createdAt: '2024-02-01T00:00:00.000Z' };

    await putInventoryItem(older);
    await putInventoryItem(newer);
    expect((await listInventory()).map((item) => item.id)).toEqual(['newer', 'older']);

    await deleteInventoryItem('newer');
    expect((await listInventory()).map((item) => item.id)).toEqual(['older']);
  });

  it('indexes brand, model and category', async () => {
    await putInventoryItem(ITEM);
    expect(await db.inventory.where('brand').equals('Acme').count()).toBe(1);
    expect(await db.inventory.where('model').equals('B-3000').count()).toBe(1);
    expect(await db.inventory.where('category').equals('consumer-product').count()).toBe(1);
  });
});

describe('replaceRecallIndex', () => {
  it('replaces recalls and metadata atomically', async () => {
    const first = await replaceRecallIndex('idx_1', [recall('r_1', '2024-06-01T00:00:00.000Z')], {
      fetchedAt: '2024-06-01T12:00:00.000Z',
      shardCount: 1,
    });
    expect(first).toMatchObject({ key: 'index', version: 'idx_1', shardCount: 1, total: 1 });

    const second = await replaceRecallIndex(
      'idx_2',
      [recall('r_2', '2024-06-02T00:00:00.000Z'), recall('r_3', '2024-06-03T00:00:00.000Z')],
      { fetchedAt: '2024-06-03T12:00:00.000Z', shardCount: 2 },
    );

    expect(second.total).toBe(2);
    expect(await getIndexMeta()).toEqual(second);
    const stored = await listRecalls();
    expect(stored.map((entry) => entry.id).sort()).toEqual(['r_2', 'r_3']);
    // The derived multi-entry source index is populated from sources[].
    expect(stored[0]?.sourceIds.sort()).toEqual(['cpsc', 'openfda']);
    expect(await db.recalls.where('sourceIds').equals('cpsc').count()).toBe(2);
  });

  it('clears recalls when given an empty index', async () => {
    await replaceRecallIndex('idx_1', [recall('r_1', '2024-06-01T00:00:00.000Z')]);
    await replaceRecallIndex('idx_empty', []);
    expect(await listRecalls()).toEqual([]);
    expect((await getIndexMeta())?.version).toBe('idx_empty');
  });
});

describe('settings', () => {
  it('reads and writes key/value settings', async () => {
    expect(await getSetting('apiBaseUrl')).toBeUndefined();
    await setSetting('apiBaseUrl', 'https://api.example.test');
    expect(await getSetting('apiBaseUrl')).toBe('https://api.example.test');
    await setSetting('apiBaseUrl', 'https://api2.example.test');
    expect(await getSetting('apiBaseUrl')).toBe('https://api2.example.test');
  });
});
