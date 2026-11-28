// Offline režim: vždy nejdřív síť (bez HTTP cache), uložená kopie jen bez připojení.
const CACHE = 'ukolnicek-v3'
self.addEventListener('install', () => { self.skipWaiting() })
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const fresh = e.request.mode === 'navigate' || url.pathname.endsWith('version.json') || url.pathname.endsWith('sw.js')
  e.respondWith(
    fetch(e.request, fresh ? { cache: 'no-store' } : undefined)
      .then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)) } return r })
      .catch(() => caches.match(e.request).then(r => r || caches.match('./')))
  )
})
