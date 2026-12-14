import {
  buildMatchIndex,
  matchItem,
  type InventoryItem,
  type Match,
  type MatchTier,
  type Recall,
  type RecallSourceRef,
  type Severity,
} from '@recallradar/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { getIndexMeta, listInventory, listRecalls } from '../../db/db';
import {
  resolveApiBaseUrl,
  syncMessageFor,
  syncRecallIndex,
} from '../../lib/index-sync';

export interface MatchesPageProps {
  /** Switch to the inventory tab from the no-inventory empty state. */
  onGoToInventory?: (() => void) | undefined;
}

const TIER_LABELS: Record<MatchTier, string> = {
  0: 'Exact match',
  1: 'Strong match',
  2: 'Possible match - confirm',
  3: 'Search only',
};

const BADGE_BASE =
  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset';

/**
 * Tier 0/1 are the only alerting tiers, so they carry the warm colors. Tier 2
 * is a lead the user must confirm and stays neutral on purpose; Tier 3 is
 * search-only and stays neutral and dashed.
 */
function tierBadgeClass(tier: MatchTier): string {
  switch (tier) {
    case 0:
      return `${BADGE_BASE} bg-red-50 text-red-700 ring-red-200`;
    case 1:
      return `${BADGE_BASE} bg-amber-50 text-amber-800 ring-amber-200`;
    case 2:
      return `${BADGE_BASE} bg-slate-100 text-slate-700 ring-slate-200`;
    case 3:
      return `${BADGE_BASE} bg-white text-slate-500 ring-slate-300`;
  }
}

function cardClass(tier: MatchTier): string {
  const base = 'rounded-xl border bg-white p-4 shadow-sm';
  switch (tier) {
    case 0:
      return `${base} border-red-200`;
    case 1:
      return `${base} border-amber-200`;
    case 2:
      return `${base} border-slate-200`;
    case 3:
      return `${base} border-dashed border-slate-300`;
  }
}

/**
 * Severity keeps its own color only on alerting cards. On Tier 2/3 it is plain
 * slate: a possible match must never look like an alert, whatever the source
 * severity says.
 */
function severityBadgeClass(severity: Severity, alerting: boolean): string {
  const base = `${BADGE_BASE} bg-slate-100 text-slate-700 ring-slate-200`;
  if (!alerting) return base;
  switch (severity) {
    case 'critical':
      return `${BADGE_BASE} bg-red-100 text-red-800 ring-red-200`;
    case 'high':
      return `${BADGE_BASE} bg-orange-100 text-orange-800 ring-orange-200`;
    case 'medium':
      return `${BADGE_BASE} bg-amber-100 text-amber-800 ring-amber-200`;
    case 'low':
      return base;
  }
}

function noticeLinks(recall: Recall): (RecallSourceRef & { sourceUrl: string })[] {
  return recall.sources.filter(
    (source): source is RecallSourceRef & { sourceUrl: string } =>
      source.sourceUrl !== undefined && source.sourceUrl !== '',
  );
}

function MatchCard({
  itemLabel,
  match,
  recall,
}: {
  itemLabel: string;
  match: Match;
  recall: Recall;
}) {
  const alerting = match.autoAlert;
  const links = noticeLinks(recall);

  return (
    <li>
      <article
        data-testid={`match-${match.itemId}-${match.recallId}`}
        data-tier={match.tier}
        role={alerting ? 'alert' : undefined}
        className={cardClass(match.tier)}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className={tierBadgeClass(match.tier)}>{TIER_LABELS[match.tier]}</span>
          <span className={severityBadgeClass(recall.severity, alerting)}>
            Severity: {recall.severity}
          </span>
          <time dateTime={recall.recalledAt} className="text-xs text-slate-500">
            Recalled {recall.recalledAt}
          </time>
        </div>

        <p className="mt-2 text-xs font-medium uppercase tracking-wide text-slate-500">
          {itemLabel}
        </p>
        <h3 className="mt-0.5 font-medium text-slate-900">{recall.title}</h3>
        <p className="text-sm text-slate-600">
          {recall.productName}
          {recall.brand !== undefined && recall.brand !== '' ? ` · ${recall.brand}` : ''}
          {recall.model !== undefined && recall.model !== '' ? ` · ${recall.model}` : ''}
        </p>

        {recall.hazard !== undefined && recall.hazard !== '' ? (
          <p className="mt-2 text-sm text-slate-700">
            <span className="font-medium">Hazard:</span> {recall.hazard}
          </p>
        ) : null}
        {recall.remedy !== undefined && recall.remedy !== '' ? (
          <p className="mt-1 text-sm text-slate-700">
            <span className="font-medium">Remedy:</span> {recall.remedy}
          </p>
        ) : null}

        <div className="mt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Why this matched
          </h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {match.reasons.map((reason, index) => (
              <li key={`${reason}-${index}`}>{reason}</li>
            ))}
          </ul>
        </div>

        {recall.lotCodes.length > 0 ? (
          <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Check the official notice for lot codes.
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2">
          {links.length > 0 ? (
            links.map((source) => (
              <a
                key={`${source.source}-${source.sourceId}`}
                href={source.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 underline-offset-2 hover:bg-slate-50 hover:underline"
              >
                Official notice ({source.source.toUpperCase()})
              </a>
            ))
          ) : (
            <p className="text-xs text-slate-500">
              No official notice link was published for this recall.
            </p>
          )}
        </div>
      </article>
    </li>
  );
}

/**
 * Match list for every inventory item, grouped per item and ranked by tier then
 * severity. Tier 3 is search-only: it appears for an item only after the user
 * presses "Search all recalls" for that item.
 */
export function MatchesPage({ onGoToInventory }: MatchesPageProps) {
  const items = useLiveQuery(() => listInventory(), []);
  const recalls = useLiveQuery(() => listRecalls(), []);
  const meta = useLiveQuery(async () => (await getIndexMeta()) ?? null, []);

  const [searchedItemIds, setSearchedItemIds] = useState<ReadonlySet<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // The index is built once per recall set, never per item.
  const index = useMemo(
    () => (recalls === undefined ? null : buildMatchIndex(recalls)),
    [recalls],
  );

  const groups = useMemo(() => {
    if (items === undefined || index === null) return [];
    return items.map((item: InventoryItem) => ({
      item,
      matches: matchItem(item, index, searchedItemIds.has(item.id) ? { includeWeak: true } : {}),
    }));
  }, [items, index, searchedItemIds]);

  async function handleSync(): Promise<void> {
    setSyncing(true);
    setSyncMessage(null);
    try {
      setSyncMessage(syncMessageFor(await syncRecallIndex({ apiBaseUrl: await resolveApiBaseUrl() })));
    } finally {
      setSyncing(false);
    }
  }

  function toggleSearch(itemId: string): void {
    setSearchedItemIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  if (items === undefined || recalls === undefined || meta === undefined) {
    return <p className="text-sm text-slate-500">Loading your matches…</p>;
  }

  if (meta === null) {
    return (
      <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <h2 className="text-lg font-medium text-slate-900">No recall index yet</h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
          Download the public recall index once and your items can be checked against it
          offline from then on.
        </p>
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing}
          className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {syncing ? 'Syncing…' : 'Sync recall index'}
        </button>
        {syncMessage !== null ? (
          <p role="status" className="mt-2 text-xs text-slate-600">
            {syncMessage}
          </p>
        ) : null}
      </section>
    );
  }

  if (items.length === 0) {
    return (
      <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <h2 className="text-lg font-medium text-slate-900">No inventory yet</h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
          Add something you own on the Inventory tab and its matches will appear here.
        </p>
        {onGoToInventory !== undefined ? (
          <button
            type="button"
            onClick={onGoToInventory}
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
          >
            Go to Inventory
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <section className="space-y-6">
      <p className="text-xs text-slate-500">
        Checked against {meta.total} recall{meta.total === 1 ? '' : 's'} in the local index
        {meta.version !== '' ? ` (${meta.version})` : ''}. RecallRadar is not a safety
        authority: always read the official notice.
      </p>

      {groups.map(({ item, matches }) => {
        const searching = searchedItemIds.has(item.id);
        return (
          <div key={item.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-medium text-slate-900">{item.label}</h2>
                <p className="text-sm text-slate-600">
                  {[item.brand, item.model]
                    .filter((part) => part !== undefined && part !== '')
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                aria-pressed={searching}
                onClick={() => toggleSearch(item.id)}
                className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {searching ? 'Hide search-only matches' : 'Search all recalls'}
              </button>
            </div>

            {matches.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
                No matching recall found in the current index. That does not mean the item
                is safe; the index may be incomplete.
              </p>
            ) : (
              <ul className="space-y-3">
                {matches.map((match) => {
                  const recall = index?.byId.get(match.recallId);
                  if (recall === undefined) return null;
                  return (
                    <MatchCard
                      key={`${match.itemId}-${match.recallId}`}
                      itemLabel={item.label}
                      match={match}
                      recall={recall}
                    />
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
