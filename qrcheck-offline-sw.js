const CACHE = 'qrcheck-v2-offline-v3';
const PAGE = new URL('./qrcheck_v2.html', self.location.href).href;
const SDK = [
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-database-compat.js',
  new URL('./change-delivery-core.js?v=20261201-logistics',self.location.href).href,
  new URL('./qr-change-delivery.js?v=20261201',self.location.href).href
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([PAGE, ...SDK])));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  const isPage = url.origin === new URL(PAGE).origin && url.pathname === new URL(PAGE).pathname;
  if (!isPage && !SDK.includes(url.href)) return;
  // Never intercept Firebase data, authentication, or other applications.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = isPage ? PAGE : url.href;
    if (!isPage) {
      const cached = await cache.match(key);
      if (cached) return cached;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(event.request, { signal: controller.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      await cache.put(key, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(key);
      if (cached) return cached;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  })());
});
