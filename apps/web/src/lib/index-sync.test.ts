import type { Recall } from '@recallradar/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { getIndexMeta, listRecalls, replaceRecallIndex } from '../db/db';
import { resetDb } from '../test/reset-db';
import { getIndexAge, syncRecallIndex, type FetchLike } from './index-sync';

const BASE = 'https://api.test';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function compactRecall(id: string): Record<string, unknown> {
  return {
    id,
    title: `Recall ${id}`,
    productName: 'Blender',
    brand: 'Acme',
    model: 'B-3000',
    category: 'consumer-product',
    severity: 'high',
    identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
    recalledAt: '2024-05-01',
    sources: [{ source: 'cpsc', sourceId: `cpsc-${id}` }],
  };
}

function manifest(
  version: string,
  shards: { id: string; count: number }[],
  total: number,
): unknown {
  return {
    version,
    generatedAt: '2024-06-01T00:00:00.000Z',
    total,
    shardSize: 500,
    shards,
  };
}

interface Fetcher {
  fetchImpl: FetchLike;
  calls: string[];
}

function fetcher(routes: Record<string, () => Response>): Fetcher {
  const calls: string[] = [];
  return {
    calls,
    fetchImpl: async (url) => {
      calls.push(url);
      const handler = routes[url];
      if (handler === undefined) throw new Error(`Unexpected URL: ${url}`);
      return handler();
    },
  };
}

function cachedRecall(id: string): Recall {
  return {
    id,
    dedupeKey: `key-${id}`,
    title: `Cached ${id}`,
    productName: 'Old product',
    category: 'food',
    severity: 'low',
    recalledAt: '2024-01-01',
    identifiers: [],
    lotCodes: [],
    sources: [{ source: 'openfda', sourceId: `fda-${id}` }],
    updatedAt: '2024-01-02T00:00:00.000Z',
  };
}

beforeEach(async () => {
  await resetDb();
});

describe('syncRecallIndex', () => {
  it('downloads every shard, validates it, and replaces the index', async () => {
    const { fetchImpl, calls } = fetcher({
      [`${BASE}/v1/index/manifest`]: () =>
        jsonResponse(manifest('idx_v1', [{ id: 'idx_v1-0', count: 2 }], 2)),
      [`${BASE}/v1/index/shards/idx_v1-0`]: () =>
        jsonResponse([compactRecall('r_1'), compactRecall('r_2')]),
    });

    const result = await syncRecallIndex({ apiBaseUrl: `${BASE}/`, fetchImpl });

    expect(result).toEqual({ status: 'updated', version: 'idx_v1', total: 2 });
    expect(calls).toEqual([`${BASE}/v1/index/manifest`, `${BASE}/v1/index/shards/idx_v1-0`]);

    const meta = await getIndexMeta();
    expect(meta).toMatchObject({ version: 'idx_v1', shardCount: 1, total: 2 });
    const recalls = await listRecalls();
    expect(recalls.map((entry) => entry.id).sort()).toEqual(['r_1', 'r_2']);
    // Compact shard records are completed into valid canonical recalls.
    expect(recalls[0]?.dedupeKey).toBe(recalls[0]?.id);
    expect(recalls[0]?.lotCodes).toEqual([]);
    expect(recalls[0]?.updatedAt).toBe('2024-06-01T00:00:00.000Z');
  });

  it('skips shards when the stored version is current', async () => {
    await replaceRecallIndex('idx_v1', [cachedRecall('r_old')], {
      fetchedAt: '2024-01-01T00:00:00.000Z',
    });
    const { fetchImpl, calls } = fetcher({
      [`${BASE}/v1/index/manifest`]: () =>
        jsonResponse(manifest('idx_v1', [{ id: 'idx_v1-0', count: 1 }], 1)),
    });

    const result = await syncRecallIndex({ apiBaseUrl: BASE, fetchImpl });

    expect(result).toEqual({ status: 'current', version: 'idx_v1', total: 1 });
    expect(calls).toEqual([`${BASE}/v1/index/manifest`]);
    expect((await listRecalls()).map((entry) => entry.id)).toEqual(['r_old']);
  });

  it('keeps the old index when a shard request fails', async () => {
    await replaceRecallIndex('idx_old', [cachedRecall('r_old')]);
    const { fetchImpl } = fetcher({
      [`${BASE}/v1/index/manifest`]: () =>
        jsonResponse(manifest('idx_new', [{ id: 'idx_new-0', count: 1 }], 1)),
      [`${BASE}/v1/index/shards/idx_new-0`]: () => jsonResponse({ error: 'boom' }, 500),
    });

    const result = await syncRecallIndex({ apiBaseUrl: BASE, fetchImpl });

    expect(result).toEqual({ status: 'offline', cachedVersion: 'idx_old' });
    expect((await getIndexMeta())?.version).toBe('idx_old');
    expect((await listRecalls()).map((entry) => entry.id)).toEqual(['r_old']);
  });

  it('keeps the old index when a shard record fails validation', async () => {
    await replaceRecallIndex('idx_old', [cachedRecall('r_old')]);
    const { fetchImpl } = fetcher({
      [`${BASE}/v1/index/manifest`]: () =>
        jsonResponse(manifest('idx_new', [{ id: 'idx_new-0', count: 1 }], 1)),
      [`${BASE}/v1/index/shards/idx_new-0`]: () => jsonResponse([{ id: 'not-a-recall' }]),
    });

    const result = await syncRecallIndex({ apiBaseUrl: BASE, fetchImpl });

    expect(result).toEqual({ status: 'offline', cachedVersion: 'idx_old' });
    expect((await getIndexMeta())?.version).toBe('idx_old');
    expect((await listRecalls()).map((entry) => entry.id)).toEqual(['r_old']);
  });

  it('keeps the old index when the manifest is malformed', async () => {
    await replaceRecallIndex('idx_old', [cachedRecall('r_old')]);
    const { fetchImpl } = fetcher({
      [`${BASE}/v1/index/manifest`]: () => jsonResponse({ version: 'idx_new' }),
    });

    const result = await syncRecallIndex({ apiBaseUrl: BASE, fetchImpl });

    expect(result).toEqual({ status: 'offline', cachedVersion: 'idx_old' });
  });

  it('reports not-configured without any network call', async () => {
    let called = false;
    const fetchImpl: FetchLike = async () => {
      called = true;
      return jsonResponse({});
    };

    expect(await syncRecallIndex({ fetchImpl })).toEqual({ status: 'not-configured' });
    expect(await syncRecallIndex({ apiBaseUrl: '   ', fetchImpl })).toEqual({
      status: 'not-configured',
    });
    expect(called).toBe(false);
  });

  it('reports offline with a null cached version when nothing was stored', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('network down');
    };
    expect(await syncRecallIndex({ apiBaseUrl: BASE, fetchImpl })).toEqual({
      status: 'offline',
      cachedVersion: null,
    });
  });
});

describe('getIndexAge', () => {
  it('returns null without an index and the age with one', async () => {
    expect(await getIndexAge()).toBeNull();
    await replaceRecallIndex('idx_v1', [], { fetchedAt: '2024-06-01T00:00:00.000Z' });
    const now = Date.parse('2024-06-01T01:00:00.000Z');
    expect(await getIndexAge(now)).toBe(60 * 60 * 1000);
  });
});
