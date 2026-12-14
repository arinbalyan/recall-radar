import type { Identifier, RecallDraft, SourceId } from '@recallradar/core';
import { fetchJson } from './http';
import {
  createResult,
  extractedIdentifiers,
  severityFromText,
  toCalendarDate,
  truncate,
  vinIdentifiers,
} from './support';
import type { FetchContext, IngestRecord, IngestResult, SourceAdapter } from './types';

const SOURCE: SourceId = 'nhtsa';

/** VIN decode template; `{vin}` is replaced by a 17-character VIN. */
export const VIN_DECODE_URL =
  'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}?format=json';

/** Query used by the default adapter instance. */
export interface NhtsaQuery {
  make: string;
  model: string;
  modelYear: string | number;
}

export const DEFAULT_NHTSA_QUERY: NhtsaQuery = { make: 'honda', model: 'accord', modelYear: 2020 };

export function recallsByVehicleUrl(query: NhtsaQuery): string {
  const params = new URLSearchParams({
    make: query.make,
    model: query.model,
    modelYear: String(query.modelYear),
  });
  return `https://api.nhtsa.gov/recalls/recallsByVehicle?${params.toString()}`;
}

interface NhtsaRecallRecord {
  Manufacturer?: string;
  NHTSACampaignNumber?: string;
  ReportReceivedDate?: string;
  Component?: string;
  Summary?: string;
  Consequence?: string;
  Remedy?: string;
  ModelYear?: string;
  Make?: string;
  Model?: string;
  parkIt?: boolean;
}

interface NhtsaRecallResponse {
  Count?: number;
  Message?: string;
  results?: unknown[];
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

/** Map one recallsByVehicle record; `null` when it lacks a campaign or date. */
export function normalizeNhtsaRecord(record: NhtsaRecallRecord): RecallDraft | null {
  const sourceId = record.NHTSACampaignNumber?.trim();
  const recalledAt = toCalendarDate(record.ReportReceivedDate);
  if (!sourceId || !recalledAt) return null;

  const make = record.Make?.trim();
  const model = record.Model?.trim();
  const modelYear = record.ModelYear?.trim();
  const productName = [make, model, modelYear].filter(Boolean).join(' ') || 'Vehicle';
  const title = truncate(record.Summary ?? `${productName} recall ${sourceId}`, 160);

  return {
    source: SOURCE,
    sourceId,
    sourceUrl: `https://www.nhtsa.gov/recalls?nhtsaId=${encodeURIComponent(sourceId)}`,
    title,
    ...(record.Manufacturer ? { brand: record.Manufacturer } : {}),
    productName,
    ...(model ? { model } : {}),
    category: 'vehicle',
    severity: severityFromText(record.Consequence ?? record.Summary),
    ...(record.Consequence ? { hazard: truncate(record.Consequence) } : {}),
    ...(record.Remedy ? { remedy: truncate(record.Remedy) } : {}),
    recalledAt,
    identifiers: extractedIdentifiers(record.Summary, record.Component),
    lotCodes: [],
  };
}

/** Result of an NHTSA VIN decode, used for explicit user-initiated identity lookups. */
export interface VinDecodeResult {
  vin?: string;
  brand?: string;
  model?: string;
  modelYear?: string;
  identifiers: Identifier[];
  errors: string[];
}

interface VinDecodeResponse {
  Results?: unknown[];
}

/** Decode one VIN via vPIC. Network failures come back as `errors`, never a throw. */
export async function decodeVin(ctx: FetchContext, vin: string): Promise<VinDecodeResult> {
  const url = VIN_DECODE_URL.replace('{vin}', encodeURIComponent(vin.trim()));
  try {
    const payload = await fetchJson<VinDecodeResponse>(ctx, url);
    const record = payload.Results?.[0];
    if (!isRecord(record)) {
      return { identifiers: [], errors: ['nhtsa vin decode: empty result'] };
    }
    const errorCode = text(record, 'ErrorCode');
    const errorText = text(record, 'ErrorText');
    const errors =
      errorCode && errorCode !== '0'
        ? [`nhtsa vin decode: ${errorText ?? `error code ${errorCode}`}`]
        : [];
    const decodedVin = text(record, 'VIN');
    const make = text(record, 'Make');
    const model = text(record, 'Model');
    const modelYear = text(record, 'ModelYear');
    return {
      ...(decodedVin ? { vin: decodedVin } : {}),
      ...(make ? { brand: make } : {}),
      ...(model ? { model } : {}),
      ...(modelYear ? { modelYear } : {}),
      identifiers: vinIdentifiers(decodedVin),
      errors,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error';
    return { identifiers: [], errors: [`nhtsa vin decode: fetch failed: ${detail}`] };
  }
}

/**
 * NHTSA adapter. Recalls are published per vehicle, so the query is explicit:
 * the registry uses the documented example and the API can build others.
 */
export function createNhtsaAdapter(query: NhtsaQuery = DEFAULT_NHTSA_QUERY): SourceAdapter {
  const recallUrl = recallsByVehicleUrl(query);
  return {
    id: SOURCE,
    label: 'National Highway Traffic Safety Administration',
    endpoints: [recallUrl, VIN_DECODE_URL],
    async fetchDrafts(ctx: FetchContext): Promise<IngestResult> {
      const fetchedAt = ctx.now.toISOString();
      try {
        const payload = await fetchJson<NhtsaRecallResponse>(ctx, recallUrl);
        if (!Array.isArray(payload.results)) {
          return createResult(
            SOURCE,
            fetchedAt,
            [],
            ['nhtsa: unexpected payload, expected results[]'],
          );
        }
        const records: IngestRecord[] = [];
        const errors: string[] = [];
        payload.results.forEach((entry, index) => {
          if (!isRecord(entry)) {
            errors.push(`nhtsa: record ${index + 1} skipped: not an object`);
            return;
          }
          const draft = normalizeNhtsaRecord(entry as NhtsaRecallRecord);
          if (draft) records.push({ raw: entry, draft });
          else errors.push(`nhtsa: record ${index + 1} skipped: missing campaign number or date`);
        });
        return createResult(SOURCE, fetchedAt, records, errors);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'unknown error';
        return createResult(SOURCE, fetchedAt, [], [`nhtsa: fetch failed: ${detail}`]);
      }
    },
  };
}

export const nhtsaAdapter = createNhtsaAdapter();
