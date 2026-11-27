/* Service worker de CASUR Suelo y Riego.
   - La app (index) se pide siempre primero a la red, para abrir con la última versión publicada;
     si no hay conexión, o la red tarda demasiado, se usa la copia guardada.
   - Las librerías (mapa, gráficos, Excel, PDF) y las fuentes se guardan la primera vez y luego se leen de la copia.
   - Las imágenes de fondo del mapa no se guardan: necesitan conexión. */
const CACHE = "casur-app-v1";
const INDEX = self.registration.scope;
const CDN = ["cdnjs.cloudflare.com", "cdn.jsdelivr.net", "unpkg.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const LOCALES = ["manifest.webmanifest", "icono-192.png", "icono-512.png", "apple-touch-icon.png"];
const ESPERA_MS = 6000;

/* Guarda las librerías que la app declara en su cabecera, para que funcione sin conexión desde la primera visita */
async function guardarLibs(html, cache) {
  const urls = new Set(), re = /(?:src|href)="(https:\/\/[^"]+)"/g, cab = html.slice(0, 8000);
  let m;
  while ((m = re.exec(cab))) {
    try { if (CDN.includes(new URL(m[1]).hostname) && /\.(js|css)(\?|$)|\/css2?\?/.test(m[1])) urls.add(m[1]); } catch (e) {}
  }
  await Promise.all([...urls].map(async u => {
    try {
      if (await cache.match(u, { ignoreVary: true })) return;
      const r = await fetch(u, { mode: "cors" });
      if (r.ok) await cache.put(u, r);
    } catch (e) {}
  }));
}

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const r = await fetch(INDEX, { cache: "reload" });
    if (!r.ok) throw new Error("index " + r.status);
    const html = await r.clone().text();
    await cache.put(INDEX, r);
    await guardarLibs(html, cache);
    await Promise.all(LOCALES.map(f => cache.add(new URL(f, INDEX).href).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k.startsWith("casur-app-") && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* La app: red primero; copia guardada si no hay red o si tarda más de ESPERA_MS.
   Una respuesta que llega tarde se descarta, para que la copia guardada siga siendo la que el usuario tiene abierta. */
async function pagina(e) {
  const cache = await caches.open(CACHE), guardada = await cache.match(INDEX);
  const red = fetch(INDEX, { cache: "no-cache" }).then(r => (r.ok ? r : Promise.reject(new Error("index " + r.status))));
  if (!guardada) { const r = await red; e.waitUntil(cache.put(INDEX, r.clone())); return r; }
  let tarde = false;
  const espera = new Promise(res => setTimeout(() => { tarde = true; res(null); }, ESPERA_MS));
  const r = await Promise.race([red.catch(() => null), espera]);
  if (r && !tarde) { e.waitUntil(cache.put(INDEX, r.clone())); return r; }
  return guardada;
}

/* Archivos propios (íconos, manifiesto): copia guardada al instante y se renueva por detrás */
async function local(q) {
  const cache = await caches.open(CACHE), g = await cache.match(q, { ignoreVary: true });
  const red = fetch(q).then(r => { if (r.ok) cache.put(q, r.clone()).catch(() => {}); return r; });
  if (g) { red.catch(() => {}); return g; }
  return red;
}

/* Librerías y fuentes: tienen versión fija en su dirección, así que la copia guardada no caduca */
async function libreria(q) {
  const cache = await caches.open(CACHE), g = await cache.match(q.url, { ignoreVary: true });
  if (g) return g;
  const r = await fetch(q);
  if (r.ok || r.type === "opaque") cache.put(q.url, r.clone()).catch(() => {});
  return r;
}

self.addEventListener("fetch", e => {
  const q = e.request;
  if (q.method !== "GET") return;
  const u = new URL(q.url);
  if (u.origin === location.origin && u.href.startsWith(INDEX)) {
    if (q.mode === "navigate") e.respondWith(pagina(e));
    else if (!u.pathname.endsWith("/sw.js")) e.respondWith(local(q));
    return;
  }
  if (CDN.includes(u.hostname)) e.respondWith(libreria(q));
});
