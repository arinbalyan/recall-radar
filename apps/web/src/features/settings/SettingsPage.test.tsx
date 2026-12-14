import type { InventoryItem } from '@recallradar/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  getSetting,
  listInventory,
  putInventoryItem,
  replaceRecallIndex,
  setSetting,
} from '../../db/db';
import { resetDb } from '../../test/reset-db';
import { SettingsPage } from './SettingsPage';

const ITEM: InventoryItem = {
  id: 'item-1',
  label: 'Acme blender',
  identifiers: [],
  createdAt: '2024-06-01T10:00:00.000Z',
};

beforeEach(async () => {
  await resetDb();
});

describe('SettingsPage', () => {
  it('saves the API base URL locally', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />);

    const input = await screen.findByLabelText('API base URL');
    expect(input).toHaveValue('');
    await user.type(input, 'https://api.example.test');
    await user.click(screen.getByRole('button', { name: 'Save API URL' }));

    await waitFor(async () => {
      expect(await getSetting('apiBaseUrl')).toBe('https://api.example.test');
    });
    expect(await screen.findByText('API URL saved.')).toBeInTheDocument();
  });

  it('shows the index version and age', async () => {
    const fetchedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    await replaceRecallIndex('index-42', [], { fetchedAt, shardCount: 2 });

    render(<SettingsPage />);

    expect(await screen.findByText(/version index-42/)).toBeInTheDocument();
    expect(screen.getByText(/Synced 2 h ago/)).toBeInTheDocument();
    expect(screen.getByText(/2 shards/)).toBeInTheDocument();
  });

  it('clears local data only after confirmation', async () => {
    await putInventoryItem(ITEM);
    await setSetting('apiBaseUrl', 'https://api.example.test');
    const user = userEvent.setup();

    render(<SettingsPage />);

    await user.click(await screen.findByRole('button', { name: 'Clear all local data' }));
    expect(await listInventory()).toHaveLength(1);
    expect(await getSetting('apiBaseUrl')).toBe('https://api.example.test');

    await user.click(screen.getByRole('button', { name: 'Confirm clear' }));

    expect(await screen.findByText('All local data cleared.')).toBeInTheDocument();
    expect(await db.inventory.count()).toBe(0);
    expect(await db.recalls.count()).toBe(0);
    expect(await db.indexMeta.count()).toBe(0);
    expect(await db.settings.count()).toBe(0);
  });

  it('keeps local data when the clear confirmation is cancelled', async () => {
    await putInventoryItem(ITEM);
    const user = userEvent.setup();

    render(<SettingsPage />);

    await user.click(await screen.findByRole('button', { name: 'Clear all local data' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('button', { name: 'Confirm clear' })).not.toBeInTheDocument();
    expect(await listInventory()).toEqual([ITEM]);
  });

  it('links to the privacy model', async () => {
    render(<SettingsPage />);
    expect(
      await screen.findByRole('link', { name: 'Read the full privacy model (docs/privacy.md)' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/arinbalyan/recall-radar/blob/main/docs/privacy.md',
    );
  });
});
