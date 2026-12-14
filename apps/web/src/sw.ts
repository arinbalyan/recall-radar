import {
  cleanupOutdatedCaches,
  getCacheKeyForURL,
  matchPrecache,
  precacheAndRoute,
} from 'workbox-precaching';

/**
 * RecallRadar's service worker.
 *
 * It precaches the app shell, activates immediately (autoUpdate), claims open
 * clients and removes caches from older versions. Navigations are network-first
 * so a deployment is picked up, falling back to the precached shell offline.
 *
 * This file is typechecked in the app's DOM program, so it declares the few
 * worker globals it uses instead of pulling in lib.webworker (which conflicts
 * with lib.dom in a single TypeScript program).
 */
interface ExtendableEvent {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEvent extends ExtendableEvent {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface ServiceWorkerScope {
  __WB_MANIFEST: Parameters<typeof precacheAndRoute>[0];
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
}

declare const self: ServiceWorkerScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

void self.skipWaiting();

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => !key.startsWith('workbox-precache')).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  // The precache route already answers navigations to precached URLs.
  if (getCacheKeyForURL(event.request.url) !== undefined) return;
  event.respondWith(
    fetch(event.request).catch(async () => (await matchPrecache('index.html')) ?? Response.error()),
  );
});
