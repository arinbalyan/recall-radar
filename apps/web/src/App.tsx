export function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">RecallRadar</h1>
        <p className="text-slate-600">Know what you own, know what&apos;s been recalled.</p>
      </header>
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-medium">Your inventory is empty</h2>
        <p className="mt-1 text-sm text-slate-600">
          Add a product by barcode, VIN, or brand and model. Everything stays on this device.
        </p>
      </section>
    </main>
  );
}
