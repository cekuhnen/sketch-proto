// Sketch Proto's service worker: the app works offline once it has been opened online.
// The app's own files: network first (online you always get the newest), the copy kept here when offline.
// It asks no outside server: the fonts are the app's own (fonts/).
// CACHE is replaced by web/release.py with a version taken from the files, so an update replaces the old copy.
const CACHE = "fillcore-dev";
const SHELL = ["./", "index.html", "app.js", "ui.js", "ui.css", "model3d.js", "drive.js", "drive-auth.html", "fillcore.wasm", "guide.html", "LICENSE.txt", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
  "vendor/three.module.min.js", "vendor/GLTFLoader.js", "vendor/BufferGeometryUtils.js", "vendor/opentype.min.js",
  "fonts/architects-daughter-latin-400-normal.woff", "fonts/bebas-neue-latin-400-normal.woff", "fonts/caveat-latin-400-normal.woff", "fonts/caveat-latin-700-normal.woff", "fonts/inter-latin-400-normal.woff", "fonts/inter-latin-700-normal.woff", "fonts/montserrat-latin-400-italic.woff", "fonts/montserrat-latin-400-normal.woff", "fonts/montserrat-latin-700-italic.woff", "fonts/montserrat-latin-700-normal.woff", "fonts/open-sans-latin-400-italic.woff", "fonts/open-sans-latin-400-normal.woff", "fonts/open-sans-latin-700-italic.woff", "fonts/open-sans-latin-700-normal.woff", "fonts/osifont-lgpl3fe.woff", "fonts/oswald-latin-400-normal.woff", "fonts/oswald-latin-700-normal.woff", "fonts/permanent-marker-latin-400-normal.woff", "fonts/playfair-display-latin-400-italic.woff", "fonts/playfair-display-latin-400-normal.woff", "fonts/playfair-display-latin-700-italic.woff", "fonts/playfair-display-latin-700-normal.woff", "fonts/roboto-latin-400-italic.woff", "fonts/roboto-latin-400-normal.woff", "fonts/roboto-latin-700-italic.woff", "fonts/roboto-latin-700-normal.woff", "fonts/roboto-mono-latin-400-italic.woff", "fonts/roboto-mono-latin-400-normal.woff", "fonts/roboto-mono-latin-700-italic.woff", "fonts/roboto-mono-latin-700-normal.woff", "fonts/source-serif-4-latin-400-italic.woff", "fonts/source-serif-4-latin-400-normal.woff", "fonts/source-serif-4-latin-700-italic.woff", "fonts/source-serif-4-latin-700-normal.woff"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request; if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(req);
      if (r && r.ok && r.type === "basic") { const c = await caches.open(CACHE); c.put(req, r.clone()); }
      return r;
    } catch (err) {
      const c = await caches.open(CACHE);
      return (await c.match(req)) || (await c.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? await c.match("index.html") : undefined) || Response.error();
    }
  })());
});
