import { SOURCE_IDS, type Recall } from '@recallradar/core';
import type { SourceHealth } from '@recallradar/db';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { SHARD_SIZE } from '../src/index-data';
import { createFakeDeps, makeRecall } from './helpers';

interface RecallPage {
  data: Recall[];
  nextCursor: string | null;
}

function seedRecalls(): Recall[] {
  return [
    makeRecall({
      id: 'r_1',
      recalledAt: '2024-06-05',
      category: 'food',
      severity: 'high',
      title: 'Alpha soup recall',
      productName: 'Alpha Soup',
      sources: [{ source: 'cpsc', sourceId: 'cpsc-1' }],
    }),
    makeRecall({
      id: 'r_2',
      recalledAt: '2024-06-04',
      category: 'drug',
      severity: 'critical',
      title: 'Beta pill recall',
      productName: 'Beta Pills',
      sources: [{ source: 'openfda', sourceId: 'fda-2' }],
    }),
    makeRecall({
      id: 'r_3',
      recalledAt: '2024-06-03',
      category: 'vehicle',
      severity: 'low',
      title: 'Gamma brake recall',
      productName: 'Gamma Brakes',
      sources: [{ source: 'nhtsa', sourceId: 'nhtsa-3' }],
    }),
    makeRecall({
      id: 'r_4',
      recalledAt: '2024-06-02',
      category: 'food',
      severity: 'medium',
      title: 'Delta snack recall',
      productName: 'Delta Snacks',
      sources: [{ source: 'health-canada', sourceId: 'hc-4' }],
    }),
    makeRecall({
      id: 'r_5',
      recalledAt: '2024-06-01',
      category: 'consumer-product',
      severity: 'high',
      title: 'Epsilon toy recall',
      productName: 'Epsilon Toy',
      sources: [
        { source: 'uk-opss', sourceId: 'opss-5' },
        { source: 'cpsc', sourceId: 'cpsc-5' },
      ],
    }),
  ];
}

describe('GET /v1/recalls', () => {
  it('returns the first page with a cursor when more remain', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls?limit=2');
    expect(response.status).toBe(200);
    const body = (await response.json()) as RecallPage;
    expect(body.data).toHaveLength(2);
    expect(body.nextCursor).not.toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
  });

  it('continues from the cursor and reconstructs every id without duplicates', async () => {
    const recalls = seedRecalls();
    const app = createApp(createFakeDeps(recalls));
    const ids: string[] = [];
    let url = '/v1/recalls?limit=2';

    for (;;) {
      const response = await app.request(url);
      const body = (await response.json()) as RecallPage;
      ids.push(...body.data.map((recall) => recall.id));
      if (body.nextCursor === null) break;
      url = `/v1/recalls?limit=2&cursor=${encodeURIComponent(body.nextCursor)}`;
    }

    expect(ids).toHaveLength(recalls.length);
    expect(new Set(ids).size).toBe(recalls.length);
  });

  it('filters by source', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls?source=cpsc');
    const body = (await response.json()) as RecallPage;
    expect(body.data.length).toBeGreaterThan(0);
    for (const recall of body.data) {
      expect(recall.sources.some((source) => source.source === 'cpsc')).toBe(true);
    }
  });

  it('filters by category', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const body = (await (await app.request('/v1/recalls?category=food')).json()) as RecallPage;
    expect(body.data.length).toBe(2);
    expect(body.data.every((recall) => recall.category === 'food')).toBe(true);
  });

  it('filters by severity', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const body = (await (await app.request('/v1/recalls?severity=high')).json()) as RecallPage;
    expect(body.data.length).toBe(2);
    expect(body.data.every((recall) => recall.severity === 'high')).toBe(true);
  });

  it('filters by free text', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const body = (await (await app.request('/v1/recalls?q=brake')).json()) as RecallPage;
    expect(body.data.map((recall) => recall.id)).toEqual(['r_3']);
  });

  it('rejects an out-of-range or non-numeric limit with 400', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    for (const limit of ['0', '101', 'abc']) {
      const response = await app.request(`/v1/recalls?limit=${limit}`);
      expect(response.status, `limit=${limit}`).toBe(400);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('invalid_query');
      expect(body.error.message).toContain('limit');
    }
  });

  it('rejects a malformed cursor with 400', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls?cursor=not-a-cursor');
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_query');
  });
});

describe('GET /v1/recalls/:id', () => {
  it('returns a known recall', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls/r_2');
    expect(response.status).toBe(200);
    const recall = (await response.json()) as Recall;
    expect(recall.id).toBe('r_2');
    expect(recall.sources.length).toBeGreaterThan(0);
  });

  it('returns 404 for an unknown recall', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls/r_missing');
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});

describe('GET /v1/index', () => {
  it('reports a manifest whose shard counts equal the total', async () => {
    const recalls = seedRecalls();
    const app = createApp(createFakeDeps(recalls));
    const response = await app.request('/v1/index/manifest');
    expect(response.status).toBe(200);
    const manifest = (await response.json()) as {
      version: string;
      total: number;
      shardSize: number;
      shards: { id: string; count: number }[];
    };
    expect(manifest.total).toBe(recalls.length);
    expect(manifest.shards.reduce((sum, shard) => sum + shard.count, 0)).toBe(manifest.total);
    expect(manifest.version).toMatch(/^idx_[0-9a-f]{16}$/);

    const ids: string[] = [];
    for (const shard of manifest.shards) {
      const shardResponse = await app.request(`/v1/index/shards/${shard.id}`);
      expect(shardResponse.status).toBe(200);
      const records = (await shardResponse.json()) as { id: string }[];
      expect(records).toHaveLength(shard.count);
      ids.push(...records.map((record) => record.id));
    }
    expect(ids).toHaveLength(manifest.total);
    expect(new Set(ids).size).toBe(manifest.total);
  });

  it('splits a corpus larger than one shard without duplicate ids', async () => {
    const recalls = Array.from({ length: SHARD_SIZE + 3 }, (_, index) =>
      makeRecall({
        id: `r_${String(index).padStart(6, '0')}`,
        dedupeKey: `key-${index}`,
        updatedAt: `2024-06-04T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    );
    const app = createApp(createFakeDeps(recalls));
    const manifest = (await (await app.request('/v1/index/manifest')).json()) as {
      total: number;
      shards: { id: string; count: number }[];
    };
    expect(manifest.shards).toHaveLength(2);
    expect(manifest.shards[0]?.count).toBe(SHARD_SIZE);
    expect(manifest.shards[1]?.count).toBe(3);

    const ids: string[] = [];
    for (const shard of manifest.shards) {
      const records = (await (await app.request(`/v1/index/shards/${shard.id}`)).json()) as {
        id: string;
      }[];
      ids.push(...records.map((record) => record.id));
    }
    expect(ids).toHaveLength(recalls.length);
    expect(new Set(ids).size).toBe(recalls.length);
  });

  it('returns 304 for a matching manifest ETag', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const first = await app.request('/v1/index/manifest');
    const etag = first.headers.get('ETag');
    expect(etag).not.toBeNull();

    const second = await app.request('/v1/index/manifest', {
      headers: { 'If-None-Match': etag ?? '' },
    });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe('');
  });

  it('returns 304 for a matching shard ETag', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const manifest = (await (await app.request('/v1/index/manifest')).json()) as {
      shards: { id: string }[];
    };
    const shardId = manifest.shards[0]?.id ?? '';
    const first = await app.request(`/v1/index/shards/${shardId}`);
    const etag = first.headers.get('ETag') ?? '';
    expect(etag).not.toBe('');

    const second = await app.request(`/v1/index/shards/${shardId}`, {
      headers: { 'If-None-Match': etag },
    });
    expect(second.status).toBe(304);
  });

  it('returns 404 for an unknown shard', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/index/shards/idx_deadbeefdeadbeef-0');
    expect(response.status).toBe(404);
  });
});

describe('GET /health', () => {
  const health: SourceHealth[] = [
    {
      source: 'cpsc',
      status: 'ok',
      startedAt: '2026-12-14T06:00:00.000Z',
      finishedAt: '2026-12-14T06:01:00.000Z',
      counts: { drafts: 3, errors: 0, affected: 3 },
      error: null,
    },
    {
      source: 'nhtsa',
      status: 'error',
      startedAt: '2026-12-14T06:00:00.000Z',
      finishedAt: '2026-12-14T06:02:00.000Z',
      counts: { drafts: 0, errors: 1, affected: 0 },
      error: 'nhtsa: fetch failed: HTTP 503',
    },
  ];

  it('lists all five sources, including ones that never ran', async () => {
    const app = createApp(createFakeDeps(seedRecalls(), health));
    const response = await app.request('/health');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      service: string;
      version: string;
      sources: { source: string; status: string; lastRunAt: string | null }[];
    };
    expect(body.service).toBe('recallradar-api');
    expect(body.sources).toHaveLength(SOURCE_IDS.length);
    expect(body.sources.map((source) => source.source)).toEqual([...SOURCE_IDS]);
    expect(body.sources.find((source) => source.source === 'cpsc')?.status).toBe('ok');
    expect(body.sources.find((source) => source.source === 'openfda')?.status).toBe('never');
    expect(body.sources.find((source) => source.source === 'openfda')?.lastRunAt).toBeNull();
    expect(body.ok).toBe(false); // nhtsa is in error
  });

  it('exposes no API keys, stack traces or raw payload fields', async () => {
    const app = createApp(createFakeDeps(seedRecalls(), health));
    const text = await (await app.request('/health')).text();
    expect(text).not.toMatch(/api[_-]?key/i);
    expect(text).not.toMatch(/stack/i);
    expect(text).not.toMatch(/rawJson|raw_json|payload/i);
    const body = JSON.parse(text) as { sources: Record<string, unknown>[] };
    for (const source of body.sources) {
      expect(Object.keys(source).sort()).toEqual(['counts', 'error', 'lastRunAt', 'source', 'status']);
    }
  });
});

describe('read-only surface', () => {
  it('rejects non-GET methods with 405', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await app.request('/v1/recalls', { method });
      expect(response.status, method).toBe(405);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe('method_not_allowed');
    }
  });

  it('allows cross-origin reads without credentials', async () => {
    const app = createApp(createFakeDeps(seedRecalls()));
    const response = await app.request('/v1/recalls');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();

    const preflight = await app.request('/v1/recalls', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
});
