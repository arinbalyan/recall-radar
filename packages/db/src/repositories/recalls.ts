import {
  dedupeRecalls,
  type Identifier,
  type ProductCategory,
  type Recall,
  type RecallDraft,
  type RecallSourceRef,
  type Severity,
  type SourceId,
} from '@recallradar/core';
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { createDb, type D1Database } from '../client';
import { recalls, sourceRecords, type RecallRow } from '../schema';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export interface ListRecallsOptions {
  cursor?: string;
  limit?: number;
  source?: SourceId;
  category?: ProductCategory;
  severity?: Severity;
  q?: string;
}

export interface ListRecallsResult {
  data: Recall[];
  nextCursor: string | null;
}

interface RecallCursor {
  recalledAt: string;
  id: string;
}

/** base64url of `{ recalledAt, id }`, matching the `(recalled_at DESC, id DESC)` sort. */
export function encodeCursor(cursor: RecallCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor(value: string): RecallCursor {
  let parsed: unknown;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error(`malformed recall cursor: ${value}`);
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as RecallCursor).recalledAt !== 'string' ||
    typeof (parsed as RecallCursor).id !== 'string'
  ) {
    throw new Error(`malformed recall cursor: ${value}`);
  }
  return parsed as RecallCursor;
}

function rowToRecall(row: RecallRow): Recall {
  return {
    id: row.id,
    dedupeKey: row.dedupeKey,
    title: row.title,
    productName: row.productName,
    category: row.category as ProductCategory,
    severity: row.severity as Severity,
    recalledAt: row.recalledAt,
    identifiers: JSON.parse(row.identifiersJson) as Identifier[],
    lotCodes: JSON.parse(row.lotCodesJson) as string[],
    sources: JSON.parse(row.sourcesJson) as RecallSourceRef[],
    updatedAt: row.updatedAt,
    ...(row.brand !== null ? { brand: row.brand } : {}),
    ...(row.model !== null ? { model: row.model } : {}),
    ...(row.hazard !== null ? { hazard: row.hazard } : {}),
    ...(row.remedy !== null ? { remedy: row.remedy } : {}),
    ...(row.publishedAt !== null ? { publishedAt: row.publishedAt } : {}),
  };
}

function recallValues(recall: Recall) {
  return {
    id: recall.id,
    dedupeKey: recall.dedupeKey,
    title: recall.title,
    brand: recall.brand ?? null,
    productName: recall.productName,
    model: recall.model ?? null,
    category: recall.category,
    severity: recall.severity,
    hazard: recall.hazard ?? null,
    remedy: recall.remedy ?? null,
    recalledAt: recall.recalledAt,
    publishedAt: recall.publishedAt ?? null,
    identifiersJson: JSON.stringify(recall.identifiers),
    lotCodesJson: JSON.stringify(recall.lotCodes),
    sourcesJson: JSON.stringify(recall.sources),
    updatedAt: recall.updatedAt,
  };
}

/**
 * Rebuild the canonical projection for every dedupe key touched by an ingest.
 *
 * Reads all source records sharing those keys, merges them with the pure core
 * dedupe, upserts the canonical rows and removes canonical rows whose key is
 * no longer backed by any source record. The projection is always a pure
 * function of the source layer (design D2).
 */
export async function recomputeCanonicalRecalls(
  d1: D1Database,
  dedupeKeys: readonly string[],
): Promise<Recall[]> {
  const keys = [...new Set(dedupeKeys)];
  if (keys.length === 0) return [];

  const db = createDb(d1);
  const rows = await db
    .select({ dedupeKey: sourceRecords.dedupeKey, normalizedJson: sourceRecords.normalizedJson })
    .from(sourceRecords)
    .where(inArray(sourceRecords.dedupeKey, keys));

  const drafts = rows.map((row) => JSON.parse(row.normalizedJson) as RecallDraft);
  const canonical = dedupeRecalls(drafts);

  const backedKeys = new Set(rows.map((row) => row.dedupeKey));
  const staleKeys = keys.filter((key) => !backedKeys.has(key));
  if (staleKeys.length > 0) {
    await db.delete(recalls).where(inArray(recalls.dedupeKey, staleKeys)).run();
  }

  for (const recall of canonical) {
    const values = recallValues(recall);
    await db
      .insert(recalls)
      .values(values)
      .onConflictDoUpdate({ target: recalls.dedupeKey, set: values })
      .run();
  }

  return canonical;
}

/**
 * List canonical recalls ordered by `(recalled_at DESC, id DESC)` with an
 * opaque cursor, plus optional source/category/severity/text filters.
 */
export async function listRecalls(
  d1: D1Database,
  options: ListRecallsOptions = {},
): Promise<ListRecallsResult> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new RangeError(`limit must be an integer between 1 and ${MAX_LIMIT}`);
  }

  const conditions: SQL[] = [];
  if (options.source !== undefined) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM json_each(${recalls.sourcesJson}) WHERE json_extract(value, '$.source') = ${options.source})`,
    );
  }
  if (options.category !== undefined) conditions.push(eq(recalls.category, options.category));
  if (options.severity !== undefined) conditions.push(eq(recalls.severity, options.severity));
  if (options.q !== undefined && options.q.trim() !== '') {
    const pattern = `%${options.q.trim().toLowerCase()}%`;
    const textFilter = or(
      sql`lower(${recalls.title}) LIKE ${pattern}`,
      sql`lower(${recalls.productName}) LIKE ${pattern}`,
      sql`lower(coalesce(${recalls.brand}, '')) LIKE ${pattern}`,
      sql`lower(coalesce(${recalls.model}, '')) LIKE ${pattern}`,
    );
    if (textFilter !== undefined) conditions.push(textFilter);
  }
  if (options.cursor !== undefined) {
    const cursor = decodeCursor(options.cursor);
    const after = or(
      lt(recalls.recalledAt, cursor.recalledAt),
      and(eq(recalls.recalledAt, cursor.recalledAt), lt(recalls.id, cursor.id)),
    );
    if (after !== undefined) conditions.push(after);
  }

  const db = createDb(d1);
  const rows = await db
    .select()
    .from(recalls)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(recalls.recalledAt), desc(recalls.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const hasMore = rows.length > limit;
  return {
    data: page.map(rowToRecall),
    nextCursor:
      hasMore && last !== undefined
        ? encodeCursor({ recalledAt: last.recalledAt, id: last.id })
        : null,
  };
}

/** One canonical recall by id, or null when unknown. */
export async function getRecall(d1: D1Database, id: string): Promise<Recall | null> {
  const db = createDb(d1);
  const rows = await db.select().from(recalls).where(eq(recalls.id, id)).limit(1);
  const row = rows[0];
  return row === undefined ? null : rowToRecall(row);
}
