import type { InventoryItem, Recall } from '@recallradar/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { putInventoryItem, replaceRecallIndex } from '../../db/db';
import { resetDb } from '../../test/reset-db';
import { MatchesPage } from './MatchesPage';

function makeItem(id: string, overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id,
    label: 'Acme blender',
    category: 'consumer-product',
    identifiers: [],
    createdAt: '2024-06-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeRecall(id: string, overrides: Partial<Recall> = {}): Recall {
  return {
    id,
    dedupeKey: `dedupe-${id}`,
    title: 'Acme blender recall',
    productName: 'Acme blender',
    category: 'consumer-product',
    severity: 'medium',
    recalledAt: '2024-06-01',
    identifiers: [],
    lotCodes: [],
    sources: [],
    updatedAt: '2024-06-02T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(async () => {
  await resetDb();
});

describe('MatchesPage empty states', () => {
  it('offers an index sync action when no recall index exists', async () => {
    render(<MatchesPage />);
    expect(await screen.findByText('No recall index yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync recall index' })).toBeInTheDocument();
  });

  it('points to the inventory tab when the index exists but inventory is empty', async () => {
    await replaceRecallIndex('index-1', []);
    const onGoToInventory = vi.fn();
    const user = userEvent.setup();

    render(<MatchesPage onGoToInventory={onGoToInventory} />);
    expect(await screen.findByText('No inventory yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to Inventory' }));
    expect(onGoToInventory).toHaveBeenCalledTimes(1);
  });
});

describe('MatchesPage tiers', () => {
  it('renders an exact identifier match with its reason', async () => {
    await putInventoryItem(
      makeItem('item-1', {
        identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
      }),
    );
    await replaceRecallIndex('index-1', [
      makeRecall('recall-0', {
        identifiers: [{ kind: 'gtin', value: '0123456789012', source: 'structured' }],
        sources: [
          { source: 'cpsc', sourceId: 'cpsc-1', sourceUrl: 'https://example.test/cpsc-1' },
          { source: 'openfda', sourceId: 'fda-1', sourceUrl: 'https://example.test/fda-1' },
          { source: 'nhtsa', sourceId: 'no-url' },
        ],
        lotCodes: ['LOT-42'],
      }),
    ]);

    render(<MatchesPage />);

    const card = await screen.findByTestId('match-item-1-recall-0');
    expect(within(card).getByText('Exact match')).toBeInTheDocument();
    expect(within(card).getByText('exact GTIN match')).toBeInTheDocument();
    expect(card).toHaveAttribute('role', 'alert');
    expect(
      within(card).getByRole('link', { name: 'Official notice (CPSC)' }),
    ).toHaveAttribute('href', 'https://example.test/cpsc-1');
    expect(
      within(card).getByRole('link', { name: 'Official notice (OPENFDA)' }),
    ).toHaveAttribute('href', 'https://example.test/fda-1');
    expect(within(card).queryByRole('link', { name: /NHTSA/ })).not.toBeInTheDocument();
    expect(
      within(card).getByText('Check the official notice for lot codes.'),
    ).toBeInTheDocument();
  });

  it('renders a strong brand and model match with its reasons', async () => {
    await putInventoryItem(makeItem('item-1', { brand: 'Acme', model: 'B-3000' }));
    await replaceRecallIndex('index-1', [
      makeRecall('recall-1', { brand: 'Acme', model: 'B-3000' }),
    ]);

    render(<MatchesPage />);

    const card = await screen.findByTestId('match-item-1-recall-1');
    expect(within(card).getByText('Strong match')).toBeInTheDocument();
    expect(within(card).getByText('brand matches')).toBeInTheDocument();
    expect(within(card).getByText('model matches')).toBeInTheDocument();
    expect(card).toHaveAttribute('role', 'alert');
  });

  it('renders a possible match neutrally, even when the source severity is critical', async () => {
    await putInventoryItem(makeItem('item-1', { brand: 'Acme', model: 'B-3000 Plus' }));
    await replaceRecallIndex('index-1', [
      makeRecall('recall-2', {
        brand: 'Acme',
        model: 'B-3000',
        severity: 'critical',
      }),
    ]);

    render(<MatchesPage />);

    const card = await screen.findByTestId('match-item-1-recall-2');
    expect(within(card).getByText('Possible match - confirm')).toBeInTheDocument();
    expect(within(card).getByText('model token overlap: 3000')).toBeInTheDocument();
    expect(within(card).getByText('Severity: critical')).toBeInTheDocument();
    expect(card).not.toHaveAttribute('role');
    expect(card.className).not.toMatch(/red/);
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides search-only matches until the explicit search action', async () => {
    await putInventoryItem(
      makeItem('item-1', { brand: 'Acme', model: 'B-3000', label: 'Acme kitchen blender' }),
    );
    await replaceRecallIndex('index-1', [
      makeRecall('recall-3', {
        title: 'Kitchen blender recall',
        productName: 'Kitchen blender',
        brand: 'Other',
        model: 'X-100',
      }),
    ]);
    const user = userEvent.setup();

    render(<MatchesPage />);

    expect(await screen.findByText(/No matching recall found/)).toBeInTheDocument();
    expect(screen.queryByText('Search only')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Search all recalls' }));

    const card = await screen.findByTestId('match-item-1-recall-3');
    expect(within(card).getByText('Search only')).toBeInTheDocument();
    expect(within(card).getByText('description similarity 0.29')).toBeInTheDocument();
    expect(card).not.toHaveAttribute('role');
    expect(screen.getByRole('button', { name: 'Hide search-only matches' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
