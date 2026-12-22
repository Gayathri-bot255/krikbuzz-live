/* Offline shell and wicket alerts. Match data is not cached here: the page keeps
   its own snapshot of the scorecard, which is fresher than any cached response. */
const CACHE = 'krikbuzz-v3';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch('/', { cache: 'reload' });
    const html = await res.clone().text();
    await cache.put('/', res);
    const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    const css = assets.filter((a) => a.endsWith('.css'));
    const fonts = (await Promise.all(css.map(async (u) => [...(await (await fetch(u)).text()).matchAll(/url\((\/assets\/[^)]+inter-latin-[^)]*)\)/g)].map((m) => m[1])))).flat();
    await cache.addAll([...new Set([...assets, ...fonts])]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((res) => {
      if (res.ok) { const copy = res.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put('/', copy))); }
      return res;
    }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((res) => {
    if (res.ok && url.pathname.startsWith('/assets/')) { const copy = res.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy))); }
    return res;
  })));
});

self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? { title: 'Wicket!' };
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, tag: data.tag, renotify: true, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: data.url ?? '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(event.notification.data.url);
    await open.navigate(event.notification.data.url).catch(() => {});
    return open.focus();
  })());
});
