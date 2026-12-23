// sw.js — cachea lo estático para que las herramientas que corren 100%
// en el navegador (compresores, generadores, etc.) sigan andando sin
// conexión después de la primera visita. Las funciones serverless
// (IA, descargador, visitas, libro de firmas) necesitan red sí o sí,
// así que nunca se interceptan acá.
const CACHE = 'taro-tools-v6';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/css/style.css',
  '/js/app.js',
  '/js/missions.js',
  '/manifest.json',
  '/favicon.ico',
  '/favicon-32.png',
  '/favicon-192.png',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/brand/tarito/lentes.svg',
  '/brand/tarito/sorprendido.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (url.pathname.startsWith('/.netlify/functions/')) return;
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;

  // Primero la red, así cada vez que entrás ves la última versión publicada
  // (HTML, CSS y JS juntos, sin mezclar uno nuevo con otro viejo). La copia
  // guardada solo se usa sin conexión. Antes era al revés (primero el caché) y
  // por eso a veces aparecía una versión vieja hasta recargar dos veces.
  const isPage = event.request.mode === 'navigate';
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          // cada página con su dirección: /comprimir-pdf trae su propio título
          // (scripts/paginas-herramientas.mjs), no se guarda como la portada
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request)
        .then((cached) => cached || (isPage ? caches.match('/index.html').then((c) => c || caches.match('/')) : undefined)))
  );
});
