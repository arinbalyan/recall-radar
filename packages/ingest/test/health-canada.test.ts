import { describe, expect, it } from 'vitest';
import consumerXml from '../../../fixtures/health-canada/consumer-products.xml?raw';
import healthXml from '../../../fixtures/health-canada/health-products.xml?raw';
import { DEFAULT_HEALTH_CANADA_FEEDS, createHealthCanadaAdapter } from '../src/health-canada';
import { context, fakeFetch, textResponse, urlOf } from './helpers';

const adapter = createHealthCanadaAdapter();

function routedFetch(consumer = consumerXml, health = healthXml) {
  return fakeFetch(async (input) => {
    const url = urlOf(input);
    if (url.includes('consumer-products')) return textResponse(consumer);
    if (url.includes('health-products')) return textResponse(health);
    return textResponse('not found', 404);
  });
}

describe('health-canada adapter', () => {
  it('normalizes both default RSS feeds', async () => {
    const result = await adapter.fetchDrafts(context(routedFetch()));

    expect(result.source).toBe('health-canada');
    expect(result.errors).toEqual([]);
    expect(result.drafts).toHaveLength(6);
    for (const draft of result.drafts) {
      expect(draft.sourceId).toBeTruthy();
      expect(draft.title).toBeTruthy();
      expect(draft.productName).toBeTruthy();
      expect(draft.recalledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(draft.sourceUrl).toMatch(/^https:\/\/recalls-rappels\.canada\.ca\//);
    }
    expect(result.drafts.some((draft) => draft.category === 'medical-device')).toBe(true);
    expect(result.drafts.some((draft) => draft.category === 'consumer-product')).toBe(true);
    expect(adapter.endpoints).toEqual(DEFAULT_HEALTH_CANADA_FEEDS.map((feed) => feed.url));
  });

  it('skips a malformed item without dropping the feed', async () => {
    const malformed = consumerXml.replace(
      '</channel>',
      '<item><title></title><pubDate>2026-12-10T12:00:00</pubDate></item></channel>',
    );

    const result = await adapter.fetchDrafts(context(routedFetch(malformed)));

    expect(result.drafts).toHaveLength(6);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/health-canada consumer-products: item 4 skipped/);
  });

  it('reports a feed failure but keeps the other feed', async () => {
    const fetchImpl = fakeFetch(async (input) => {
      const url = urlOf(input);
      if (url.includes('consumer-products')) return textResponse('down', 400);
      return textResponse(healthXml);
    });

    const result = await adapter.fetchDrafts(context(fetchImpl));

    expect(result.drafts).toHaveLength(3);
    expect(result.errors[0]).toMatch(/health-canada consumer-products: fetch failed: HTTP 400/);
  });
});
