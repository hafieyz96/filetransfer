// Simpan page utama supaya app boleh dibuka tanpa line. API dan fail tak disimpan.
const CACHE = 'snaporder-shell-v2';
const BARCODE = ['/filetransfer/barcode/zxing.js', '/filetransfer/barcode/zxing_reader.wasm'];
const SHELL = '/filetransfer';
const isShell = (path) => /^\/filetransfer(\/|\/s\/[a-f0-9]{32})?$/.test(path);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([SHELL, ...BARCODE].map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// ambil dari server dulu supaya sentiasa versi terkini; guna salinan kalau tiada line atau terlalu lambat
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (BARCODE.includes(url.pathname)) return e.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(e.request)));
  if (e.request.mode !== 'navigate' || !isShell(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fresh = fetch(e.request).then(async (r) => {
      if (r.status >= 500) throw new Error('server down');
      if (r.ok) await cache.put(SHELL, r.clone());
      return r;
    });
    const slow = new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 4000));
    return Promise.race([fresh, slow]).catch(async () => (await cache.match(SHELL)) || fresh);
  })());
});
