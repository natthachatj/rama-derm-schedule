// Cache only this explicit public allowlist. Records, schedules, authentication,
// exports and application responses are never persisted by this worker.
const CACHE = 'rama-derm-public-__BUILD_ID__';
// Filled with exact public build paths; no runtime API or private file patterns.
const BUILD_ASSETS = /*BUILD_ASSETS*/ [];
const PUBLIC_FILES = ['/offline.html', '/icons/app-teal-192.png', '/icons/app-teal-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PUBLIC_FILES)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('rama-derm-public-') && key !== CACHE).map(key => caches.delete(key))
  )));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/' || url.pathname === '/login' || url.pathname === '/password') {
    if (event.request.mode === 'navigate') {
      event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
    }
  } else if (BUILD_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && !response.redirected) { try { await cache.put(url.pathname, response.clone()); } catch { /* Storage can be unavailable or full. */ } }
      return response;
    }));
  } else if (PUBLIC_FILES.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname).then(cached => cached || fetch(event.request)));
  }
});

// The Enable notifications tap explicitly activates an updated push-capable worker.
self.addEventListener('message', event => {
  if (event.data?.type === 'RAMA_ACTIVATE_PUSH') event.waitUntil(self.skipWaiting());
});
self.addEventListener('push', event => {
  let input = {};
  try { input = event.data?.json() || {}; } catch { /* Always show a generic notification. */ }
  const kind = ['leave', 'presentation', 'clinical'].includes(input.kind) ? input.kind : 'all';
  const test = input.tag === 'rama-push-test';
  const receipt = test && /^[A-Za-z0-9_-]{43}$/.test(input.receipt?.testId || '') && /^[A-Za-z0-9_-]{43}$/.test(input.receipt?.receiptToken || '') ? input.receipt : null;
  async function report(stage, error) {
    if (!receipt) return;
    try { await fetch('/api/push/receipt', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({testId:receipt.testId,receiptToken:receipt.receiptToken,stage,error}),cache:'no-store',signal:typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined}); } catch { /* Receipt failure must never prevent an alert. */ }
  }
  event.waitUntil((async () => {
    const received = report('received');
    try {
      // Fixed generic content; never display arbitrary titles, bodies, links or identifiers.
      await self.registration.showNotification('RAMA Derm Sx', {
        body: test ? 'Test notification: this device is connected.' : 'A request needs your approval.',
        icon: '/icons/app-teal-192.png',
        tag: test ? 'rama-push-test-' + (receipt ? receipt.testId.slice(0,12) : Date.now()) : 'rama-approvals',
        renotify: true,
        silent: false,
        vibrate: [200, 100, 200],
        data: { url: '/?approval=' + kind }
      });
      await Promise.allSettled([received, report('displayed')]);
    } catch (error) {
      await Promise.allSettled([received, report('failed', error?.name)]);
    }
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const value = event.notification.data?.url;
  const allowed = ['/?approval=leave', '/?approval=presentation', '/?approval=clinical', '/?approval=all'];
  const url = new URL(allowed.includes(value) ? value : '/?approval=all', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) { await existing.navigate(url); return existing.focus(); }
    return self.clients.openWindow(url);
  })());
});
