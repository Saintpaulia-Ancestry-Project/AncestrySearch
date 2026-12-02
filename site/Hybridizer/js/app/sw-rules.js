// Which requests the service worker handles, and the names of its caches. Plain script, no import/export: the service worker loads it with
// importScripts(), the app page and the Node tests load it for its side effect and read globalThis.SWRules.
(function () {
  const root = typeof self !== "undefined" ? self : globalThis;
  const SHELL_CACHE = "hybridizer-shell-v1";          // the app's own files and the vendored libraries: always filled, network first
  const DATA_CACHE = "hybridizer-data-v1";            // the official database: filled only when the person chose "keep it on this device"
  const MARKER_NAME = "__hybridizer__/offline-data-enabled";   // a tiny entry in DATA_CACHE meaning "the person chose offline data" (the worker cannot read the app's settings)
  const SHARE_CACHE = "hybridizer-share-v1";           // a file shared TO the app waits here until the Sync page picks it up
  const SHARE_PATH = "share-target";                  // the address the manifest's share_target posts to (inside the worker's scope)
  const SHARED_KEY = "__hybridizer__/shared-file";
  const DEV_ONLY = ["tools/", "test/", "sync-test.html", "package.json"];   // test pages and scripts are never cached

  /**
   * "shell" (the app and its libraries), "official-db" (the two database files) or "pass" (not ours: the worker does not touch it).
   * appBase: the address of the folder the worker lives in (".../Hybridizer/"); siteBase: the site root ("https://host/").
   */
  function classify(url, method, appBase, siteBase) {
    if (method !== "GET") return "pass";
    let u, app, site;
    try { u = new URL(url); app = new URL(appBase); site = new URL(siteBase); } catch (_) { return "pass"; }
    if (u.origin !== site.origin) return "pass";
    const p = u.pathname;
    if (p === site.pathname + "avancestry.sqlite" || p === site.pathname + "avancestry-old.sqlite") return "official-db";
    if (p.startsWith(site.pathname + "vendor/")) return "shell";
    if (p.startsWith(app.pathname)) { const rest = p.slice(app.pathname.length); return DEV_ONLY.some((d) => rest === d || rest.startsWith(d)) ? "pass" : "shell"; }
    return "pass";
  }

  root.SWRules = { SHELL_CACHE, DATA_CACHE, MARKER_NAME, SHARE_CACHE, SHARE_PATH, SHARED_KEY, DEV_ONLY, classify };
})();
