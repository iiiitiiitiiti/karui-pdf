// 一度読んだ部品を手元に置き、次からはそれを先に出す（裏で新しい版を取り直し、次に開いたときに替わる）。
const CACHE = "karui-pdf-v1";
const CORE = ["./", "index.html", "style.css", "main.js", "backend.js", "comments.js", "viewer-extra.css", "manifest.webmanifest",
  "pdfjs/web/viewer.html", "pdfjs/web/viewer.mjs", "pdfjs/web/viewer.css",
  "pdfjs/build/pdf.mjs", "pdfjs/build/pdf.worker.mjs"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      if (cached) {
        e.waitUntil(fresh);
        return cached;
      }
      return fresh;
    }),
  );
});
