// SkyAtlas web: app shell and bundled data are cached so the map works offline after the first visit.
const V = 'skyatlas-v35';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'lib/leaflet.js', 'lib/leaflet.css',
  'icon-32.png', 'icon-152.png', 'icon-167.png', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'data/airports.json', 'data/capitals.json', 'data/fir.geojson', 'data/terrain.json', 'data/land.geojson',
  'data/country_info.json', 'data/capital_info.json', 'data/country_facts.json', 'data/ko_texts.json', 'data/fir_ko.json',
  'data/terrain_shapes.json', 'data/runways.json', 'data/country_more.json', 'data/capital_ko.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// Same-origin files: network first (always fresh), cache when offline. Map tiles go straight to the network.
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  if (new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r.url, { cache: 'no-cache' }).then(res => { if (res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); } return res; })
    .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html'))));
});
