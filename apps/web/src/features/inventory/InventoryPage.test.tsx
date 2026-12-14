import type { InventoryItem } from '@recallradar/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, listInventory, putInventoryItem } from '../../db/db';
import { resetDb } from '../../test/reset-db';
import { InventoryPage } from './InventoryPage';

const ITEM: InventoryItem = {
  id: 'item-1',
  label: 'Acme blender',
  brand: 'Acme',
  model: 'B-3000',
  category: 'consumer-product',
  identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
  createdAt: '2024-06-01T10:00:00.000Z',
};

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

beforeEach(async () => {
  await resetDb();
});

describe('InventoryPage', () => {
  it('shows the empty state and the never-synced index status', async () => {
    render(<InventoryPage />);
    expect(await screen.findByText('Your inventory is empty')).toBeInTheDocument();
    expect(await screen.findByText(/never synced/)).toBeInTheDocument();
  });

  it('adds a manual item locally without any fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: 'Add item' }));
    await user.click(screen.getByRole('tab', { name: 'Manual' }));

    await user.type(screen.getByLabelText('Brand'), 'Acme');
    await user.type(screen.getByLabelText('Model'), 'Blender 3000');
    await user.selectOptions(screen.getByLabelText('Category'), 'consumer-product');
    await user.type(screen.getByLabelText('GTIN / UPC'), '0123456789012');
    await user.type(screen.getByLabelText('Purchase date'), '2024-05-01');
    await user.click(screen.getByRole('button', { name: 'Add to inventory' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const stored = await listInventory();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      label: 'Acme Blender 3000',
      brand: 'Acme',
      model: 'Blender 3000',
      category: 'consumer-product',
      purchaseDate: '2024-05-01',
    });
    expect(stored[0]?.identifiers).toEqual([
      { kind: 'gtin', value: '0123456789012', source: 'structured' },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('adds a barcode item without fetching unless lookup is pressed', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: 'Add item' }));
    await user.type(screen.getByLabelText(/Barcode/), '0123456789012');
    await user.click(screen.getByRole('button', { name: 'Add to inventory' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const stored = await listInventory();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.label).toBe('Barcode 0123456789012');
    expect(stored[0]?.identifiers).toEqual([
      { kind: 'gtin', value: '0123456789012', source: 'structured' },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a denied camera without fetching anything', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect(): Promise<{ rawValue: string }[]> {
          return Promise.resolve([]);
        }
      },
    );
    const getUserMedia = vi
      .fn()
      .mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    const user = userEvent.setup();

    render(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: 'Add item' }));
    await user.click(screen.getByRole('button', { name: 'Scan with camera' }));

    expect(await screen.findByText('Permission denied')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    vi.unstubAllGlobals();
  });

  it('deletes an item after confirmation', async () => {
    await putInventoryItem(ITEM);
    const user = userEvent.setup();

    render(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: `Delete ${ITEM.label}` }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(screen.queryByText(ITEM.label)).not.toBeInTheDocument();
    });
    expect(await listInventory()).toEqual([]);
  });

  it('exports and re-imports the inventory', async () => {
    await putInventoryItem(ITEM);
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn((blob: Blob) => {
        blobs.push(blob);
        return 'blob:test';
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const user = userEvent.setup();

    render(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: 'Export JSON' }));
    await waitFor(() => {
      expect(blobs).toHaveLength(1);
    });
    expect(clickSpy).toHaveBeenCalled();
    const exported = await blobText(blobs[0] as Blob);

    await db.inventory.clear();
    await waitFor(() => {
      expect(screen.queryByText(ITEM.label)).not.toBeInTheDocument();
    });

    const file = new File([exported], 'inventory.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Import inventory JSON'), file);

    expect(await screen.findByText(/Imported 1 item/)).toBeInTheDocument();
    expect(await listInventory()).toEqual([ITEM]);
  });

  it('skips invalid items on import', async () => {
    const user = userEvent.setup();
    render(<InventoryPage />);
    await screen.findByText('Your inventory is empty');

    const text = JSON.stringify({ items: [ITEM, { id: 'broken' }] });
    await user.upload(
      screen.getByLabelText('Import inventory JSON'),
      new File([text], 'inventory.json', { type: 'application/json' }),
    );

    expect(await screen.findByText(/Imported 1 item, skipped 1 invalid/)).toBeInTheDocument();
    expect(await listInventory()).toEqual([ITEM]);
  });
});
