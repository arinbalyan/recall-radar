import type { ProductCategory, RecallDraft, Severity, SourceId } from '@recallradar/core';
import { fetchJson } from './http';
import {
  createResult,
  extractedIdentifiers,
  gtinIdentifiers,
  mergeIdentifiers,
  ndcIdentifiers,
  toCalendarDate,
  truncate,
} from './support';
import type { FetchContext, IngestRecord, IngestResult, SourceAdapter } from './types';

const SOURCE: SourceId = 'openfda';

/** The three enforcement endpoints the MVP covers, with their category. */
export const OPENFDA_ENDPOINTS: { url: string; category: ProductCategory }[] = [
  { url: 'https://api.fda.gov/food/enforcement.json?limit=1000', category: 'food' },
  { url: 'https://api.fda.gov/drug/enforcement.json?limit=1000', category: 'drug' },
  { url: 'https://api.fda.gov/device/enforcement.json?limit=1000', category: 'medical-device' },
];

interface OpenFdaResponse {
  meta?: { disclaimer?: string; terms?: string; license?: string; last_updated?: string };
  results?: unknown[];
  error?: { code?: string; message?: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return undefined;
}

/** openfda sub-objects map a field name to an array of strings. */
function openFdaValues(record: Record<string, unknown>, key: string): string[] {
  const openfda = record['openfda'];
  if (!isRecord(openfda)) return [];
  const value = openfda[key];
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

/** FDA enforcement classes: I is the most serious, III the least. */
export function severityForClassification(classification: string | undefined): Severity {
  switch (classification?.trim().toUpperCase()) {
    case 'CLASS I':
      return 'critical';
    case 'CLASS II':
      return 'high';
    case 'CLASS III':
      return 'medium';
    default:
      return 'medium';
  }
}

/** Append the optional openFDA key without disturbing existing query params. */
export function withOpenFdaKey(url: string, apiKey?: string): string {
  if (!apiKey) return url;
  const parsed = new URL(url);
  parsed.searchParams.set('api_key', apiKey);
  return parsed.toString();
}

/** Official openFDA record query; enforcement records carry no notice URL. */
function recordUrl(endpoint: string, recallNumber: string): string {
  const parsed = new URL(endpoint);
  parsed.searchParams.set('search', `recall_number:"${recallNumber}"`);
  return parsed.toString();
}

/** Short feed name (`food`, `drug`, `device`) for error messages. */
function endpointLabel(endpoint: string): string {
  return new URL(endpoint).pathname.split('/')[1] ?? 'unknown';
}

/** Map one openFDA record; `null` means it lacks identity or a date. */
export function normalizeOpenFdaRecord(
  record: Record<string, unknown>,
  endpoint: string,
  category: ProductCategory,
): RecallDraft | null {
  const sourceId = text(record, 'recall_number');
  const recalledAt = toCalendarDate(record['recall_initiation_date']);
  if (!sourceId || !recalledAt) return null;

  const description = text(record, 'product_description');
  const reason = text(record, 'reason_for_recall');
  const firm = text(record, 'recalling_firm');
  const codeInfo = text(record, 'code_info');
  const title = truncate(description ?? reason ?? sourceId, 160);
  const productName = truncate(description ?? title);
  const publishedAt = toCalendarDate(record['report_date']);
  const model = openFdaValues(record, 'device_model')[0];

  return {
    source: SOURCE,
    sourceId,
    sourceUrl: recordUrl(endpoint, sourceId),
    title,
    ...(firm ? { brand: firm } : {}),
    productName,
    ...(model ? { model } : {}),
    category,
    severity: severityForClassification(text(record, 'classification')),
    ...(reason ? { hazard: truncate(reason) } : {}),
    recalledAt,
    ...(publishedAt ? { publishedAt } : {}),
    identifiers: mergeIdentifiers(
      gtinIdentifiers(openFdaValues(record, 'upc')),
      ndcIdentifiers([
        ...openFdaValues(record, 'ndc'),
        ...openFdaValues(record, 'package_ndc'),
        ...openFdaValues(record, 'product_ndc'),
      ]),
      extractedIdentifiers(codeInfo, description),
    ),
    // Lot codes stay in free text: the notice is shown and the user checks the lot.
    lotCodes: [],
  };
}

/** openFDA adapter covering food, drug and device enforcement reports. */
export const openFdaAdapter: SourceAdapter = {
  id: SOURCE,
  label: 'U.S. Food and Drug Administration (openFDA)',
  endpoints: OPENFDA_ENDPOINTS.map((endpoint) => endpoint.url),
  async fetchDrafts(ctx: FetchContext): Promise<IngestResult> {
    const fetchedAt = ctx.now.toISOString();
    const records: IngestRecord[] = [];
    const errors: string[] = [];

    for (const endpoint of OPENFDA_ENDPOINTS) {
      const url = withOpenFdaKey(endpoint.url, ctx.openFdaApiKey);
      const label = endpointLabel(endpoint.url);
      try {
        const payload = await fetchJson<OpenFdaResponse>(ctx, url);
        if (payload.error) {
          errors.push(`openfda ${label}: API error ${payload.error.code ?? 'unknown'}`);
          continue;
        }
        if (!Array.isArray(payload.results)) {
          errors.push(`openfda ${label}: unexpected payload, expected results[]`);
          continue;
        }
        payload.results.forEach((entry, index) => {
          if (!isRecord(entry)) {
            errors.push(`openfda ${label}: record ${index + 1} skipped: not an object`);
            return;
          }
          const draft = normalizeOpenFdaRecord(entry, endpoint.url, endpoint.category);
          if (draft) records.push({ raw: entry, draft });
          else {
            errors.push(
              `openfda ${label}: record ${index + 1} skipped: missing recall number or recall date`,
            );
          }
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'unknown error';
        errors.push(`openfda ${label}: fetch failed: ${detail}`);
      }
    }

    return createResult(SOURCE, fetchedAt, records, errors);
  },
};
