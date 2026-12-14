import { describe, expect, it } from 'vitest';
import {
  canonicalId,
  dedupeKey,
  dedupeRecalls,
  isoWeekKey,
  severityRank,
  type RecallDraft,
} from '@recallradar/core';
import cpscRecalls from '../../../fixtures/cpsc/recalls.json';
import consumerXml from '../../../fixtures/health-canada/consumer-products.xml?raw';
import healthXml from '../../../fixtures/health-canada/health-products.xml?raw';
import { cpscAdapter } from '../src/cpsc';
import { healthCanadaAdapter } from '../src/health-canada';
import { context, fakeFetch, jsonResponse, textResponse, urlOf } from './helpers';

function routedHealthCanadaFetch() {
  return fakeFetch(async (input) => {
    const url = urlOf(input);
    if (url.includes('consumer-products')) return textResponse(consumerXml);
    if (url.includes('health-products')) return textResponse(healthXml);
    return textResponse('not found', 404);
  });
}

async function fixtureDrafts(): Promise<{ cpsc: RecallDraft[]; healthCanada: RecallDraft[] }> {
  const cpsc = await cpscAdapter.fetchDrafts(
    context(fakeFetch(async () => jsonResponse(cpscRecalls))),
  );
  const healthCanada = await healthCanadaAdapter.fetchDrafts(context(routedHealthCanadaFetch()));

  expect(cpsc.errors).toEqual([]);
  expect(healthCanada.errors).toEqual([]);
  return {
    cpsc: cpsc.records.map((record) => record.draft),
    healthCanada: healthCanada.records.map((record) => record.draft),
  };
}

function bySourceId(drafts: readonly RecallDraft[], sourceId: string): RecallDraft {
  const draft = drafts.find((candidate) => candidate.sourceId === sourceId);
  expect(draft, `missing fixture draft ${sourceId}`).toBeDefined();
  return draft!;
}

describe('cross-source dedupe integration', () => {
  it('merges one CPSC and one Health Canada draft sharing a dedupe key', async () => {
    const { cpsc, healthCanada } = await fixtureDrafts();
    // 10930 is the CPSC fixture record that publishes UPCs, so the adapter
    // extracts GTIN identifiers from it. 83079 is a consumer-product feed item.
    const cpscDraft = bySourceId(cpsc, '10930');
    const healthCanadaDraft = bySourceId(healthCanada, '83079');

    expect(cpscDraft.source).toBe('cpsc');
    expect(healthCanadaDraft.source).toBe('health-canada');
    expect(cpscDraft.sourceUrl).toMatch(/^https:\/\/www\.cpsc\.gov\//);
    expect(healthCanadaDraft.sourceUrl).toMatch(/^https:\/\/recalls-rappels\.canada\.ca\//);
    expect(cpscDraft.identifiers.length).toBeGreaterThan(0);
    expect(cpscDraft.identifiers.every((identifier) => identifier.kind === 'gtin')).toBe(true);
    // Both agencies publish the same product differently: no shared identity
    // fields and no structured identifiers from Health Canada. Align the
    // identity the dedupe rule compares and give Health Canada its own NDC so
    // the identifier union is observable.
    const sharedIdentity = {
      brand: 'Acme Industrial',
      model: 'AX-100',
      productName: 'Acme AX-100 Widget Assembly',
      recalledAt: '2026-12-10',
    };
    const healthCanadaNdc = {
      kind: 'ndc',
      value: '12345-678-90',
      source: 'structured',
    } as const;

    const cpscOverlap: RecallDraft = { ...cpscDraft, ...sharedIdentity };
    const healthCanadaOverlap: RecallDraft = {
      ...healthCanadaDraft,
      ...sharedIdentity,
      identifiers: [healthCanadaNdc],
    };

    expect(dedupeKey(cpscOverlap)).toBe(dedupeKey(healthCanadaOverlap));
    expect(isoWeekKey(cpscOverlap.recalledAt)).toBe('2026-W50');
    expect(isoWeekKey(healthCanadaOverlap.recalledAt)).toBe('2026-W50');

    const recalls = dedupeRecalls([cpscOverlap, healthCanadaOverlap]);

    expect(recalls).toHaveLength(1);
    const recall = recalls[0]!;
    expect(recall.id).toBe(canonicalId(recall.dedupeKey));

    // Identifier union keeps both sources' identifiers.
    expect(recall.identifiers).toEqual(
      expect.arrayContaining([...cpscDraft.identifiers, healthCanadaNdc]),
    );
    expect(recall.identifiers).toHaveLength(cpscDraft.identifiers.length + 1);

    // Both official source links survive the merge.
    expect(recall.sources).toEqual(
      expect.arrayContaining([
        { source: 'cpsc', sourceId: '10930', sourceUrl: cpscDraft.sourceUrl },
        {
          source: 'health-canada',
          sourceId: '83079',
          sourceUrl: healthCanadaDraft.sourceUrl,
        },
      ]),
    );
    expect(recall.sources).toHaveLength(2);

    // The strongest severity wins: CPSC medium, Health Canada high.
    expect(severityRank(healthCanadaDraft.severity)).toBeGreaterThan(
      severityRank(cpscDraft.severity),
    );
    expect(recall.severity).toBe(healthCanadaDraft.severity);
  });

  it('keeps genuinely different products in the same ISO week separate', async () => {
    const { cpsc } = await fixtureDrafts();
    const powerBanks = bySourceId(cpsc, '11092');
    const pools = bySourceId(cpsc, '11096');

    expect(isoWeekKey(powerBanks.recalledAt)).toBe('2026-W50');
    expect(isoWeekKey(pools.recalledAt)).toBe('2026-W50');
    expect(dedupeKey(powerBanks)).not.toBe(dedupeKey(pools));

    const recalls = dedupeRecalls([powerBanks, pools]);

    expect(recalls).toHaveLength(2);
    expect(new Set(recalls.map((recall) => recall.dedupeKey)).size).toBe(2);
  });
});
