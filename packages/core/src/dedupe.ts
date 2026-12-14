import { normalizeBrand, normalizeModel, tokenize } from './normalize';
import { SOURCE_IDS, severityRank } from './types';
import type {
  Identifier,
  Recall,
  RecallDraft,
  RecallSourceRef,
  Severity,
  SourceId,
} from './types';

/**
 * Deterministic cross-source dedupe.
 *
 * Identity is `brand | model | product tokens | ISO week of recalledAt`
 * (design D3). Records sharing a key are merged into one canonical recall with
 * an identifier union, every official source link, the maximum severity and
 * the earliest announcement date. Canonical ids are a pure FNV-1a hash of the
 * key, so they are stable across runs and platforms without crypto.
 */

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sourceOrder(source: SourceId): number {
  return SOURCE_IDS.indexOf(source);
}

/**
 * ISO-8601 week key (`2024-W23`) for a `YYYY-MM-DD` date, computed in UTC.
 * Invalid or impossible dates return `unknown` rather than throwing.
 */
export function isoWeekKey(date: string): string {
  const parts = date.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return 'unknown';
  }

  const value = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(value.getTime()) ||
    value.getUTCFullYear() !== year ||
    value.getUTCMonth() !== month - 1 ||
    value.getUTCDate() !== day
  ) {
    return 'unknown';
  }

  // ISO weeks start on Monday and belong to the year of their Thursday.
  const weekday = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - weekday);
  const isoYear = value.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((value.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/**
 * Normalized identity key. Product tokens are sorted before taking the first
 * six so word order in a product name does not split the same product.
 */
export function dedupeKey(draft: RecallDraft): string {
  const brand = normalizeBrand(draft.brand);
  const model = normalizeModel(draft.model);
  const productTokens = tokenize(draft.productName)
    .sort(compareStrings)
    .slice(0, 6)
    .join('-');
  return [brand, model, productTokens, isoWeekKey(draft.recalledAt)].join('|');
}

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** UTF-8 bytes of a string without relying on platform encoders. */
function utf8Bytes(value: string): number[] {
  const bytes: number[] = [];
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

/** `r_` + 16 lowercase hex characters of FNV-1a 64-bit over the key's UTF-8 bytes. */
export function canonicalId(key: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of utf8Bytes(key)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return `r_${hash.toString(16).padStart(16, '0')}`;
}

/** Representative order: severity desc, source order, source id, title. */
function compareDrafts(a: RecallDraft, b: RecallDraft): number {
  const bySeverity = severityRank(b.severity) - severityRank(a.severity);
  if (bySeverity !== 0) return bySeverity;
  const bySource = sourceOrder(a.source) - sourceOrder(b.source);
  if (bySource !== 0) return bySource;
  const bySourceId = compareStrings(a.sourceId, b.sourceId);
  if (bySourceId !== 0) return bySourceId;
  return compareStrings(a.title, b.title);
}

function compareIdentifiers(a: Identifier, b: Identifier): number {
  const byKind = compareStrings(a.kind, b.kind);
  return byKind !== 0 ? byKind : compareStrings(a.value, b.value);
}

function compareSourceRefs(a: RecallSourceRef, b: RecallSourceRef): number {
  const bySource = sourceOrder(a.source) - sourceOrder(b.source);
  if (bySource !== 0) return bySource;
  const bySourceId = compareStrings(a.sourceId, b.sourceId);
  if (bySourceId !== 0) return bySourceId;
  return compareStrings(a.sourceUrl ?? '', b.sourceUrl ?? '');
}

/** Longest non-empty value; ties break lexicographically for determinism. */
function longestNonEmpty(values: readonly (string | undefined)[]): string | undefined {
  let best: string | undefined;
  for (const value of values) {
    if (!value) continue;
    if (
      best === undefined ||
      value.length > best.length ||
      (value.length === best.length && compareStrings(value, best) < 0)
    ) {
      best = value;
    }
  }
  return best;
}

function mergeGroup(key: string, drafts: readonly RecallDraft[]): Recall {
  const representative = drafts.reduce((best, draft) =>
    compareDrafts(draft, best) < 0 ? draft : best,
  );

  const severity = drafts.reduce<Severity>(
    (best, draft) => (severityRank(draft.severity) > severityRank(best) ? draft.severity : best),
    representative.severity,
  );

  const recalledAt = drafts.reduce(
    (earliest, draft) => (compareStrings(draft.recalledAt, earliest) < 0 ? draft.recalledAt : earliest),
    representative.recalledAt,
  );

  const publishedAt = drafts
    .map((draft) => draft.publishedAt)
    .filter((date): date is string => date !== undefined && date !== '')
    .sort(compareStrings)[0];

  // Drafts carry no update timestamp, so the canonical one is the latest known
  // announcement/publication date at UTC midnight: pure and deterministic.
  const latestKnownDate = drafts.reduce(
    (latest, draft) => {
      const dates = [draft.recalledAt, draft.publishedAt ?? ''];
      return dates.reduce((inner, date) => (date !== '' && compareStrings(date, inner) > 0 ? date : inner), latest);
    },
    '',
  );
  const updatedAt = latestKnownDate === '' ? '1970-01-01T00:00:00.000Z' : `${latestKnownDate}T00:00:00.000Z`;

  const identifiersByKey = new Map<string, Identifier>();
  for (const draft of drafts) {
    for (const identifier of draft.identifiers) {
      const identifierKey = `${identifier.kind}\u0000${identifier.value}`;
      const existing = identifiersByKey.get(identifierKey);
      if (!existing || (existing.source === 'extracted' && identifier.source === 'structured')) {
        identifiersByKey.set(identifierKey, identifier);
      }
    }
  }
  const identifiers = [...identifiersByKey.values()].sort(compareIdentifiers);

  const sourcesByKey = new Map<string, RecallSourceRef>();
  for (const draft of drafts) {
    const ref: RecallSourceRef = {
      source: draft.source,
      sourceId: draft.sourceId,
      ...(draft.sourceUrl !== undefined ? { sourceUrl: draft.sourceUrl } : {}),
    };
    const sourceKey = `${ref.source}\u0000${ref.sourceId}\u0000${ref.sourceUrl ?? ''}`;
    if (!sourcesByKey.has(sourceKey)) sourcesByKey.set(sourceKey, ref);
  }
  const sources = [...sourcesByKey.values()].sort(compareSourceRefs);

  const lotCodes = [...new Set(drafts.flatMap((draft) => draft.lotCodes))]
    .sort(compareStrings)
    .slice(0, 50);

  const hazard = longestNonEmpty(drafts.map((draft) => draft.hazard));
  const remedy = longestNonEmpty(drafts.map((draft) => draft.remedy));

  return {
    id: canonicalId(key),
    dedupeKey: key,
    title: representative.title,
    productName: representative.productName,
    category: representative.category,
    severity,
    recalledAt,
    identifiers,
    lotCodes,
    sources,
    updatedAt,
    ...(representative.brand !== undefined ? { brand: representative.brand } : {}),
    ...(representative.model !== undefined ? { model: representative.model } : {}),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(hazard !== undefined ? { hazard } : {}),
    ...(remedy !== undefined ? { remedy } : {}),
  };
}

/**
 * Merge drafts sharing a dedupe key and return canonical recalls sorted by key.
 * Input order does not affect the result.
 */
export function dedupeRecalls(drafts: RecallDraft[]): Recall[] {
  const groups = new Map<string, RecallDraft[]>();
  for (const draft of drafts) {
    const key = dedupeKey(draft);
    const group = groups.get(key);
    if (group) group.push(draft);
    else groups.set(key, [draft]);
  }

  const recalls: Recall[] = [];
  for (const [key, group] of groups) recalls.push(mergeGroup(key, group));
  return recalls.sort((a, b) => compareStrings(a.dedupeKey, b.dedupeKey));
}
