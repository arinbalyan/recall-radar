import { XMLParser } from 'fast-xml-parser';
import type { RecallDraft, SourceId } from '@recallradar/core';
import { fetchText } from './http';
import {
  asArray,
  categoryFromText,
  createResult,
  extractedIdentifiers,
  severityFromText,
  toCalendarDate,
  truncate,
  xmlText,
} from './support';
import type { FetchContext, IngestRecord, IngestResult, SourceAdapter } from './types';

const SOURCE: SourceId = 'uk-opss';

/** Official OPSS Atom feed of product safety alerts, reports and recalls. */
export const UK_OPSS_ENDPOINT = 'https://www.gov.uk/product-safety-alerts-reports-recalls.atom';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Atom link elements may be a single object or an array of them. */
function alternateHref(link: unknown): string | undefined {
  for (const entry of asArray(link)) {
    if (!isRecord(entry)) continue;
    const href = entry['@_href'];
    const rel = entry['@_rel'];
    if (typeof href === 'string' && (rel === undefined || rel === 'alternate')) return href;
  }
  return undefined;
}

/** Source id from the Atom id: the trailing path segment is the slug. */
function sourceIdFromId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const trimmed = id.trim().replace(/\/+$/, '');
  const segment = trimmed.slice(trimmed.lastIndexOf('/') + 1) || trimmed;
  return segment || undefined;
}

/** Map one Atom entry; `null` when it lacks an id, title or date. */
export function normalizeUkOpssEntry(entry: Record<string, unknown>): RecallDraft | null {
  const sourceId = sourceIdFromId(xmlText(entry['id']));
  const title = xmlText(entry['title']);
  const recalledAt = toCalendarDate(xmlText(entry['updated']));
  if (!sourceId || !title || !recalledAt) return null;

  const sourceUrl = alternateHref(entry['link']);
  const summary = xmlText(entry['summary']) ?? xmlText(entry['content']);

  return {
    source: SOURCE,
    sourceId,
    ...(sourceUrl ? { sourceUrl } : {}),
    title: truncate(title),
    productName: truncate(title),
    category: categoryFromText(title, 'consumer-product'),
    severity: severityFromText(`${title} ${summary ?? ''}`),
    ...(summary ? { hazard: truncate(summary) } : {}),
    recalledAt,
    identifiers: extractedIdentifiers(title, summary),
    lotCodes: [],
  };
}

/** UK OPSS adapter over the Atom feed. */
export const ukOpssAdapter: SourceAdapter = {
  id: SOURCE,
  label: 'UK Office for Product Safety and Standards',
  endpoints: [UK_OPSS_ENDPOINT],
  async fetchDrafts(ctx: FetchContext): Promise<IngestResult> {
    const fetchedAt = ctx.now.toISOString();
    try {
      const xml = await fetchText(ctx, UK_OPSS_ENDPOINT);
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        trimValues: true,
        processEntities: true,
      });
      const document = parser.parse(xml) as unknown;
      const feed = isRecord(document) ? document['feed'] : undefined;
      const entries = isRecord(feed) ? asArray(feed['entry']) : [];
      if (entries.length === 0) {
        return createResult(SOURCE, fetchedAt, [], ['uk-opss: no entries in feed']);
      }

      const records: IngestRecord[] = [];
      const errors: string[] = [];
      entries.forEach((entry, index) => {
        if (!isRecord(entry)) {
          errors.push(`uk-opss: entry ${index + 1} skipped: not an object`);
          return;
        }
        const draft = normalizeUkOpssEntry(entry);
        if (draft) records.push({ raw: entry, draft });
        else errors.push(`uk-opss: entry ${index + 1} skipped: missing id, title or date`);
      });
      return createResult(SOURCE, fetchedAt, records, errors);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown error';
      return createResult(SOURCE, fetchedAt, [], [`uk-opss: fetch failed: ${detail}`]);
    }
  },
};
