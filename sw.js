const CACHE = 'aviator-quant-mobile-v1';
const CORE = [
  './', './index.html', './styles.css', './mobile.css', './core.js', './protocol.js',
  './series.js', './edge.js', './chart.js', './app.js', './pwa.js',
  './manifest.webmanifest', './icon.svg', './ocr/tesseract.min.js', './ocr/worker.min.js',
  './ocr/TESSDATA_LICENSE.txt', './ocr/TESSERACT_CORE_LICENSE.txt',
  './ocr/TESSERACT_JS_LICENSE.txt', './ocr/THIRD_PARTY_NOTICES.txt',
  './ocr/lang/eng.traineddata',
  './ocr/core/tesseract-core.wasm.js',
  './ocr/core/tesseract-core-lstm.wasm.js',
  './ocr/core/tesseract-core-simd.wasm.js',
  './ocr/core/tesseract-core-simd-lstm.wasm.js',
  './ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js',
  './ocr/core/tesseract-core-relaxedsimd.wasm.js'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(caches.match(req).then(cached => cached || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(cache => cache.put(req, copy)); }
    return res;
  }).catch(() => caches.match('./index.html'))));
});
