import { IDENTIFIER_KINDS } from './types';
import type { Identifier, IdentifierKind } from './types';

/**
 * Pure, deterministic normalization for identifiers and text.
 *
 * Every function returns a canonical value or `null`/`''` when the input is
 * unusable. None of them guess: an ambiguous value is left alone or rejected.
 */

/** Case-fold, strip diacritics, collapse whitespace. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Company suffixes removed from a *trailing* brand token. Only stripped while
 * at least one other token remains, so a brand called "Inc" keeps its name.
 * Deliberately excludes ambiguous words such as "co" and "company".
 */
const COMPANY_SUFFIXES: ReadonlySet<string> = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
]);

/**
 * Brand identity: normalized text with punctuation removed and one trailing
 * company suffix dropped when unambiguous ("Acme, Inc." -> "acme").
 */
export function normalizeBrand(value?: string): string {
  if (!value) return '';
  const tokens = normalizeText(value)
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    if (last === undefined || !COMPANY_SUFFIXES.has(last)) break;
    tokens.pop();
  }
  return tokens.join(' ');
}

/**
 * Model identity: uppercase, only letters/digits plus `-` and `.`, repeated
 * separators collapsed, edge separators trimmed (" yz - 400 " -> "YZ-400").
 */
export function normalizeModel(value?: string): string {
  if (!value) return '';
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '');
}

/**
 * GTIN canonicalization. 12-digit UPC-A and 13-digit EAN-13 are left-padded to
 * GTIN-14; 14 digits pass through; 8-digit EAN-8 stays 8 digits (it encodes a
 * different product number and must never be padded into a GTIN-14).
 *
 * Spaces and hyphens are treated as formatting and removed; anything else that
 * is not a digit rejects the value.
 */
export function normalizeGtin(value: string): string | null {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  switch (digits.length) {
    case 8:
      return digits;
    case 12:
      // UPC-A -> EAN-13 -> GTIN-14.
      return `00${digits}`;
    case 13:
      return `0${digits}`;
    case 14:
      return digits;
    default:
      return null;
  }
}

/**
 * NDC canonicalization to the 11-digit form (returned as 11 digits):
 * - hyphenated 4-4-2, 5-3-2 and 5-4-1 forms are zero-padded to 5-4-2;
 * - an 11-digit value passes through;
 * - an unhyphenated 10-digit value is returned unchanged, because the missing
 *   segment is unknowable and guessing the padding would merge distinct drugs.
 * Anything containing characters other than digits and hyphens is rejected.
 */
export function normalizeNdc(value: string): string | null {
  const trimmed = value.trim();
  if (!/^[\d-]+$/.test(trimmed)) return null;
  const segments = trimmed.split('-');
  if (segments.some((segment) => !/^\d+$/.test(segment))) return null;

  const digits = segments.join('');
  if (digits.length === 11) return digits;
  if (digits.length !== 10) return null;

  // One segment: ambiguous 10-digit NDC. Never guess which segment is short.
  if (segments.length === 1) return digits;
  if (segments.length !== 3) return null;

  const [labeler, product, packageCode] = segments as [string, string, string];
  if (labeler.length === 4 && product.length === 4 && packageCode.length === 2) {
    return `${labeler.padStart(5, '0')}${product}${packageCode}`;
  }
  if (labeler.length === 5 && product.length === 3 && packageCode.length === 2) {
    return `${labeler}${product.padStart(4, '0')}${packageCode}`;
  }
  if (labeler.length === 5 && product.length === 4 && packageCode.length === 1) {
    return `${labeler}${product}${packageCode.padStart(2, '0')}`;
  }
  return null;
}

/**
 * VIN canonicalization: whitespace removed, uppercased, exactly 17 characters,
 * and only the characters a real VIN may use (I, O and Q are always invalid).
 */
export function normalizeVin(value: string): string | null {
  const vin = value.replace(/\s+/g, '').toUpperCase();
  if (vin.length !== 17) return null;
  if (!/^[A-HJ-NPR-Z0-9]+$/.test(vin)) return null;
  return vin;
}

/**
 * Alphanumeric tokens of normalized text, at least two characters long,
 * deduplicated while preserving first-seen order.
 */
export function tokenize(value: string): string[] {
  const tokens = normalizeText(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    if (token.length < 2 || seen.has(token)) continue;
    seen.add(token);
    result.push(token);
  }
  return result;
}

const KIND_ORDER: ReadonlyMap<IdentifierKind, number> = new Map(
  IDENTIFIER_KINDS.map((kind, index) => [kind, index]),
);

interface ExtractedCandidate {
  index: number;
  kind: IdentifierKind;
  value: string;
}

/**
 * Extract only high-precision identifiers from free text: GTIN-length digit
 * runs (8/12/13/14 with digit boundaries), hyphenated NDC patterns and
 * 17-character VIN candidates that contain at least one letter.
 *
 * Model numbers are deliberately not extracted: "YZ-400" is indistinguishable
 * from an arbitrary part number, so it can only come from a structured field.
 */
export function extractIdentifiers(text: string): Identifier[] {
  const candidates: ExtractedCandidate[] = [];

  for (const match of text.matchAll(/(?<!\d)(\d{14}|\d{13}|\d{12}|\d{8})(?!\d)/g)) {
    const raw = match[1];
    if (!raw) continue;
    const value = normalizeGtin(raw);
    if (value) candidates.push({ index: match.index ?? 0, kind: 'gtin', value });
  }

  for (const match of text.matchAll(/(?<![\d-])\d{4,5}-\d{3,4}-\d{1,2}(?![\d-])/g)) {
    const value = normalizeNdc(match[0]);
    if (value) candidates.push({ index: match.index ?? 0, kind: 'ndc', value });
  }

  for (const match of text.matchAll(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/gi)) {
    const raw = match[0];
    // An all-digit 17-character run is a serial/order number far more often
    // than a VIN; require at least one letter to keep this high precision.
    if (!/[A-Za-z]/.test(raw)) continue;
    const value = normalizeVin(raw);
    if (value) candidates.push({ index: match.index ?? 0, kind: 'vin', value });
  }

  candidates.sort(
    (a, b) =>
      a.index - b.index ||
      (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0) ||
      (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
  );

  const seen = new Set<string>();
  const identifiers: Identifier[] = [];
  for (const candidate of candidates) {
    const key = `${candidate.kind}\u0000${candidate.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    identifiers.push({ kind: candidate.kind, value: candidate.value, source: 'extracted' });
  }
  return identifiers;
}
