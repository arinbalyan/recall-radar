import { inventoryItemSchema, type InventoryItem } from '@recallradar/core';

/** Export/import format for the local inventory. Versioned so it can evolve. */
export interface InventoryExport {
  app: 'recallradar';
  version: number;
  exportedAt: string;
  items: InventoryItem[];
}

export interface InventoryImportResult {
  items: InventoryItem[];
  skipped: number;
}

export const INVENTORY_EXPORT_VERSION = 1;

/** Serialize the inventory as pretty JSON; never includes anything but items. */
export function inventoryToJson(items: readonly InventoryItem[], now = new Date()): string {
  const payload: InventoryExport = {
    app: 'recallradar',
    version: INVENTORY_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    items: [...items],
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Parse an export file. Accepts both `{ items: [...] }` and a bare array, and
 * validates every item with the core `inventoryItemSchema`; invalid entries are
 * counted and skipped instead of failing the whole import.
 */
export function inventoryFromJson(text: string): InventoryImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error('That file is not valid JSON.');
  }

  const candidates = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed['items'])
      ? parsed['items']
      : null;
  if (candidates === null) {
    throw new Error('Expected an inventory export with an items array.');
  }

  const items: InventoryItem[] = [];
  let skipped = 0;
  for (const candidate of candidates) {
    const result = inventoryItemSchema.safeParse(candidate);
    if (result.success) items.push(result.data);
    else skipped += 1;
  }
  return { items, skipped };
}

/** Trigger a client-side download of a JSON file. */
export function downloadJson(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Read a File as text, falling back to FileReader where `text()` is missing. */
export function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Could not read that file.'));
    reader.readAsText(file);
  });
}
