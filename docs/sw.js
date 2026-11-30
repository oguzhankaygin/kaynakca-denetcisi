"use strict";

// Uygulama dosyaları ağ öncelikli; çevrimdışıyken önbellekten sunulur.
const CACHE = "kaynakca-denetcisi-v4";
const DOSYALAR = ["./", "./index.html", "./app.js", "./crossref.js", "./pages.js", "./pages.css", "./style.css",
  "./manifest.webmanifest", "./ikon.svg", "./ikon-192.png", "./ikon-512.png", "./js/index.js",
  "./js/parse.js", "./js/rules.js", "./js/crossref.js", "./js/report.js", "./js/unicode.js"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(DOSYALAR);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith("kaynakca-denetcisi-") && key !== CACHE)
      .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const istek = event.request;
  if (istek.method !== "GET") return;
  if (new URL(istek.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const yanit = await fetch(istek);
      if (yanit.ok) cache.put(istek, yanit.clone()).catch(() => {});
      return yanit;
    } catch {
      return (await cache.match(istek, { ignoreSearch: true })) || Response.error();
    }
  })());
});
