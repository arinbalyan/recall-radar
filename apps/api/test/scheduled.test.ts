import { describe, expect, it } from 'vitest';
import { handleScheduled, type Env } from '../src/index';
import { FakePipelineStore, ingestResult, makeAdapter, makeDraft } from './helpers';

describe('handleScheduled', () => {
  it('runs the ingest with injected adapters and store', async () => {
    const store = new FakePipelineStore();
    let seenKey: string | undefined;
    let seenUserAgent = '';
    const adapter = makeAdapter('cpsc', async (ctx) => {
      seenKey = ctx.openFdaApiKey;
      seenUserAgent = ctx.userAgent;
      return ingestResult('cpsc', [makeDraft({ sourceId: 'cpsc-1' })]);
    });

    const summary = await handleScheduled(
      { OPENFDA_API_KEY: 'test-key' } as Env,
      { adapters: [adapter], store, now: new Date('2026-12-14T06:00:00.000Z') },
    );

    expect(summary.sources).toEqual([
      { source: 'cpsc', status: 'ok', drafts: 1, errors: 0, affected: 1 },
    ]);
    expect(summary.canonicalCount).toBe(1);
    expect(seenKey).toBe('test-key');
    expect(seenUserAgent).toMatch(/^RecallRadar\//);
    expect(JSON.stringify(summary)).not.toContain('test-key');
    expect(store.runs[0]?.startedAt).toBe('2026-12-14T06:00:00.000Z');
  });
});
