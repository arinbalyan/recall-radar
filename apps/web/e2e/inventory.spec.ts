import { expect, test } from '@playwright/test';

const ITEM = {
  brand: 'AcmeKitchen',
  model: 'BL-9000',
  label: 'Kitchen blender',
};

async function addManualItem(page: import('@playwright/test').Page): Promise<void> {
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByRole('tab', { name: 'Manual' }).click();
  await page.getByLabel('Brand').fill(ITEM.brand);
  await page.getByLabel('Model').fill(ITEM.model);
  await page.getByLabel('Label').fill(ITEM.label);
  await page.getByRole('button', { name: 'Add to inventory' }).click();
}

test('adds an item and keeps it after a reload', async ({ page }) => {
  await page.goto('/');
  await addManualItem(page);

  await expect(page.getByText(ITEM.label)).toBeVisible();
  await page.reload();
  await expect(page.getByText(ITEM.label)).toBeVisible();
});

test('adding an item sends no inventory data over the network', async ({ page }) => {
  await page.goto('/');

  const requests: { method: string; url: string; body: string | null }[] = [];
  page.on('request', (request) => {
    requests.push({
      method: request.method(),
      url: request.url(),
      body: request.postData() ?? null,
    });
  });

  await addManualItem(page);
  await expect(page.getByText(ITEM.label)).toBeVisible();

  const inventoryStrings = [ITEM.brand, ITEM.model, ITEM.label];
  const leaked = requests.filter((request) =>
    inventoryStrings.some((value) => `${request.url} ${request.body ?? ''}`.includes(value)),
  );
  expect(leaked, 'no request may carry inventory fields').toEqual([]);

  const writes = requests.filter(
    (request) => !['GET', 'HEAD', 'OPTIONS'].includes(request.method),
  );
  expect(writes, 'adding an item must not issue write requests').toEqual([]);
});

test('navigates to the matches and settings tabs', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('button', { name: 'Matches' }).click();
  await expect(page.getByText('No recall index yet')).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByLabel(/API base URL/i)).toBeVisible();
});
