// The shared folder for syncing: the person chooses a folder once (for example a Google Drive or OneDrive folder on a computer) and the browser remembers it.
// Every device writes ITS OWN file into it, named my-hybridizer-<device>.zip (so two devices never overwrite each other) and reads the others'.
// The remembered handle lives in a tiny IndexedDB database of its own (this device only, never synced), separate from the records.
import { shortId } from "../core/ids.js";

const suffix = () => { const p = new URLSearchParams(location.search).get("db"); return p ? "-" + p.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) : ""; };
const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open("hybridizer-folder" + suffix(), 1);
  r.onupgradeneeded = () => r.result.createObjectStore("handles");
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
const withStore = async (mode, fn) => { const db = await open(); try { return await new Promise((resolve, reject) => { const t = db.transaction("handles", mode), q = fn(t.objectStore("handles")); t.oncomplete = () => resolve(q && q.result); t.onerror = () => reject(t.error); }); } finally { db.close(); } };

/** Chrome and Edge on a computer, and Chrome on Android. Not Firefox or Safari. */
export const folderSupported = () => typeof window.showDirectoryPicker === "function";
export async function pickFolder() { const h = await window.showDirectoryPicker({ id: "hybridizer-sync", mode: "readwrite" }); await saveHandle(h); return h; }
export const saveHandle = (h) => withStore("readwrite", (s) => s.put(h, "folder"));
export const getFolder = async () => (await withStore("readonly", (s) => s.get("folder"))) || null;
export const forgetFolder = () => withStore("readwrite", (s) => s.delete("folder"));

/** Is the folder usable now? ask = true shows the browser's permission question (only allowed right after a click or tap). */
export async function ensurePermission(handle, ask = false) {
  let p = await handle.queryPermission({ mode: "readwrite" });
  if (p !== "granted" && ask) p = await handle.requestPermission({ mode: "readwrite" });
  return p === "granted";
}

export const fileNameFor = (deviceId) => `my-hybridizer-${shortId(deviceId)}.zip`;
export const isSyncFileName = (name) => /^my-hybridizer-[0-9a-f]{8}\.zip$/i.test(name);

/** Replace this device's file. The browser writes to a temporary copy and swaps it in when the stream is closed, so a failed write never leaves a half file. */
export async function writeSyncFile(dir, name, blob) {
  const fh = await dir.getFileHandle(name, { create: true }), w = await fh.createWritable();
  try { await w.write(blob); await w.close(); } catch (e) { try { await w.abort(); } catch (_) { /* gone */ } throw e; }
}

/** The sync files of every device in the folder: [{ name, file, size, modified }], by name. Anything else in the folder is left alone. */
export async function listSyncFiles(dir) {
  const out = [];
  for await (const [name, h] of dir.entries()) if (h.kind === "file" && isSyncFileName(name)) { const file = await h.getFile(); out.push({ name, file, size: file.size, modified: file.lastModified }); }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}
