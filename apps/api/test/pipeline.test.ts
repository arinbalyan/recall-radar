import { describe, expect, it } from 'vitest';
import { runIngest } from '../src/pipeline';
import {
  fakeContext,
  FakePipelineStore,
  ingestResult,
  makeAdapter,
  makeDraft,
} from './helpers';

function cpscDrafts() {
  return [
    makeDraft({ sourceId: 'cpsc-1', productName: 'Alpha Blender', recalledAt: '2024-06-01' }),
    makeDraft({ sourceId: 'cpsc-2', productName: 'Beta Toaster', recalledAt: '2024-06-02' }),
  ];
}

describe('runIngest', () => {
  it('persists every draft and recomputes affected canonical recalls once', async () => {
    const store = new FakePipelineStore();
    const adapters = [
      makeAdapter('cpsc', async () => ingestResult('cpsc', cpscDrafts())),
      makeAdapter('nhtsa', async () =>
        ingestResult('nhtsa', [
          makeDraft({ source: 'nhtsa', sourceId: 'v-1', productName: 'Gamma Truck' }),
        ]),
      ),
    ];

    const summary = await runIngest({ adapters, ctx: fakeContext(), store });

    expect(summary.sources.map((source) => source.status)).toEqual(['ok', 'ok']);
    expect(summary.sources[0]?.drafts).toBe(2);
    expect(store.records.size).toBe(3);
    expect(store.recomputeCalls).toHaveLength(1);
    expect(store.recomputeCalls[0]).toHaveLength(3);
    expect(summary.canonicalCount).toBe(3);
    expect(store.runs.every((run) => run.status === 'ok')).toBe(true);
  });

  it('is idempotent: a second identical run writes nothing new', async () => {
    const store = new FakePipelineStore();
    const adapters = [makeAdapter('cpsc', async () => ingestResult('cpsc', cpscDrafts()))];

    await runIngest({ adapters, ctx: fakeContext(), store });
    const writesAfterFirst = store.writes;
    const recomputesAfterFirst = store.recomputeCalls.length;

    const second = await runIngest({ adapters, ctx: fakeContext(), store });

    expect(store.writes).toBe(writesAfterFirst);
    expect(store.records.size).toBe(2);
    expect(store.recomputeCalls).toHaveLength(recomputesAfterFirst);
    expect(second.canonicalCount).toBe(0);
    expect(second.sources[0]?.affected).toBe(0);
  });

  it('isolates a failing adapter and records it as an error', async () => {
    const store = new FakePipelineStore();
    const adapters = [
      makeAdapter('cpsc', async () => ingestResult('cpsc', cpscDrafts())),
      makeAdapter('nhtsa', async () => {
        throw new Error('nhtsa exploded');
      }),
      makeAdapter('openfda', async () =>
        ingestResult('openfda', [
          makeDraft({ source: 'openfda', sourceId: 'fda-1', productName: 'Delta Pill' }),
        ]),
      ),
    ];

    const summary = await runIngest({ adapters, ctx: fakeContext(), store });

    expect(summary.sources.map((source) => source.status)).toEqual(['ok', 'error', 'ok']);
    expect(summary.sources[1]?.errors).toBe(1);
    expect(store.records.size).toBe(3);

    const failedRun = store.runs.find((run) => run.source === 'nhtsa');
    expect(failedRun?.status).toBe('error');
    expect(failedRun?.error).toContain('nhtsa exploded');
    expect(store.runs.find((run) => run.source === 'cpsc')?.status).toBe('ok');
    expect(store.runs.find((run) => run.source === 'openfda')?.status).toBe('ok');
  });

  it('marks a source that returned no drafts and reported errors as failed', async () => {
    const store = new FakePipelineStore();
    const adapters = [
      makeAdapter('cpsc', async () => ingestResult('cpsc', [], ['cpsc: fetch failed: HTTP 503'])),
    ];

    const summary = await runIngest({ adapters, ctx: fakeContext(), store });

    expect(summary.sources[0]).toMatchObject({ status: 'error', drafts: 0, errors: 1 });
    expect(store.runs[0]?.error).toContain('HTTP 503');
  });

  it('stores the raw payload and updates when only the raw payload changes', async () => {
    const store = new FakePipelineStore();
    const draft = makeDraft({ sourceId: 'raw-1', productName: 'Raw Widget' });
    let raw: Record<string, unknown> = {
      RecallID: 'raw-1',
      Products: "[{'Name': 'Raw Widget'}]",
      UpstreamOnly: 'first',
    };
    const adapters = [
      makeAdapter('cpsc', async () => ({
        source: 'cpsc',
        records: [{ raw, draft }],
        errors: [],
        fetchedAt: '2026-12-14T00:00:00.000Z',
      })),
    ];
    const key = 'cpsc\u0000raw-1';

    await runIngest({ adapters, ctx: fakeContext(), store });

    // The store receives the upstream object, not the normalized draft.
    expect(store.records.get(key)?.raw).toEqual(raw);
    expect(store.records.get(key)?.raw).not.toEqual(draft);
    expect(store.records.get(key)?.normalized).toEqual(draft);

    // Same draft, changed raw payload: the content hash changes, so it updates.
    raw = { ...raw, UpstreamOnly: 'second' };
    const second = await runIngest({ adapters, ctx: fakeContext(), store });

    expect(store.records.get(key)?.raw).toEqual(raw);
    expect(store.records.get(key)?.normalized).toEqual(draft);
    expect(second.sources[0]?.affected).toBe(1);
    expect(store.runs.at(-1)?.status).toBe('ok');
  });
});
