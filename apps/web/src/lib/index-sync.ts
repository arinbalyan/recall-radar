import { recallSchema, type Recall } from '@recallradar/core';
import { getIndexMeta, getSetting, replaceRecallIndex } from '../db/db';

/**
 * Download the public recall index into IndexedDB.
 *
 * The API serves a manifest plus immutable, versioned shards (see
 * docs/architecture.md). Sync is all-or-nothing: every shard must download and
 * validate before the local index is replaced, so a flaky connection can never
 * leave the user with a partial index. When anything fails the previous index is
 * kept and the caller is told we are offline.
 */

/** Minimal fetch surface so tests can inject a fake without a DOM. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SyncRecallIndexOptions {
  /** Public API origin, e.g. `https://api.recallradar.example`. */
  apiBaseUrl?: string | undefined;
  fetchImpl?: FetchLike | undefined;
}

export type SyncRecallIndexResult =
  | { status: 'not-configured' }
  | { status: 'updated' | 'current'; version: string; total: number }
  | { status: 'offline'; cachedVersion: string | null };

interface ManifestShard {
  id: string;
  count: number;
}

interface IndexManifest {
  version: string;
  generatedAt?: string;
  total: number;
  shards: ManifestShard[];
}

/** Trim trailing slashes; an empty/absent URL means "not configured". */
function normalizeBaseUrl(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed === '' ? null : trimmed;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** Narrow untrusted manifest JSON; no schema library is shipped to the client. */
function parseManifest(value: unknown): IndexManifest | null {
  const record = asRecord(value);
  if (record === null) return null;

  const version = record['version'];
  const total = record['total'];
  const shards = record['shards'];
  if (typeof version !== 'string' || version === '') return null;
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) return null;
  if (!Array.isArray(shards)) return null;

  const parsedShards: ManifestShard[] = [];
  for (const shard of shards) {
    const shardRecord = asRecord(shard);
    if (shardRecord === null) return null;
    const id = shardRecord['id'];
    const count = shardRecord['count'];
    if (typeof id !== 'string' || id === '') return null;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
    parsedShards.push({ id, count });
  }

  const generatedAt = record['generatedAt'];
  return {
    version,
    total,
    shards: parsedShards,
    ...(typeof generatedAt === 'string' && generatedAt !== '' ? { generatedAt } : {}),
  };
}

async function fetchJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return (await response.json()) as unknown;
}

/**
 * Shards carry compact recalls: the matcher never needs dedupeKey, lotCodes or
 * updatedAt. Fill those index-only fields before validating against the core
 * `recallSchema`; every other field must be present and valid.
 */
function toRecall(value: unknown, fallbackUpdatedAt: string): Recall | null {
  const record = asRecord(value);
  if (record === null) return null;
  const id = record['id'];
  if (typeof id !== 'string' || id === '') return null;

  const updatedAt = record['updatedAt'];
  const candidate: Record<string, unknown> = {
    dedupeKey: id,
    lotCodes: [],
    updatedAt: typeof updatedAt === 'string' && updatedAt !== '' ? updatedAt : fallbackUpdatedAt,
    ...record,
  };
  const parsed = recallSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Fetch the manifest, compare versions, and (only when it changed) download and
 * validate every shard before atomically replacing the local index.
 */
export async function syncRecallIndex(
  options: SyncRecallIndexOptions = {},
): Promise<SyncRecallIndexResult> {
  const baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  if (baseUrl === null) return { status: 'not-configured' };

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const cached = await getIndexMeta();

  try {
    const manifest = parseManifest(await fetchJson(fetchImpl, `${baseUrl}/v1/index/manifest`));
    if (manifest === null) throw new Error('Malformed index manifest');

    if (cached?.version === manifest.version) {
      return { status: 'current', version: manifest.version, total: manifest.total };
    }

    const fallbackUpdatedAt = manifest.generatedAt ?? '1970-01-01T00:00:00.000Z';
    const recalls: Recall[] = [];
    const seen = new Set<string>();

    for (const shard of manifest.shards) {
      const payload = await fetchJson(
        fetchImpl,
        `${baseUrl}/v1/index/shards/${encodeURIComponent(shard.id)}`,
      );
      if (!Array.isArray(payload)) throw new Error(`Malformed shard ${shard.id}`);
      if (payload.length !== shard.count) throw new Error(`Shard ${shard.id} count mismatch`);

      for (const raw of payload) {
        const recall = toRecall(raw, fallbackUpdatedAt);
        if (recall === null) throw new Error(`Invalid recall in shard ${shard.id}`);
        if (seen.has(recall.id)) throw new Error(`Duplicate recall ${recall.id}`);
        seen.add(recall.id);
        recalls.push(recall);
      }
    }

    if (recalls.length !== manifest.total) throw new Error('Index total mismatch');

    await replaceRecallIndex(manifest.version, recalls, {
      fetchedAt: new Date().toISOString(),
      shardCount: manifest.shards.length,
    });

    return { status: 'updated', version: manifest.version, total: manifest.total };
  } catch {
    return { status: 'offline', cachedVersion: cached?.version ?? null };
  }
}

/**
 * API origin for a sync: the saved setting wins, then the build-time env.
 * An explicitly saved empty string means "not configured" (no env fallback).
 */
export async function resolveApiBaseUrl(): Promise<string | undefined> {
  const stored = await getSetting('apiBaseUrl');
  const fromEnv = import.meta.env['VITE_API_BASE_URL'];
  return stored ?? (typeof fromEnv === 'string' ? fromEnv : undefined);
}

/** One human-readable line for the result of a manual index sync. */
export function syncMessageFor(result: SyncRecallIndexResult): string {
  switch (result.status) {
    case 'not-configured':
      return 'Set an API URL in Settings first.';
    case 'offline':
      return 'Offline: keeping the cached index.';
    case 'current':
      return 'Index is already current.';
    case 'updated':
      return `Index updated (${result.total} recalls).`;
  }
}

/** Age of the stored index in milliseconds, or null when none was ever synced. */
export async function getIndexAge(now: number = Date.now()): Promise<number | null> {
  const meta = await getIndexMeta();
  if (meta === undefined) return null;
  const fetchedAt = Date.parse(meta.fetchedAt);
  if (Number.isNaN(fetchedAt)) return null;
  return Math.max(0, now - fetchedAt);
}

/** Human-readable age for the "last index synced" line. */
export function formatAge(ageMs: number | null): string {
  if (ageMs === null) return 'never';
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}
