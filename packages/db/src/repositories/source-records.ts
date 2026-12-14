import type { RecallDraft } from '@recallradar/core';
import { and, eq } from 'drizzle-orm';
import { createDb, type D1Database } from '../client';
import { sourceRecords } from '../schema';

/** One normalized source record to persist. */
export interface SourceRecordUpsert {
  source: string;
  sourceId: string;
  raw: unknown;
  normalized: RecallDraft;
  dedupeKey: string;
  fetchedAt: string;
}

/**
 * `unchanged` performs no write. `updated` reports both the previous and the
 * new dedupe key so the caller can recompute every affected canonical recall.
 */
export interface SourceRecordWriteResult {
  status: 'inserted' | 'updated' | 'unchanged';
  affectedDedupeKeys: string[];
}

/** Deterministic JSON: object keys sorted, so hashing ignores key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? 'null';
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) sorted[key] = canonicalize(record[key]);
    return sorted;
  }
  return value;
}

/** SHA-256 hex of the canonical raw payload. */
export async function contentHash(raw: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(raw));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Idempotently persist one source record keyed by `(source, sourceId)`.
 *
 * The raw payload is always retained. Re-ingesting identical content is a
 * no-op; changed content updates the row and reports the old and new dedupe
 * keys so the canonical projection can be rebuilt from the source layer.
 */
export async function upsertSourceRecord(
  d1: D1Database,
  input: SourceRecordUpsert,
): Promise<SourceRecordWriteResult> {
  const db = createDb(d1);
  const existing = await db
    .select({ contentHash: sourceRecords.contentHash, dedupeKey: sourceRecords.dedupeKey })
    .from(sourceRecords)
    .where(
      and(eq(sourceRecords.source, input.source), eq(sourceRecords.sourceId, input.sourceId)),
    )
    .limit(1);

  const current = existing[0];
  const hash = await contentHash(input.raw);
  if (current?.contentHash === hash) {
    return { status: 'unchanged', affectedDedupeKeys: [] };
  }

  const values = {
    source: input.source,
    sourceId: input.sourceId,
    rawJson: JSON.stringify(input.raw),
    normalizedJson: JSON.stringify(input.normalized),
    contentHash: hash,
    dedupeKey: input.dedupeKey,
    fetchedAt: input.fetchedAt,
  };

  await db
    .insert(sourceRecords)
    .values(values)
    .onConflictDoUpdate({
      target: [sourceRecords.source, sourceRecords.sourceId],
      set: {
        rawJson: values.rawJson,
        normalizedJson: values.normalizedJson,
        contentHash: values.contentHash,
        dedupeKey: values.dedupeKey,
        fetchedAt: values.fetchedAt,
      },
    })
    .run();

  if (current === undefined) {
    return { status: 'inserted', affectedDedupeKeys: [input.dedupeKey] };
  }
  return {
    status: 'updated',
    affectedDedupeKeys: [...new Set([current.dedupeKey, input.dedupeKey])],
  };
}
