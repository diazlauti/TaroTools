// sw-retirar.js — solo se sirve en la dirección vieja (tarotools.netlify.app),
// en lugar de /sw.js (ver _redirects). Reemplaza al service worker viejo de esa
// dirección, borra su caché, se da de baja y recarga las pestañas abiertas,
// que entonces pasan por el 301 y terminan en tarotools.is-a.dev.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.navigate(client.url).catch(() => {}));
  })());
});
