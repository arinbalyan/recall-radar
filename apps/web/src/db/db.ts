import type { InventoryItem, Recall, SourceId } from '@recallradar/core';
import Dexie, { type EntityTable } from 'dexie';

/**
 * Local-first storage for the web app.
 *
 * Everything in this database lives in the user's browser (IndexedDB). The
 * inventory is never sent anywhere; the recall index is a read-only copy of the
 * public API data so matching works offline.
 */

/** The single index metadata row, keyed by the literal `'index'`. */
export interface IndexMeta {
  key: 'index';
  version: string;
  fetchedAt: string;
  shardCount: number;
  total: number;
}

/** A miscellaneous key/value setting (API base URL, preferences, ...). */
export interface SettingRow {
  key: string;
  value: string;
}

/**
 * A canonical recall as stored locally.
 *
 * `sourceIds` is derived from `sources[]` at write time: Dexie cannot index an
 * array of objects, so this flat array is what the `*sourceIds` multi-entry
 * index points at. The recall fields themselves are untouched.
 */
export type StoredRecall = Recall & { sourceIds: SourceId[] };

function toStoredRecall(recall: Recall): StoredRecall {
  return {
    ...recall,
    sourceIds: [...new Set(recall.sources.map((source) => source.source))],
  };
}

export const db = new Dexie('recallradar') as Dexie & {
  inventory: EntityTable<InventoryItem, 'id'>;
  recalls: EntityTable<StoredRecall, 'id'>;
  indexMeta: EntityTable<IndexMeta, 'key'>;
  settings: EntityTable<SettingRow, 'key'>;
};

db.version(1).stores({
  inventory: 'id, brand, model, category',
  recalls: 'id, severity, category, recalledAt, *sourceIds',
  indexMeta: 'key',
  settings: 'key',
});

/** All inventory items, newest first. */
export async function listInventory(): Promise<InventoryItem[]> {
  const items = await db.inventory.toArray();
  return items.sort((a, b) => {
    const byDate = b.createdAt.localeCompare(a.createdAt);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}

/** Insert or replace one inventory item. Purely local; no network I/O. */
export async function putInventoryItem(item: InventoryItem): Promise<void> {
  await db.inventory.put(item);
}

/** Delete one inventory item by id. */
export async function deleteInventoryItem(id: string): Promise<void> {
  await db.inventory.delete(id);
}

export interface ReplaceRecallIndexOptions {
  /** ISO timestamp of the download; defaults to now. */
  fetchedAt?: string;
  /** Number of shards the index was assembled from. */
  shardCount?: number;
}

/**
 * Atomically replace the local recall index and its metadata.
 *
 * One transaction clears the old recalls, writes the new ones and updates the
 * meta row, so a crash or a quota error can never leave a half-written index.
 */
export async function replaceRecallIndex(
  version: string,
  recalls: readonly Recall[],
  options: ReplaceRecallIndexOptions = {},
): Promise<IndexMeta> {
  const meta: IndexMeta = {
    key: 'index',
    version,
    fetchedAt: options.fetchedAt ?? new Date().toISOString(),
    shardCount: options.shardCount ?? 1,
    total: recalls.length,
  };

  await db.transaction('rw', db.recalls, db.indexMeta, async () => {
    await db.recalls.clear();
    if (recalls.length > 0) await db.recalls.bulkPut(recalls.map(toStoredRecall));
    await db.indexMeta.put(meta);
  });

  return meta;
}

/** Stored recalls, for the matcher. */
export async function listRecalls(): Promise<StoredRecall[]> {
  return db.recalls.toArray();
}

/** Current index metadata, or undefined when no index was ever downloaded. */
export async function getIndexMeta(): Promise<IndexMeta | undefined> {
  return db.indexMeta.get('index');
}

/** Read one setting; undefined when it was never set. */
export async function getSetting(key: string): Promise<string | undefined> {
  const row = await db.settings.get(key);
  return row?.value;
}

/** Write one setting. */
export async function setSetting(key: string, value: string): Promise<void> {
  await db.settings.put({ key, value });
}
