import { XMLParser } from 'fast-xml-parser';
import type { ProductCategory, RecallDraft, SourceId } from '@recallradar/core';
import { fetchText } from './http';
import {
  asArray,
  createResult,
  extractedIdentifiers,
  severityFromText,
  toCalendarDate,
  truncate,
  xmlText,
} from './support';
import type { FetchContext, IngestRecord, IngestResult, SourceAdapter } from './types';

const SOURCE: SourceId = 'health-canada';

export interface HealthCanadaFeed {
  url: string;
  label: string;
  /** Category used when the item's creator does not name a product type. */
  category: ProductCategory;
}

export const DEFAULT_HEALTH_CANADA_FEEDS: HealthCanadaFeed[] = [
  {
    url: 'https://recalls-rappels.canada.ca/en/feed/consumer-products-alerts-recalls',
    label: 'consumer-products',
    category: 'consumer-product',
  },
  {
    url: 'https://recalls-rappels.canada.ca/en/feed/health-products-alerts-recalls',
    label: 'health-products',
    category: 'drug',
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The public feed emits an internal hostname in item links
 * (`http://rsams-drupal-nginx/...`). Map it to the public notice origin; any
 * other host is left untouched.
 */
export function healthCanadaPublicUrl(link: string | undefined): string | undefined {
  if (!link?.startsWith('http')) return undefined;
  try {
    const parsed = new URL(link);
    if (parsed.hostname === 'rsams-drupal-nginx') {
      return `https://recalls-rappels.canada.ca${parsed.pathname}${parsed.search}`;
    }
    return link;
  } catch {
    return undefined;
  }
}

/** Map the RSS creator label to a product category. */
export function categoryForCreator(
  creator: string | undefined,
  fallback: ProductCategory,
): ProductCategory {
  const value = (creator ?? '').toLowerCase();
  if (value.includes('medical device')) return 'medical-device';
  if (value.includes('drug') || value.includes('pharmaceutical')) return 'drug';
  if (value.includes('food')) return 'food';
  if (value.includes('cosmetic')) return 'cosmetic';
  if (value.includes('consumer')) return 'consumer-product';
  return fallback;
}

/** Map one RSS item; `null` when it lacks a title, id or date. */
export function normalizeHealthCanadaItem(
  item: Record<string, unknown>,
  feed: HealthCanadaFeed,
): RecallDraft | null {
  const title = xmlText(item['title']);
  const link = healthCanadaPublicUrl(xmlText(item['link']));
  const description = xmlText(item['description']);
  const creator = xmlText(item['dc:creator']);
  const guid = xmlText(item['guid']);
  const sourceId = guid ?? link;
  const recalledAt = toCalendarDate(xmlText(item['pubDate']));
  if (!title || !sourceId || !recalledAt) return null;

  return {
    source: SOURCE,
    sourceId,
    ...(link ? { sourceUrl: link } : {}),
    title: truncate(title),
    productName: truncate(title),
    category: categoryForCreator(creator, feed.category),
    severity: severityFromText(`${title} ${description ?? ''}`),
    ...(description ? { hazard: truncate(description) } : {}),
    recalledAt,
    identifiers: extractedIdentifiers(title, description),
    lotCodes: [],
  };
}

/** Health Canada adapter over configurable RSS feeds. */
export function createHealthCanadaAdapter(
  feeds: HealthCanadaFeed[] = DEFAULT_HEALTH_CANADA_FEEDS,
): SourceAdapter {
  return {
    id: SOURCE,
    label: 'Health Canada Recalls and Safety Alerts',
    endpoints: feeds.map((feed) => feed.url),
    async fetchDrafts(ctx: FetchContext): Promise<IngestResult> {
      const fetchedAt = ctx.now.toISOString();
      const records: IngestRecord[] = [];
      const errors: string[] = [];
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        trimValues: true,
        processEntities: true,
      });

      for (const feed of feeds) {
        try {
          const xml = await fetchText(ctx, feed.url);
          const document = parser.parse(xml) as unknown;
          const rss = isRecord(document) ? document['rss'] : undefined;
          const channel = isRecord(rss) ? rss['channel'] : undefined;
          const items = isRecord(channel) ? asArray(channel['item']) : [];
          if (items.length === 0) {
            errors.push(`health-canada ${feed.label}: no items in feed`);
            continue;
          }
          items.forEach((entry, index) => {
            if (!isRecord(entry)) {
              errors.push(`health-canada ${feed.label}: item ${index + 1} skipped: not an object`);
              return;
            }
            const draft = normalizeHealthCanadaItem(entry, feed);
            if (draft) records.push({ raw: entry, draft });
            else {
              errors.push(
                `health-canada ${feed.label}: item ${index + 1} skipped: missing title, id or date`,
              );
            }
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'unknown error';
          errors.push(`health-canada ${feed.label}: fetch failed: ${detail}`);
        }
      }

      return createResult(SOURCE, fetchedAt, records, errors);
    },
  };
}

export const healthCanadaAdapter = createHealthCanadaAdapter();
