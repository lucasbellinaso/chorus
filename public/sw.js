// Chorus offline support. Keeps a copy of every file of this site that the
// app has loaded (the page, its scripts, the notation code, the sounds
// already heard), so the app opens and plays the saved songs without
// internet. Songs themselves live in IndexedDB, not here.
//
// - The page: from the network when online (so updates arrive), else the copy.
// - Scripts and styles under assets/ have the content hash in their names:
//   the copy is used as is.
// - Everything else (sounds, icons, scores, webmscore): the copy at once,
//   refreshed in the background.
// Only GET requests to this site are handled; nothing else is stored.

const CACHE = 'chorus-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/chorus.svg', './icons/chorus-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('chorus-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function fromNetworkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = (await cache.match(request, { ignoreSearch: true })) ?? (await cache.match('./index.html')) ?? (await cache.match('./'));
    if (cached) return cached;
    throw error;
  }
}

async function fromCacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function fromCacheThenRefresh(request, event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then(async (response) => {
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  const response = await refresh;
  return response ?? Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Partial requests (audio seeking) go straight to the network.
  if (request.headers.has('range')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fromNetworkFirst(request));
  } else if (url.pathname.includes('/assets/')) {
    event.respondWith(fromCacheFirst(request));
  } else {
    event.respondWith(fromCacheThenRefresh(request, event));
  }
});
