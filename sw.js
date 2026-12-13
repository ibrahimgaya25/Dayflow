/* Keep each installation's offline cache separate from other sites on this origin. */
const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'dayflow-shell:' + SCOPE + ':';
const CACHE = CACHE_PREFIX + '4';
const PAGE = new URL('index.html', SCOPE).href;
const ASSETS = new Set(
  ['manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png']
    .map(path => new URL(path, SCOPE).href)
);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll([PAGE, ...ASSETS]))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
      .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function loadPage(request) {
  let response;
  try {
    response = await fetch(request);
  } catch (_) {
    // A connection failure can be served by the saved page.
  }
  if (response && response.ok && !response.redirected &&
      (response.headers.get('content-type') || '').includes('text/html')) {
    try {
      const cache = await caches.open(CACHE);
      await cache.put(PAGE, response.clone());
    } catch (_) {
      // A full or unavailable cache should still allow an online visit.
    }
    return response;
  }
  if (response && response.status < 500) return response;
  const cache = await caches.open(CACHE);
  return (await cache.match(PAGE)) || response || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (request.mode === 'navigate' && (url.href === SCOPE || url.href === PAGE)) {
    event.respondWith(loadPage(request));
  } else if (ASSETS.has(request.url)) {
    event.respondWith(caches.open(CACHE)
      .then(cache => cache.match(request))
      .then(hit => hit || fetch(request)));
  }
});

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch (_) { /* A generic reminder still works. */ }
  const kind = payload?.kind, due = payload?.due;
  let title = 'A DayFlow task is due', body = 'Open DayFlow to see your plan.';
  if (kind === 'test'){
    title = 'DayFlow test reminder';
    body = 'Your phone received a DayFlow push notification.';
  } else if (kind === 'summary' && Number.isInteger(payload.count) && payload.count >= 0){
    title = 'Your DayFlow morning summary';
    body = 'You have ' + payload.count + (payload.count === 1 ? ' task' : ' tasks') + ' planned today.';
  }
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon:new URL('icon-192.png', SCOPE).href,
    tag:typeof due === 'string' ? 'dayflow-' + (kind || 'task') + '-' + due : 'dayflow-task',
    data:{view:'today'},
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const view = event.notification.data?.view === 'focus' ? 'focus' : 'today';
  const target = new URL('#' + view, SCOPE).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true});
    const existing = windows.find(client => {
      const page = new URL(client.url);
      page.hash = '';
      page.search = '';
      return page.href === SCOPE || page.href === PAGE;
    });
    if (existing){
      const tab = await existing.navigate(target).catch(() => null);
      if (tab) return tab.focus();
    }
    await self.clients.openWindow(target);
  })());
});
