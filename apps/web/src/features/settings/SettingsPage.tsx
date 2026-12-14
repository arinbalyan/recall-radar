import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type FormEvent } from 'react';
import { db, getIndexMeta, getSetting, setSetting } from '../../db/db';
import {
  formatAge,
  resolveApiBaseUrl,
  syncMessageFor,
  syncRecallIndex,
} from '../../lib/index-sync';

const PRIVACY_DOC_URL =
  'https://github.com/arinbalyan/recall-radar/blob/main/docs/privacy.md';

const INPUT_CLASS =
  'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200';
const LABEL_CLASS = 'block text-sm font-medium text-slate-700';
const PRIMARY_BUTTON =
  'rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BUTTON =
  'rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Settings: the public API origin, manual index sync status and local-data
 * controls. Everything here is local except the explicit index sync.
 */
export function SettingsPage() {
  const storedApiBaseUrl = useLiveQuery(async () => (await getSetting('apiBaseUrl')) ?? '', []);
  const meta = useLiveQuery(async () => (await getIndexMeta()) ?? null, []);

  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearMessage, setClearMessage] = useState<string | null>(null);

  useEffect(() => {
    if (storedApiBaseUrl !== undefined) setApiBaseUrl(storedApiBaseUrl);
  }, [storedApiBaseUrl]);

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const value = apiBaseUrl.trim();
    await setSetting('apiBaseUrl', value);
    setSavedMessage(
      value === ''
        ? 'API URL cleared. The app will not sync until you set one.'
        : 'API URL saved.',
    );
  }

  async function handleSync(): Promise<void> {
    setSyncing(true);
    setSyncMessage(null);
    try {
      setSyncMessage(syncMessageFor(await syncRecallIndex({ apiBaseUrl: await resolveApiBaseUrl() })));
    } finally {
      setSyncing(false);
    }
  }

  async function handleClear(): Promise<void> {
    await db.transaction('rw', db.inventory, db.recalls, db.indexMeta, db.settings, async () => {
      await db.inventory.clear();
      await db.recalls.clear();
      await db.indexMeta.clear();
      await db.settings.clear();
    });
    setConfirmingClear(false);
    setSavedMessage(null);
    setSyncMessage(null);
    setClearMessage('All local data cleared.');
  }

  const indexAge =
    meta !== null && meta !== undefined && !Number.isNaN(Date.parse(meta.fetchedAt))
      ? Math.max(0, Date.now() - Date.parse(meta.fetchedAt))
      : null;

  return (
    <section className="space-y-4">
      <form
        onSubmit={(event) => void handleSave(event)}
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h2 className="text-lg font-medium text-slate-900">Recall API</h2>
        <p className="mt-0.5 text-sm text-slate-600">
          Public index origin, for example <code>https://api.recallradar.example</code>. Leave
          it empty if you have not deployed an API.
        </p>
        <label htmlFor="api-base-url" className={`${LABEL_CLASS} mt-3`}>
          API base URL
        </label>
        <input
          id="api-base-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://api.recallradar.example"
          value={apiBaseUrl}
          onChange={(event) => {
            setApiBaseUrl(event.target.value);
            setSavedMessage(null);
          }}
          className={INPUT_CLASS}
        />
        <p className="mt-1 text-xs text-slate-500">
          {apiBaseUrl.trim() === '' ? 'Not configured.' : 'Used only for the public recall index.'}
        </p>
        <button type="submit" className={`${PRIMARY_BUTTON} mt-3`}>
          Save API URL
        </button>
        {savedMessage !== null ? (
          <p role="status" className="mt-2 text-xs text-slate-600">
            {savedMessage}
          </p>
        ) : null}
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium text-slate-900">Recall index</h2>
            <p className="text-sm text-slate-600">
              {meta === undefined
                ? 'Loading…'
                : meta === null
                  ? 'Never synced.'
                  : `Synced ${formatAge(indexAge)} · version ${meta.version}`}
            </p>
            <p className="text-xs text-slate-500">
              {meta !== null && meta !== undefined
                ? `${meta.total} recall${meta.total === 1 ? '' : 's'} · ${meta.shardCount} shard${meta.shardCount === 1 ? '' : 's'} · fetched ${meta.fetchedAt}`
                : 'No recall index is stored on this device.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className={SECONDARY_BUTTON}
          >
            {syncing ? 'Syncing…' : 'Sync recall index'}
          </button>
        </div>
        {syncMessage !== null ? (
          <p role="status" className="mt-2 text-xs text-slate-600">
            {syncMessage}
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-medium text-slate-900">Local data</h2>
        <p className="mt-0.5 text-sm text-slate-600">
          Your inventory, cached recall index and settings live only in this browser.
          Clearing them cannot be undone, and RecallRadar cannot restore them for you.
        </p>
        {confirmingClear ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-slate-800">
              Delete all local data on this device?
            </p>
            <button
              type="button"
              onClick={() => void handleClear()}
              className="rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-500"
            >
              Confirm clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmingClear(false)}
              className={SECONDARY_BUTTON}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingClear(true)}
            className={`${SECONDARY_BUTTON} mt-3`}
          >
            Clear all local data
          </button>
        )}
        {clearMessage !== null ? (
          <p role="status" className="mt-2 text-xs text-slate-600">
            {clearMessage}
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-medium text-slate-900">Privacy</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>Your inventory never leaves this device; there are no accounts or telemetry.</li>
          <li>
            Adding, editing or deleting an item makes no network request. Only an index sync
            or an explicit product lookup may leave the device.
          </li>
          <li>The public recall index request carries no inventory data.</li>
        </ul>
        <a
          href={PRIVACY_DOC_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block text-sm font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
        >
          Read the full privacy model (docs/privacy.md)
        </a>
      </div>
    </section>
  );
}
