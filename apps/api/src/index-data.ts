import type { Identifier, ProductCategory, Recall, RecallSourceRef, Severity } from '@recallradar/core';

/**
 * Sharded offline index (design D6).
 *
 * The index is a pure projection of the canonical recall list: recalls are
 * sorted by id, chunked, and the manifest version is an FNV-1a hash of every
 * `id:updatedAt` pair. Shard ids embed the version, so a shard URL is immutable
 * and can be cached forever while a new version simply publishes new ids.
 */

/** Records per shard. Small enough for a phone, few enough requests to matter. */
export const SHARD_SIZE = 500;

/** The fields the client matcher needs; keeps shards small. */
export interface CompactRecall {
  id: string;
  title: string;
  productName: string;
  brand?: string;
  model?: string;
  category: ProductCategory;
  severity: Severity;
  identifiers: Identifier[];
  recalledAt: string;
  sources: RecallSourceRef[];
}

export interface ManifestShard {
  id: string;
  count: number;
}

/** `GET /v1/index/manifest` body. */
export interface IndexManifest {
  version: string;
  generatedAt: string;
  total: number;
  shardSize: number;
  shards: ManifestShard[];
}

export interface BuiltIndex {
  manifest: IndexManifest;
  shards: Map<string, CompactRecall[]>;
}

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit over UTF-8 bytes, as 16 lowercase hex characters. */
export function fnv1a64(value: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, '0');
}

function compareIds(a: Recall, b: Recall): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Deterministic index version: a hash of the sorted `id:updatedAt` pairs.
 * Same corpus, same version on every platform and run.
 */
export function indexVersion(recalls: readonly Recall[]): string {
  const material = [...recalls]
    .sort(compareIds)
    .map((recall) => `${recall.id}:${recall.updatedAt}`)
    .join('\n');
  return `idx_${fnv1a64(material)}`;
}

function latestUpdatedAt(recalls: readonly Recall[]): string {
  let latest = '';
  for (const recall of recalls) {
    if (recall.updatedAt > latest) latest = recall.updatedAt;
  }
  return latest === '' ? '1970-01-01T00:00:00.000Z' : latest;
}

/** Drop fields the matcher never reads. */
export function compactRecall(recall: Recall): CompactRecall {
  return {
    id: recall.id,
    title: recall.title,
    productName: recall.productName,
    category: recall.category,
    severity: recall.severity,
    identifiers: recall.identifiers,
    recalledAt: recall.recalledAt,
    sources: recall.sources,
    ...(recall.brand !== undefined ? { brand: recall.brand } : {}),
    ...(recall.model !== undefined ? { model: recall.model } : {}),
  };
}

/** Build the manifest and every shard from the canonical recall list. */
export function buildIndex(recalls: readonly Recall[], shardSize = SHARD_SIZE): BuiltIndex {
  const sorted = [...recalls].sort(compareIds);
  const version = indexVersion(sorted);
  const shards = new Map<string, CompactRecall[]>();
  const manifestShards: ManifestShard[] = [];

  for (let offset = 0, index = 0; offset < sorted.length; offset += shardSize, index += 1) {
    const id = `${version}-${index}`;
    const chunk = sorted.slice(offset, offset + shardSize).map(compactRecall);
    shards.set(id, chunk);
    manifestShards.push({ id, count: chunk.length });
  }

  return {
    manifest: {
      version,
      generatedAt: latestUpdatedAt(sorted),
      total: sorted.length,
      shardSize,
      shards: manifestShards,
    },
    shards,
  };
}
