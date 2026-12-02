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
  const m = /^(.*\D)[\s.-]*[(\[]?\s*\d{1,2}\s*[)\]]?$/.exec(base);   // "Name 2", "Name-2", "Name (2)", "Name.2"
  const stem = m ? m[1].replace(/[\s.-]+$/, "") : "";
  if (stem && stem !== base) out.push(stem);
  return out;
}

const pkMemo = new Map();

/* ---- species: contributors name species files in their own way ("5b. confusa cl. confusa"; the database says
 * "S. 5b. cl. confusa"). The same words in any order, with or without the "S.", are one exact match; spelling differences
 * and extra or missing words are only SUGGESTED (a contributor clicks one: nothing is guessed). */
let pkSpeciesList = null;
const pkTok = (s) => String(s || "").toLowerCase().replace(/[‘’`´]/g, "'").replace(/(\d[a-z])\.(\d)/g, "$1$2").split(/[^a-z0-9]+/).filter((t, i) => t && !(i === 0 && t === "s"));
const pkTokSet = (s) => [...new Set(pkTok(s))].sort().join(" ");
function pkSpecies() {
  if (!pkSpeciesList) {
    pkSpeciesList = q("SELECT id, name, kind, registered_date AS d, hybridizer_raw AS hyb FROM cultivars WHERE kind = 'species'")
      .map((r) => ({ ...r, tokens: [...new Set(pkTok(r.name))], key: pkTokSet(r.name) }));
  }
  return pkSpeciesList;
}
function pkNear(a, b) {   // spelling variants of one word: at most 1 edit (2 for long words)
  if (a === b) return true;
  const max = Math.max(a.length, b.length) >= 8 ? 2 : (a.length >= 5 && b.length >= 5 ? 1 : 0);
  if (!max || Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= max;
}
/** Species whose name is most like `name`, for a "Did you mean" list (at most 5; empty when the text has no species-like words). */
function pkSuggestSpecies(name) {
  const t = [...new Set(pkTok(name))];
  if (t.length < 2) return [];
  const out = [];
  for (const s of pkSpecies()) {
    const hit = t.filter((w) => s.tokens.some((x) => pkNear(w, x))).length;
    const frac = hit / t.length;
    if (frac >= 0.75) out.push({ ...s, score: frac - (s.tokens.length - hit) * 0.01 });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 5);
}

/** Cultivars whose name equals `name` (case-insensitive, curly quotes = straight); failing that, species with the same words. */
function pkLookup(name) {
  const n = clean(name).replace(/[‘’]/g, "'");
  if (!n) return [];
  const key = n.toLowerCase();
  if (!pkMemo.has(key)) {
    let r = q("SELECT id, name, kind, registered_date AS d, hybridizer_raw AS hyb FROM cultivars WHERE name = :n COLLATE NOCASE LIMIT 8", { n });
    if (!r.length) { const k = pkTokSet(n); if (k) r = pkSpecies().filter((s) => s.key === k).slice(0, 8); }
    pkMemo.set(key, r);
  }
  return pkMemo.get(key);
}

/** Match a file name against the whole database: { text, matches[], suggest[] } (text = the name that was tried). */
function pkMatchFile(filename) {
  const cands = pkNameCandidates(filename);
  for (const c of cands) { const m = pkLookup(c); if (m.length) return { text: c, matches: m, suggest: [] }; }
  const text = cands[cands.length - 1] || "";
  return { text, matches: [], suggest: pkSuggestSpecies(text) };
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
