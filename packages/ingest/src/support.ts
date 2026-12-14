import { extractIdentifiers, normalizeGtin, normalizeNdc, normalizeVin } from '@recallradar/core';
import type {
  Identifier,
  ProductCategory,
  Severity,
  SourceId,
} from '@recallradar/core';
import type { IngestRecord, IngestResult } from './types';

/** Longest free-text field kept from a source payload. */
export const MAX_FIELD_LENGTH = 2000;

export function truncate(value: string, max = MAX_FIELD_LENGTH): string {
  return value.length > max ? value.slice(0, max).trimEnd() : value;
}

/**
 * Parse the calendar date formats seen in the MVP sources:
 * ISO timestamps (`2026-12-10T00:00:00`), `YYYYMMDD`, and `M/D/YYYY` or
 * `D/M/YYYY` (the first component over 12 is treated as the day).
 * Returns `null` for anything unusable: adapters skip the record instead of
 * inventing a date.
 */
export function toCalendarDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;

  let year: number | undefined;
  let month: number | undefined;
  let day: number | undefined;

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
    if (compact) {
      year = Number(compact[1]);
      month = Number(compact[2]);
      day = Number(compact[3]);
    } else {
      const slashed = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
      if (slashed) {
        year = Number(slashed[3]);
        const first = Number(slashed[1]);
        const second = Number(slashed[2]);
        if (first > 12) {
          day = first;
          month = second;
        } else {
          month = first;
          day = second;
        }
      }
    }
  }

  if (year === undefined || month === undefined || day === undefined) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2200) return null;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Conservative severity from free text. The sources rarely publish a hazard
 * level, so only explicit danger language raises the default.
 */
export function severityFromText(
  text: string | undefined,
  fallback: Severity = 'medium',
): Severity {
  const value = (text ?? '').toLowerCase();
  if (
    /\bdeath\b|fatal|life-threatening|strangulat|suffocat|asphyxia|poisoning|electrocut/.test(value)
  ) {
    return 'high';
  }
  if (
    /serious injury|severe injury|fire|burn|explos|drown|choking|amputat|laceration|crash/.test(
      value,
    )
  ) {
    return 'high';
  }
  return fallback;
}

/** Child products are the only sub-category distinguishable from free text. */
export function categoryFromText(
  text: string | undefined,
  fallback: ProductCategory = 'consumer-product',
): ProductCategory {
  const value = (text ?? '').toLowerCase();
  if (/children|child|infant|baby|toy|toddler|pacifier|crib|stroller/.test(value)) {
    return 'child-product';
  }
  return fallback;
}

/** Merge identifier lists, keeping the first occurrence of each kind+value. */
export function mergeIdentifiers(...lists: Identifier[][]): Identifier[] {
  const seen = new Set<string>();
  const merged: Identifier[] = [];
  for (const list of lists) {
    for (const identifier of list) {
      const key = `${identifier.kind}\u0000${identifier.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(identifier);
    }
  }
  return merged;
}

/** Structured GTIN identifiers from a source field, ignoring unusable values. */
export function gtinIdentifiers(values: readonly string[]): Identifier[] {
  const identifiers: Identifier[] = [];
  for (const value of values) {
    const normalized = normalizeGtin(value);
    if (normalized) identifiers.push({ kind: 'gtin', value: normalized, source: 'structured' });
  }
  return identifiers;
}

/** Structured NDC identifiers from a source field, ignoring unusable values. */
export function ndcIdentifiers(values: readonly string[]): Identifier[] {
  const identifiers: Identifier[] = [];
  for (const value of values) {
    const normalized = normalizeNdc(value);
    if (normalized) identifiers.push({ kind: 'ndc', value: normalized, source: 'structured' });
  }
  return identifiers;
}

/** Structured VIN identifier, or nothing when the value is not a valid VIN. */
export function vinIdentifiers(value: string | undefined): Identifier[] {
  if (!value) return [];
  const normalized = normalizeVin(value);
  return normalized ? [{ kind: 'vin', value: normalized, source: 'structured' }] : [];
}

/** Free-text identifiers from one or more fields, merged and deduplicated. */
export function extractedIdentifiers(...texts: (string | undefined)[]): Identifier[] {
  const joined = texts.filter((text): text is string => Boolean(text)).join('\n');
  return joined ? extractIdentifiers(joined) : [];
}

/** Base IngestResult for a source at a point in time. */
export function createResult(
  source: SourceId,
  fetchedAt: string,
  records: IngestRecord[] = [],
  errors: string[] = [],
): IngestResult {
  return { source, records, errors, fetchedAt };
}

/**
 * Read a text node from fast-xml-parser output. Values may be a plain string,
 * a number, or an object carrying attributes plus `#text`.
 */
export function xmlText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const text = (value as { '#text'?: unknown })['#text'];
    if (typeof text === 'string') return text.trim() || undefined;
    if (typeof text === 'number') return String(text);
  }
  return undefined;
}

/** Always return an array: XML parsers collapse a single child to an object. */
export function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
