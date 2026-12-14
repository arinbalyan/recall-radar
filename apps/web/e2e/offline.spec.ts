import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build, preview, type PreviewServer } from 'vite';

/**
 * Offline reload check for the installable PWA.
 *
 * The dev server has no service worker on purpose (`devOptions.enabled` is
 * false), so this spec builds the production app and serves it with Vite's
 * preview server on its own port. That keeps the check honest: the service
 * worker, precache manifest and web app manifest are the ones shipped.
 */
const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const PREVIEW_PORT = 5201;
const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}`;

const ITEM = {
  brand: 'AcmeKitchen',
  model: 'BL-9000',
  label: 'Offline blender',
};

let previewServer: PreviewServer | undefined;

test.beforeAll(async () => {
  await build({ root: APP_DIR, logLevel: 'warn' });
  previewServer = await preview({
    root: APP_DIR,
    logLevel: 'warn',
    preview: { port: PREVIEW_PORT, strictPort: true },
  });
});

test.afterAll(async () => {
  await previewServer?.close();
});

test.afterEach(async ({ context }) => {
  // Never leave a context offline for the next test.
  await context.setOffline(false);
});

async function addManualItem(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByRole('tab', { name: 'Manual' }).click();
  await page.getByLabel('Brand').fill(ITEM.brand);
  await page.getByLabel('Model').fill(ITEM.model);
  await page.getByLabel('Label').fill(ITEM.label);
  await page.getByRole('button', { name: 'Add to inventory' }).click();
}

test('the app shell and inventory are available after an offline reload', async ({
  page,
  context,
}) => {
  await page.goto(PREVIEW_URL);
  await addManualItem(page);
  await expect(page.getByText(ITEM.label)).toBeVisible();

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  // Reload once online so this page is controlled by the service worker.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  try {
    await context.setOffline(true);
    const documentResponse = page.waitForResponse(
      (response) => response.request().resourceType() === 'document',
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    expect((await documentResponse).fromServiceWorker(), 'shell served by the service worker').toBe(
      true,
    );

    // The shell renders from the precache and the item comes from IndexedDB.
    await expect(page.getByRole('heading', { name: 'RecallRadar' })).toBeVisible();
    await expect(page.getByText(ITEM.label)).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
