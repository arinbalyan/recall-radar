import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '../src/client';
import {
  finishIngestRun,
  getSourceHealth,
  startIngestRun,
} from '../src/repositories/ingest-runs';
import { createTestDb, type TestDb } from './helpers';

describe('ingest runs', () => {
  let ctx: TestDb;
  let d1: D1Database;

  beforeEach(async () => {
    ctx = await createTestDb();
    d1 = ctx.d1;
  });

  afterEach(async () => {
    await ctx.dispose();
  });

  it('reports the latest status per source', async () => {
    const cpscFirst = await startIngestRun(d1, {
      source: 'cpsc',
      startedAt: '2024-06-01T00:00:00.000Z',
    });
    await finishIngestRun(d1, {
      id: cpscFirst,
      status: 'ok',
      finishedAt: '2024-06-01T00:01:00.000Z',
      counts: { fetched: 3, inserted: 2 },
    });

    const cpscLatest = await startIngestRun(d1, {
      source: 'cpsc',
      startedAt: '2024-06-02T00:00:00.000Z',
    });
    await finishIngestRun(d1, {
      id: cpscLatest,
      status: 'error',
      finishedAt: '2024-06-02T00:01:00.000Z',
      error: 'upstream 503',
    });

    const nhtsa = await startIngestRun(d1, {
      source: 'nhtsa',
      startedAt: '2024-06-03T00:00:00.000Z',
    });
    await finishIngestRun(d1, {
      id: nhtsa,
      status: 'ok',
      finishedAt: '2024-06-03T00:01:00.000Z',
      counts: { fetched: 1, inserted: 1 },
    });

    const health = await getSourceHealth(d1);
    expect(health.map((entry) => [entry.source, entry.status])).toEqual([
      ['cpsc', 'error'],
      ['nhtsa', 'ok'],
    ]);
    expect(health[0]?.error).toBe('upstream 503');
    expect(health[1]?.counts).toEqual({ fetched: 1, inserted: 1 });
  });

  it('keeps a running run visible until it finishes', async () => {
    const id = await startIngestRun(d1, {
      source: 'openfda',
      startedAt: '2024-06-04T00:00:00.000Z',
    });

    const running = await getSourceHealth(d1);
    expect(running).toEqual([
      {
        source: 'openfda',
        status: 'running',
        startedAt: '2024-06-04T00:00:00.000Z',
        finishedAt: null,
        counts: null,
        error: null,
      },
    ]);

    await finishIngestRun(d1, {
      id,
      status: 'ok',
      finishedAt: '2024-06-04T00:02:00.000Z',
      counts: { fetched: 5 },
    });
    const finished = await getSourceHealth(d1);
    expect(finished[0]?.status).toBe('ok');
    expect(finished[0]?.finishedAt).toBe('2024-06-04T00:02:00.000Z');
  });
});
