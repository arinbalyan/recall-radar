import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type ChangeEvent } from 'react';
import {
  deleteInventoryItem,
  getIndexMeta,
  getSetting,
  listInventory,
  putInventoryItem,
} from '../../db/db';
import { formatAge, syncRecallIndex } from '../../lib/index-sync';
import { AddItemDialog } from './AddItemDialog';
import {
  downloadJson,
  inventoryFromJson,
  inventoryToJson,
  readFileText,
} from './inventory-transfer';

function syncMessageFor(result: Awaited<ReturnType<typeof syncRecallIndex>>): string {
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

/**
 * The inventory screen: a local list, add/delete, JSON export/import and the
 * recall-index status. Every action here is local except the explicit sync.
 */
export function InventoryPage() {
  const items = useLiveQuery(() => listInventory(), []);
  const meta = useLiveQuery(async () => (await getIndexMeta()) ?? null, []);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function handleDelete(id: string): Promise<void> {
    await deleteInventoryItem(id);
    setPendingDeleteId(null);
  }

  async function handleExport(): Promise<void> {
    const all = await listInventory();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJson(`recallradar-inventory-${stamp}.json`, inventoryToJson(all));
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    try {
      const { items: imported, skipped } = inventoryFromJson(await readFileText(file));
      for (const item of imported) await putInventoryItem(item);
      const skippedNote = skipped > 0 ? `, skipped ${skipped} invalid` : '';
      setMessage(
        `Imported ${imported.length} item${imported.length === 1 ? '' : 's'}${skippedNote}.`,
      );
    } catch (importFailure) {
      setMessage(importFailure instanceof Error ? importFailure.message : 'Import failed.');
    }
  }

  async function handleSync(): Promise<void> {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const stored = await getSetting('apiBaseUrl');
      const fromEnv = import.meta.env['VITE_API_BASE_URL'];
      const apiBaseUrl = stored ?? (typeof fromEnv === 'string' ? fromEnv : undefined);
      setSyncMessage(syncMessageFor(await syncRecallIndex({ apiBaseUrl })));
    } finally {
      setSyncing(false);
    }
  }

  const indexAge =
    meta !== null && meta !== undefined && !Number.isNaN(Date.parse(meta.fetchedAt))
      ? Math.max(0, Date.now() - Date.parse(meta.fetchedAt))
      : null;

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-slate-900">
              Recall index:{' '}
              {meta === undefined
                ? 'loading…'
                : meta === null
                  ? 'never synced'
                  : `synced ${formatAge(indexAge)}`}
            </p>
            <p className="text-xs text-slate-500">
              {meta !== null && meta !== undefined
                ? `${meta.total} recalls · ${meta.shardCount} shard${meta.shardCount === 1 ? '' : 's'} · ${meta.version}`
                : 'Download the public recall index to match your items offline.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        {syncMessage !== null ? <p className="mt-2 text-xs text-slate-600">{syncMessage}</p> : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Add item
        </button>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Export JSON
        </button>
        <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
          Import JSON
          <input
            type="file"
            accept="application/json,.json"
            onChange={(event) => void handleImport(event)}
            className="sr-only"
            aria-label="Import inventory JSON"
          />
        </label>
      </div>

      {message !== null ? (
        <p role="status" className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
          {message}
        </p>
      ) : null}

      {items === undefined ? (
        <p className="text-sm text-slate-500">Loading your inventory…</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-lg font-medium text-slate-900">Your inventory is empty</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
            Add a product by barcode, VIN, or brand and model. Everything stays on this device.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{item.label}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                    {[item.brand, item.model]
                      .filter((part) => part !== undefined && part !== '')
                      .join(' · ')}
                    {item.category !== undefined ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600">
                        {item.category.replace('-', ' ')}
                      </span>
                    ) : null}
                    {item.purchaseDate !== undefined ? (
                      <span className="text-xs text-slate-500">bought {item.purchaseDate}</span>
                    ) : null}
                  </p>
                  {item.identifiers.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-1">
                      {item.identifiers.map((identifier) => (
                        <li
                          key={`${identifier.kind}:${identifier.value}`}
                          className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600"
                        >
                          {identifier.kind.toUpperCase()} {identifier.value}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {pendingDeleteId === item.id ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="rounded-lg bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-500"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(null)}
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPendingDeleteId(item.id)}
                    aria-label={`Delete ${item.label}`}
                    className="shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialogOpen ? <AddItemDialog onClose={() => setDialogOpen(false)} /> : null}
    </section>
  );
}
