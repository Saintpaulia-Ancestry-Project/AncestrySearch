// RETIRED ADDRESS. The Saintpaulia Hybridizer moved from /mycrosses/ to /Hybridizer/. Browsers that installed the old app still have a service
// worker registered for this folder; this file replaces it (the browser checks sw.js whenever the old address is opened). It removes the old
// worker and the app files that worker stored for THIS address, then sends the open pages to the new address.
// It never touches the person's records (they are in IndexedDB for the whole site), the official database copy or the new app's files.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  const scope = self.registration.scope;
  try {
    for (const name of await caches.keys()) {
      if (!name.startsWith("hybridizer-")) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) if (req.url.startsWith(scope)) await cache.delete(req);
    }
  } catch (e) { /* a cache that cannot be cleaned is only wasted space */ }
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  await self.registration.unregister();
  for (const c of clients) {
    try { await c.navigate(new URL("../Hybridizer/", scope).href); } catch (e) { /* the page's own redirect handles it */ }
  }
})()));
