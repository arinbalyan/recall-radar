import { useState } from 'react';
import { InventoryPage } from './features/inventory/InventoryPage';

type Tab = 'inventory' | 'matches' | 'settings';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'inventory', label: 'Inventory' },
  { id: 'matches', label: 'Matches' },
  { id: 'settings', label: 'Settings' },
];

function Placeholder({ title, body }: { title: string; body: string }) {
  return (
    <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <h2 className="text-lg font-medium text-slate-900">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">{body}</p>
    </section>
  );
}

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
          <Placeholder
            title="Matches"
            body="Once you add items and sync the recall index, matches with official notices appear here."
          />
        ) : null}
        {tab === 'settings' ? (
          <Placeholder
            title="Settings"
            body="API URL, index controls and data management will live here."
          />
        ) : null}
      </main>
    </div>
  );
}
