// Saintpaulia Hybridizer: service worker. Scope: this folder only. Two jobs:
//  1. The app and its libraries open with no network. Files are fetched NETWORK FIRST (revalidated, so a new version always wins while online, never a stale
//     copy) and the last good copy answers when the network is missing or slow. A list of files (precache.json) is stored when the worker is installed, so
//     the very first offline start works too.
//  2. The official database (11 MB) is kept on the device ONLY when the person chose that in Settings (a marker entry in the data cache says so).
// The person's records are never here: they live in IndexedDB and this worker never reads or writes them.
// If this file ever misbehaves: Settings > "Clear the offline copy", or open the app with ?nosw=1 (it unregisters the worker and clears the copies).
importScripts("js/app/sw-rules.js");
const R = self.SWRules;
const APP = new URL("./", self.location).href, SITE = new URL("../", self.location).href;
const MARKER = new URL(R.MARKER_NAME, APP).href;
const SLOW_MS = 5000;           // after this long without an answer from the network, a stored copy is used instead

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      const res = await fetch(new URL("precache.json", APP), { cache: "no-cache" });
      if (res.ok) {
        const { files } = await res.json(), cache = await caches.open(R.SHELL_CACHE);
        await Promise.allSettled(files.map((f) => cache.add(new Request(new URL(f, APP), { cache: "reload" }))));      // one missing file must not stop the rest
      }
    } catch (_) { /* no list or offline: the files are stored as they are used */ }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("hybridizer-shell-") && name !== R.SHELL_CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method === "POST" && req.url === new URL(R.SHARE_PATH, APP).href) { event.respondWith(receiveShare(req)); return; }
  const kind = R.classify(req.url, req.method, APP, SITE);
  if (kind === "shell") event.respondWith(shell(req, event));
  else if (kind === "official-db") event.respondWith(officialDb(req, event));
});

/**
 * Web Share Target: the phone's Share menu posts the chosen file here (a multipart form, a real network request, so only this worker can receive it).
 * The file is only KEPT; nothing is imported. The person lands on the Sync page, which shows the usual preview and waits for their confirmation.
 */
async function receiveShare(req) {
  let state = "none";
  try {
    const form = await req.formData(), file = form.getAll("file").find((f) => typeof f === "object" && f && typeof f.arrayBuffer === "function");
    const cache = await caches.open(R.SHARE_CACHE), key = new URL(R.SHARED_KEY, APP).href;
    await cache.delete(key);
    if (file && file.size > 0) { await cache.put(key, new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name || "shared-file") } })); state = "1"; }
  } catch (_) { state = "error"; }
  return Response.redirect(new URL("#/sync?shared=" + state, APP).href, 303);
}

/** Network first; the stored copy answers when the network fails or is slow. Every address of the app (any ?query) is the same page. */
async function shell(req, event) {
  const cache = await caches.open(R.SHELL_CACHE), nav = req.mode === "navigate", key = nav ? new Request(new URL("index.html", APP)) : req;
  const network = fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then((res) => {
    if (res.ok && res.type === "basic") event.waitUntil(cache.put(key, res.clone()));
    return askAgain(res);
  });
  try {
    return await Promise.race([network, new Promise((_, reject) => setTimeout(() => reject(new Error("slow")), SLOW_MS))]);
  } catch (_) {
    const hit = await cache.match(key, { ignoreSearch: nav });
    if (hit) { network.catch(() => {}); return hit; }
    return network;                                            // nothing stored: wait for the network after all (or its error)
  }
}

/**
 * The server says "fresh for 10 minutes" (GitHub Pages: max-age=600). If the page were handed that header, the browser would reuse its in-memory copy of a
 * stylesheet or script on the next load or reload WITHOUT asking this worker, and an update could be missed for 10 minutes. So the page gets the same file with
 * "no-cache" (always ask again); the stored copy keeps the server's own headers.
 */
function askAgain(res) {
  if (!res.ok || res.type !== "basic") return res;
  const headers = new Headers(res.headers); headers.set("Cache-Control", "no-cache");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The official database: from the device when the person chose that (unless the page asks for a fresh copy), otherwise from the network. */
async function officialDb(req, event) {
  const cache = await caches.open(R.DATA_CACHE), keep = !!(await cache.match(MARKER)), fresh = req.cache === "reload" || req.cache === "no-cache";
  if (keep && !fresh) { const hit = await cache.match(req); if (hit) return hit; }
  try {
    const res = await fetch(req);
    if (keep && res.ok && res.status === 200 && res.type === "basic") event.waitUntil(cache.put(req, res.clone()));
    return res;
  } catch (e) {
    if (keep) { const hit = await cache.match(req); if (hit) return hit; }
    throw e;
  }
}
