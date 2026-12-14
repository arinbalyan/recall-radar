import { useState } from 'react';
import { InventoryPage } from './features/inventory/InventoryPage';
import { MatchesPage } from './features/matches/MatchesPage';
import { SettingsPage } from './features/settings/SettingsPage';

type Tab = 'inventory' | 'matches' | 'settings';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'inventory', label: 'Inventory' },
  { id: 'matches', label: 'Matches' },
  { id: 'settings', label: 'Settings' },
];

export function App() {
  const [tab, setTab] = useState<Tab>('inventory');

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col">
      <header className="px-4 pt-6 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight">RecallRadar</h1>
        <p className="text-slate-600">Know what you own, know what&apos;s been recalled.</p>
      </header>

      <nav
        aria-label="Main"
        className="sticky top-0 z-10 mt-4 border-b border-slate-200 bg-slate-50/95 px-2 backdrop-blur sm:px-4"
      >
        <div className="flex gap-1">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-current={tab === entry.id ? 'page' : undefined}
              className={`flex-1 rounded-t-lg px-3 py-2.5 text-sm font-medium transition-colors sm:flex-none sm:px-5 ${
                tab === entry.id
                  ? 'border-b-2 border-slate-900 text-slate-900'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </nav>

      <main className="flex-1 px-4 py-4 sm:px-6">
        {tab === 'inventory' ? <InventoryPage /> : null}
        {tab === 'matches' ? (
          <MatchesPage onGoToInventory={() => setTab('inventory')} />
        ) : null}
        {tab === 'settings' ? <SettingsPage /> : null}
      </main>
    </div>
  );
}
