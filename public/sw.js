// Caches the app shell so it opens instantly; data (/api) always comes from the network.
// Bump CACHE and the ?v= numbers in index.html together when the app changes.
const CACHE = 'budget-v100';
const SHELL = ['/', '/style.css?v=100', '/app.js?v=100', '/manifest.webmanifest', '/icons/icon.svg'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || e.request.method !== 'GET') return;
  // network first, fall back to cache when offline
  // network first (revalidating, so a new version shows up right away), cache when offline
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
    // only good responses replace the cached shell; an error page would be what opens offline
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/'))));
});

// Phone notifications (src/push.js): show what the Worker sent; a tap opens (or focuses) the app at its page
self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Budget', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Budget', {
    body: msg.body || '', tag: msg.tag || undefined, data: { url: msg.url || '/' },
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) return win.focus().then((w) => (w || win).navigate(url)).catch(() => self.clients.openWindow(url));
    return self.clients.openWindow(url);
  }));
});
