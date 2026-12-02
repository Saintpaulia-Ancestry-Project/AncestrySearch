// The page's side of working offline and installing: registering the service worker (sw.js), the install prompt, keeping the official database on the
// device, and the "clear the offline copy" safety valve. The records themselves are never touched here: they live in IndexedDB.
import "./sw-rules.js";
import { loadOfficial } from "./official.js";

const R = globalThis.SWRules;
const APP = () => new URL("./", location.href).href;
const markerUrl = () => new URL(R.MARKER_NAME, APP()).href;
const dbUrl = () => new URL("../avancestry.sqlite", location.href).href;
const supported = () => "serviceWorker" in navigator && "caches" in window;

// ---------------------------------------------------------------- the worker
/** Register the worker. With ?nosw=1 in the address it is removed instead (a way out if it ever misbehaves). */
export async function registerServiceWorker() {
  if (!supported()) return null;
  try {
    if (new URLSearchParams(location.search).has("nosw")) { await clearOfflineCopy(false); return null; }
    return await navigator.serviceWorker.register("sw.js", { scope: "./" });
  } catch (e) { console.warn("The offline copy could not be set up:", e); return null; }
}

// ---------------------------------------------------------------- installing
let deferredPrompt = null;
const listeners = new Set();
/** Call once, early: the browser fires beforeinstallprompt only once, possibly before any screen is drawn. */
export function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; listeners.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { deferredPrompt = null; listeners.forEach((f) => f()); });
}
export const onInstallChange = (f) => { listeners.add(f); return () => listeners.delete(f); };
export function installState() {
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return { standalone, canPrompt: !!deferredPrompt, ios };
}
/** Show the browser's install dialog (only after a tap). Returns "accepted", "dismissed" or null when the browser offers none. */
export async function promptInstall() {
  if (!deferredPrompt) return null;
  const p = deferredPrompt; deferredPrompt = null; p.prompt();
  const choice = await p.userChoice.catch(() => ({ outcome: "dismissed" }));
  listeners.forEach((f) => f());
  return choice.outcome;
}

// ---------------------------------------------------------------- what is on the device
/** { supported, controlled (the worker is answering for this page), shellFiles (stored app files), dataEnabled, dataStored } */
export async function offlineStatus() {
  if (!supported()) return { supported: false, controlled: false, shellFiles: 0, dataEnabled: false, dataStored: false };
  const shell = (await caches.has(R.SHELL_CACHE)) ? (await (await caches.open(R.SHELL_CACHE)).keys()).length : 0;
  const data = (await caches.has(R.DATA_CACHE)) ? await caches.open(R.DATA_CACHE) : null;
  return { supported: true, controlled: !!navigator.serviceWorker.controller, shellFiles: shell, dataEnabled: !!(data && (await data.match(markerUrl()))), dataStored: !!(data && (await data.match(dbUrl()))) };
}

/** The person chose "keep the official database on this device": leave the marker, download a fresh copy, make sure it is stored. onProgress(bytes, approxTotal). */
export async function enableOfflineData(onProgress) {
  if (!supported()) throw new Error("This browser cannot keep files for offline use.");
  const cache = await caches.open(R.DATA_CACHE);
  await cache.put(markerUrl(), new Response("1"));
  const db = await loadOfficial(onProgress, { fresh: true });       // the worker stores it as it passes through
  if (!(await cache.match(dbUrl()))) {                               // the page was not under the worker's control yet (first visit): store it from here
    const res = await fetch(dbUrl(), { cache: "force-cache" });
    if (res.ok) await cache.put(dbUrl(), res);
  }
  return db;
}
export async function disableOfflineData() { if (supported()) await caches.delete(R.DATA_CACHE); }
/** The browser may clear the cache on its own: when the setting says "keep it", put the marker back so the next download is stored again. */
export async function restoreOfflineMarker() {
  if (!supported()) return;
  const cache = await caches.open(R.DATA_CACHE);
  if (!(await cache.match(markerUrl()))) await cache.put(markerUrl(), new Response("1"));
}

// ---------------------------------------------------------------- a file shared to the app (Web Share Target)
/** The file the worker received from the Share menu, or null. It is taken out of storage: it is offered once. */
export async function takeSharedFile() {
  if (!supported() || !(await caches.has(R.SHARE_CACHE))) return null;
  const cache = await caches.open(R.SHARE_CACHE), key = new URL(R.SHARED_KEY, APP()).href, res = await cache.match(key);
  if (!res) return null;
  const blob = await res.blob(), name = decodeURIComponent(res.headers.get("X-File-Name") || "shared-file");
  await cache.delete(key);
  return new File([blob], name, { type: blob.type || "application/octet-stream" });
}

/** The safety valve: remove the worker and every stored file of this app. The person's records are NOT touched. */
export async function clearOfflineCopy(reload = true) {
  if (!supported()) return;
  for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
  for (const name of await caches.keys()) if (name.startsWith("hybridizer-")) await caches.delete(name);
  if (reload) location.reload();
}
