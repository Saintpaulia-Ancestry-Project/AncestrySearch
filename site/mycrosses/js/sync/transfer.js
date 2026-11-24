// Sending one file over a data channel (the direct link) and putting it back together on the other side. No DOM and no WebRTC objects: the channel is anything with
// send(), bufferedAmount, readyState and the bufferedamountlow callback, so Node tests drive it with a fake. Rules learned on real devices (notes/my-crosses-plan.md):
// 64 KB messages, never more than about 4 MB queued (iOS fails above roughly 14 MB: "Trying to send too much data"), wait for bufferedamountlow, show progress, allow cancel.

export const CHUNK_BYTES = 64 * 1024;
export const HIGH_WATER = 4 * 1024 * 1024;           // stop queueing above this
export const LOW_WATER = 1024 * 1024;                // carry on when the queue has drained to this
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;    // a sync file is held in memory while it arrives: refuse anything above 1 GB
export class TransferCancelled extends Error { constructor() { super("The transfer was cancelled."); this.name = "TransferCancelled"; } }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitLow = (ch) => new Promise((resolve) => { const done = () => { clearTimeout(t); ch.onbufferedamountlow = null; resolve(); }, t = setTimeout(done, 2000); ch.onbufferedamountlow = done; });

/** A file name that is safe to show and to keep: no folders, no control characters, not too long. */
export function cleanName(name) {
  const n = String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 120);
  return n || "file";
}

/** Send blob as: a JSON header, 64 KB pieces, a JSON end. onProgress(sent, total). shouldCancel() is polled between pieces. */
export async function sendFile(channel, blob, name, { onProgress = null, shouldCancel = null } = {}) {
  if (blob.size > MAX_FILE_BYTES) throw new Error("That file is too large to send over the link.");
  channel.bufferedAmountLowThreshold = LOW_WATER;
  channel.send(JSON.stringify({ t: "file", v: 1, name: cleanName(name), size: blob.size }));
  let sent = 0;
  while (sent < blob.size) {
    if (shouldCancel && shouldCancel()) { try { channel.send(JSON.stringify({ t: "cancel" })); } catch (_) { /* closed */ } throw new TransferCancelled(); }
    if (channel.readyState !== "open") throw new Error("The link closed during the transfer.");
    if (channel.bufferedAmount > HIGH_WATER) { await waitLow(channel); continue; }
    const end = Math.min(blob.size, sent + CHUNK_BYTES);
    channel.send(await blob.slice(sent, end).arrayBuffer());
    sent = end; if (onProgress) onProgress(sent, blob.size);
  }
  channel.send(JSON.stringify({ t: "end", size: blob.size }));
  while (channel.bufferedAmount > 0 && channel.readyState === "open") await sleep(30);       // let the last pieces leave before anything closes the link
}

/**
 * The receiving side: feed every message of the channel to the returned function. Calls onProgress(got, total, name), then onFile(blob, name) when the end
 * arrives and the size matches, onCancel() when the sender cancelled, onError(error) for anything wrong (the partial file is dropped).
 */
export function createReceiver({ onProgress = () => {}, onFile, onError = () => {}, onCancel = () => {}, maxBytes = MAX_FILE_BYTES }) {
  let cur = null;
  return function receive(data) {
    try {
      if (typeof data === "string") {
        let m; try { m = JSON.parse(data); } catch (_) { throw new Error("The other device sent something this app does not understand."); }
        if (!m || typeof m !== "object") throw new Error("The other device sent something this app does not understand.");
        if (m.t === "file") {
          if (!Number.isInteger(m.size) || m.size < 0 || m.size > maxBytes) throw new Error(`The incoming file is too large (limit ${Math.round(maxBytes / 1048576)} MB).`);
          cur = { name: cleanName(m.name), size: m.size, got: 0, parts: [] }; onProgress(0, cur.size, cur.name);
        } else if (m.t === "end") {
          if (!cur) throw new Error("The end of a file arrived, but no file was announced.");
          if (cur.got !== cur.size) throw new Error(`The file is incomplete (${cur.got} of ${cur.size} bytes arrived).`);
          const done = cur; cur = null; onFile(new Blob(done.parts), done.name);
        } else if (m.t === "cancel") { cur = null; onCancel(); }
        /* any other message type: ignored, so a newer version can add messages */
      } else {
        if (!cur) throw new Error("File data arrived before the file was announced.");
        const n = data.byteLength ?? data.size ?? 0;
        cur.got += n; if (cur.got > cur.size) throw new Error("More data arrived than the file's size.");
        cur.parts.push(data); onProgress(cur.got, cur.size, cur.name);
      }
    } catch (e) { cur = null; onError(e); }
  };
}
