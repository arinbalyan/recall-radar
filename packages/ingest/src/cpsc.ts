import type { RecallDraft, SourceId } from '@recallradar/core';
import { fetchJson } from './http';
import {
  categoryFromText,
  createResult,
  extractedIdentifiers,
  gtinIdentifiers,
  mergeIdentifiers,
  severityFromText,
  toCalendarDate,
  truncate,
} from './support';
import type { FetchContext, IngestRecord, IngestResult, SourceAdapter } from './types';

/** Public CPSC recall feed. The JSON variant returns a bare array. */
export const CPSC_ENDPOINT = 'https://www.saferproducts.gov/RestWebServices/Recall?format=json';

const SOURCE: SourceId = 'cpsc';

/**
 * CPSC sends nested collections as strings containing a Python-style repr,
 * e.g. `"[{'Name': 'Acme', 'CompanyID': ''}]"`. Pull the first value for a key
 * without pretending the whole blob is JSON.
 */
function firstNamed(raw: unknown, key: string): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const pattern = new RegExp(`'${key}':\\s*'((?:[^'\\\\]|\\\\.)*)'`);
  const match = pattern.exec(raw);
  if (!match?.[1]) return undefined;
  return match[1].replace(/\\'/g, "'").trim() || undefined;
}

function allNamed(raw: unknown, key: string): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  const pattern = new RegExp(`'${key}':\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'g');
  return [...raw.matchAll(pattern)]
    .map((match) => match[1]?.replace(/\\'/g, "'").trim() ?? '')
    .filter(Boolean);
}

function text(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Map one CPSC record; `null` means it cannot be identified or dated. */
export function normalizeCpscRecord(record: Record<string, unknown>): RecallDraft | null {
  const sourceId = text(record, 'RecallID');
  const title = text(record, 'Title');
  const recalledAt = toCalendarDate(record['RecallDate']);
  if (!sourceId || !title || !recalledAt) return null;

  const description = text(record, 'Description');
  const products = record['Products'];
  const productName = firstNamed(products, 'Name') ?? title;
  const model = firstNamed(products, 'Model');
  const brand =
    firstNamed(record['Manufacturers'], 'Name') ?? firstNamed(record['Importers'], 'Name');
  const hazard = firstNamed(record['Hazards'], 'Name');
  const remedy = firstNamed(record['Remedies'], 'Name');
  const upcs = allNamed(record['ProductUPCs'], 'UPC');

  const sourceUrl = text(record, 'URL');
  const publishedAt = toCalendarDate(record['LastPublishDate']);

  return {
    source: SOURCE,
    sourceId,
    ...(sourceUrl?.startsWith('http') ? { sourceUrl } : {}),
    title: truncate(title),
    ...(brand ? { brand } : {}),
    productName: truncate(productName),
    ...(model ? { model } : {}),
    category: categoryFromText(`${title} ${description ?? ''}`),
    severity: severityFromText(hazard ?? title),
    ...(hazard ? { hazard: truncate(hazard) } : {}),
    ...(remedy ? { remedy: truncate(remedy) } : {}),
    recalledAt,
    ...(publishedAt ? { publishedAt } : {}),
    identifiers: mergeIdentifiers(
      gtinIdentifiers(upcs),
      model ? [{ kind: 'model', value: model, source: 'structured' }] : [],
      extractedIdentifiers(title, description, typeof products === 'string' ? products : undefined),
    ),
    lotCodes: [],
  };
}

/** CPSC adapter: the JSON feed is a bare array with no pagination envelope. */
export const cpscAdapter: SourceAdapter = {
  id: SOURCE,
  label: 'U.S. Consumer Product Safety Commission',
  endpoints: [CPSC_ENDPOINT],
  async fetchDrafts(ctx: FetchContext): Promise<IngestResult> {
    const fetchedAt = ctx.now.toISOString();
    try {
      const payload = await fetchJson<unknown>(ctx, CPSC_ENDPOINT);
      if (!Array.isArray(payload)) {
        return createResult(SOURCE, fetchedAt, [], ['cpsc: unexpected payload, expected an array']);
      }

      const records: IngestRecord[] = [];
      const errors: string[] = [];
      payload.forEach((entry, index) => {
        if (!isRecord(entry)) {
          errors.push(`cpsc: record ${index + 1} skipped: not an object`);
          return;
        }
        const draft = normalizeCpscRecord(entry);
        if (draft) records.push({ raw: entry, draft });
        else errors.push(`cpsc: record ${index + 1} skipped: missing id, title or recall date`);
      });
      return createResult(SOURCE, fetchedAt, records, errors);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown error';
      return createResult(SOURCE, fetchedAt, [], [`cpsc: fetch failed: ${detail}`]);
    }
  },
};
