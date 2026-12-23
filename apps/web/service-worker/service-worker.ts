/**
 * Makes the web app work without a network. The build writes the list of its
 * files into `FILES` (see `vite.config.ts`).
 *
 * One cache holds one whole version. A page always gets all of its files from
 * the version it started with; a new version takes over when no page of the
 * old one is open. So a page never mixes files of two versions.
 */
declare const FILES: string[];
declare const VERSION: string;

const worker = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `onemark-${VERSION}`;

worker.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // One failed file fails the install: half a version is worse than none.
      cache.addAll(FILES.map((file) => new Request(file, { cache: 'no-cache' }))),
    ),
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((name) => name.startsWith('onemark-') && name !== CACHE);
      await Promise.all(old.map((name) => caches.delete(name)));
      await worker.clients.claim();
    })(),
  );
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== worker.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const file = request.mode === 'navigate' ? './' : request;
      // `Vary: Origin` would miss: scripts and styles send other headers than
      // the install did, for the same bytes.
      return (await cache.match(file, { ignoreSearch: true, ignoreVary: true })) ?? fetch(request);
    })(),
  );
});
