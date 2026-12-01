/* Shared photo helpers for the Photos page (#/photos, photos.js) and the photo step of Quick add (quickadd.js).
 * Loaded after submit.js (uses resizeToJpeg, stem, clean, SUBMIT_URL) and before quickadd.js / photos.js.
 * Photos are matched to cultivars by FILE NAME, exactly (never guessed), then shrunk in the browser (1600 px, JPEG, no EXIF)
 * and sent in small requests, because the receiver accepts at most 40 photos / 20 MB per request (apps_script/Code.gs LIMITS).
 */
"use strict";

const PK_PER_REQUEST = 12;                   // photos per request (the receiver's limit is 40)
const PK_MAX_BASE64 = 9 * 1024 * 1024;       // text size of one request's photos (the receiver's limit is 20 MB of bytes)
const PK_MAX_PER_CULTIVAR = 10;
const PK_PHOTO_BYTES = 4 * 1024 * 1024;      // the receiver refuses a larger photo

/** "Abbey_Road 2.JPG" -> ["Abbey Road 2", "Abbey Road"]: the file name without extension, then without a trailing copy number. */
function pkNameCandidates(filename) {
  const base = String(filename || "").replace(/\.[^.\\/]*$/, "").replace(/[_]+/g, " ").replace(/[‘’`´]/g, "'").replace(/\s+/g, " ").trim();
  const out = base ? [base] : [];
  const m = /^(.*?)[\s-]*[(\[]?\s*\d{1,2}\s*[)\]]?$/.exec(base);
  if (m && m[1].trim() && m[1].trim() !== base) out.push(m[1].trim());
  return out;
}

const pkMemo = new Map();
/** Cultivars whose name equals `name` (case-insensitive, curly quotes = straight). */
function pkLookup(name) {
  const n = clean(name).replace(/[‘’]/g, "'");
  if (!n) return [];
  const key = n.toLowerCase();
  if (!pkMemo.has(key)) {
    pkMemo.set(key, q("SELECT id, name, kind, registered_date AS d, hybridizer_raw AS hyb FROM cultivars WHERE name = :n COLLATE NOCASE LIMIT 8", { n }));
  }
  return pkMemo.get(key);
}

/** Match a file name against the whole database: { text, matches[] } (text = the name that was tried). */
function pkMatchFile(filename) {
  const cands = pkNameCandidates(filename);
  for (const c of cands) { const m = pkLookup(c); if (m.length) return { text: c, matches: m }; }
  return { text: cands[cands.length - 1] || "", matches: [] };
}

/** A short label that tells same-named cultivars apart. */
function pkLabel(m) {
  return [m.name, m.hyb ? `(${m.hyb})` : "", m.d ? String(m.d).slice(0, 4) : ""].filter(Boolean).join(" ");
}

/** Names that start with `prefix` (for the name box suggestions). */
function pkSuggest(prefix) {
  const p = clean(prefix).replace(/[%_]/g, "");
  if (p.length < 2) return [];
  return q("SELECT DISTINCT name FROM cultivars WHERE name LIKE :p ESCAPE '\\' ORDER BY length(name) LIMIT 8", { p: p + "%" }).map((r) => r.name);
}

/** Shrink one file for sending. Throws an Error that is safe to show. */
async function pkEncode(file) {
  let data;
  try { data = await resizeToJpeg(file); } catch (_) { throw new Error(`"${file.name}" could not be read as an image. Use JPEG, PNG or WebP files.`); }
  if (Math.floor(data.length * 3 / 4) > PK_PHOTO_BYTES) throw new Error(`"${file.name}" is still larger than 4 MB after shrinking. Please send a smaller version.`);
  return data;
}

/** POST one request to the receiver and return its answer, or throw a message for the contributor. `already` = cultivars/photos received earlier. */
async function pkPost(payload, already) {
  const done = already ? ` ${already} were already received: do not send those again.` : "";
  let res;
  try { res = await fetch(SUBMIT_URL, { method: "POST", body: JSON.stringify(payload) }); }
  catch (_) { throw new Error("Could not read the receiver's answer. Your entries may still have arrived, so check with the project before sending them again." + done); }
  let data;
  try { data = await res.json(); } catch (_) { throw new Error("The receiver gave an unexpected answer. Please try again later or email the photos to the project." + done); }
  if (!data.ok) throw new Error((data.error || "The receiver rejected the submission.") + (data.detail ? " (" + data.detail + ")" : "") + done);
  return data;
}

/** A photo file name unique across all requests of one visit: <random>c<chunk>-<row>-<k>-<stem>.jpg */
function pkFileName(sid, chunk, row, k, file) {
  const rnd = String(sid).split("-")[2] || "x";
  return `${rnd}c${chunk}-${row}-${k}-${stem(file.name)}.jpg`;
}
