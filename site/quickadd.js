/* Quick add (route #/quick): one cultivar from an AVSA-style list entry, plus one optional photo.
 * See notes/quick-add-plan.md and notes/quick-add-batch-plan.md. The page builds one row per pasted line with the same columns as #/submit and sends them through the same
 * receiver (SUBMIT_URL), so the Sheet, review and import are unchanged. The only new column is listing_text.
 *
 * Part 1, parseListing(): pure functions, no DOM, no database (tested by site/tests/quickadd-test.html).
 * Part 2, the page: uses helpers from submit.js (clean, q, lookupExact, resizeToJpeg, stem, toCsv, CSV_COLS, SUBMIT_URL,
 * makeSid) and app.js (q, q1, esc, $, renderProse), which are loaded first.
 */
"use strict";

/* ------------------------------------------------------------------ Part 1: the parser */
const QUICK_SIZES = ["Semiminiature trailer", "Miniature trailer", "Standard trailer", "Small standard", "Semiminiature",
  "Microminiature", "Miniature", "Standard", "Large", "Trailer"];
const QUICK_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
  "November", "December"];
const QUICK_ORG_RE = /nurser|universit|greenhouse|society|college|farm|garden|laborator|institute|\bclub\b|\bsons\b|\bbros\b|\bviolets\b/i;
const QUICK_PARTICLES = /^(de|del|della|di|da|van|von|der|den|la|le|du|ten|ter|mac|mc)$/i;
// month/day/year (US order, as the AVSA prints it), or ISO year-month-day
const QUICK_DATE_SRC = String.raw`\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}-\d{2}-\d{2}`;

/** "08/12/1982" -> { iso, words } or { warning }. US order only: the first number is the month. */
function parseQuickDate(text) {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    if (!m) return { warning: `The date "${text}" was not understood. Use month/day/year, for example 08/12/1982.` };
    mo = +m[1]; d = +m[2]; y = +m[3];
  }
  if (mo < 1 || mo > 12) {
    return { warning: `The date "${text}" was left out: dates are month/day/year (US order), and ${mo} is not a month.` };
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return { warning: `The date "${text}" does not exist (month ${mo}, day ${d}). It was left out.` };
  }
  return { iso: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`, words: `${QUICK_MONTHS[mo - 1]} ${d}, ${y}` };
}

/** "J. Brownlie" -> "Brownlie, J."; "A. Smith & B. Jones" -> "Smith, A.; Jones, B."; "Paul Sorano/Lyndon Lyon Greenhouses" ->
 *  "Sorano, Paul; Lyndon Lyon Greenhouses". Organizations and "Surname, Given" stay as printed. "A&R" is not split. */
function quickHybridizers(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.split(/\s+(?:&|and)\s+|\s*[\/;]\s*/i).map((p) => {
    p = p.trim();
    if (!p || p.includes(",") || QUICK_ORG_RE.test(p)) return p;
    const w = p.split(" ");
    if (w.length < 2) return p;
    let k = w.length - 1;
    while (k > 1 && QUICK_PARTICLES.test(w[k - 1])) k--;     // van der Berg, de la Cruz
    return `${w.slice(k).join(" ")}, ${w.slice(0, k).join(" ")}`;
  }).filter(Boolean).join("; ");
}

/** "Seed parent × Pollen parent" (also x / X with spaces) -> { seed, pollen, certainty, warning }. A placeholder (?, unknown, —) is no parent.
 *  A trailing "(unsure)" or "(assumed)" on a parent sets the certainty of the whole cross. */
function parseQuickCross(text) {
  const out = { seed: "", pollen: "", certainty: "", warning: "" };
  const parts = String(text || "").split(/\s+[x×X]\s+|\s*×\s*/).map((x) => x.trim());
  if (parts.length > 2) { out.warning = `The cross "${text}" has more than two parents. Enter the seed and pollen parent yourself.`; return out; }
  const one = (x) => {
    const m = /^(.*?)\s*\((unsure|assumed)\)$/i.exec(x);
    if (m) { x = m[1]; out.certainty = m[2].toLowerCase() === "unsure" ? "unsure" : (out.certainty === "unsure" ? "unsure" : "assumed"); }
    x = x.replace(/[‘’`´]/g, "'").trim();
    return /^(\?+|unknown|—|-|–|\(?not listed\)?|\(?unreadable\)?)$/i.test(x) ? "" : x;
  };
  out.seed = one(parts[0] || "");
  out.pollen = one(parts[1] || "");
  if (parts.length === 1 && parts[0]) out.warning = `The cross "${text}" needs two parents with × between them (seed × pollen).`;
  return out;
}

/**
 * Read ONE AVSA-style entry:  NAME (REG) DATE (HYBRIDIZER) DESCRIPTION. FOLIAGE. SIZE (SOURCE, YEAR)
 * Every part but the name is optional. Returns { name, reg, date, dateWords, hyb, size, desc, notes, warnings[] };
 * whatever cannot be placed stays in desc.
 */
function parseListing(text, sizes) {
  const out = { name: "", reg: "", date: "", dateWords: "", hyb: "", size: "", desc: "", notes: "", seed: "", pollen: "", sport: "", cert: "", warnings: [] };
  let t = String(text || "").replace(/[   ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return out;
  // 0. a labeled parentage at the very end: "Cross: Seed × Pollen" or "Sport of: Name" (the label is required: parent names contain spaces)
  const pm = /(?:^|\s)(Cross|Sport of|Sport)\s*:\s*(.*)$/i.exec(t);
  let parentText = "";
  if (pm) { parentText = pm[2].trim(); t = t.slice(0, pm.index).trim(); out._label = pm[1].toLowerCase(); }
  const sizeList = (sizes && sizes.length ? sizes : QUICK_SIZES).slice().sort((a, b) => b.length - a.length);
  let rest;

  // 1. the name ends before "(digits)", else before the date, else before the first "("
  let m = /^(.+?)\s*\((\d{1,6})\)(?=\s|$|\()/.exec(t);
  if (m) { out.name = m[1]; out.reg = m[2]; rest = t.slice(m[0].length).trim(); }
  else {
    const dm = new RegExp(String.raw`(?:^|\s)(${QUICK_DATE_SRC})(?=\s|\(|$)`).exec(t);
    const pi = t.indexOf(" (");
    if (dm && dm.index > 0 && (pi < 0 || dm.index < pi)) { out.name = t.slice(0, dm.index); rest = t.slice(dm.index).trim(); }
    else if (pi > 0) { out.name = t.slice(0, pi); rest = t.slice(pi).trim(); }
    else if (t.length <= 80 && !/[.]/.test(t)) { out.name = t; rest = ""; }
    else { out.name = ""; rest = t; out.warnings.push("Could not tell where the name ends. Type the name in the Name box."); }
  }
  out.name = out.name.trim().replace(/[,;:-]+$/, "").replace(/[‘’`´]/g, "'").trim();   // curly quotes only in the name; the description stays as typed
  // a translation or alternate name in square brackets: "AE-Simfoniia Dozhdia [AE Rain Symphony]" -> name + alternate name (kept in the notes, searchable)
  const am = /^(.+?)\s*\[([^\[\]]+)\]$/.exec(out.name);
  if (am) { out.name = am[1].trim(); out.alt = am[2].trim(); }

  // 2. the date straight after the name / number
  m = new RegExp(String.raw`^(${QUICK_DATE_SRC})(?=\s|\(|$)`).exec(rest);
  if (m) {
    const d = parseQuickDate(m[1]);
    if (d.iso) { out.date = d.iso; out.dateWords = d.words; } else out.warnings.push(d.warning);
    rest = rest.slice(m[0].length).trim();
  }

  // 3. the hybridizer: a parenthesis straight after that
  m = /^\(([^()]*)\)\s*/.exec(rest);
  if (m) { out.hyb = quickHybridizers(m[1]); rest = rest.slice(m[0].length).trim(); }
  if (out.hyb.includes(";")) out.warnings.push(`More than one hybridizer was read: ${out.hyb}. Check that they are right.`);

  // 4. a closing parenthesis at the very end is the printed source reference, kept as a note
  m = /^(.+?)\s*\(([^()]*)\)\.?$/.exec(rest);
  if (m && m[2].trim()) { out.notes = `Printed as: ${m[2].trim()}`; rest = m[1].trim(); }
  else if (/^\(([^()]*)\)\.?$/.test(rest)) { out.notes = `Printed as: ${rest.replace(/^\(|\)\.?$/g, "").trim()}`; rest = ""; }

  // 5. the size class: the last word(s) of what is left
  const bare = rest.replace(/[.\s]+$/, "");
  for (const s of sizeList) {
    const sm = new RegExp(String.raw`(^|[\s.,;])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i").exec(bare);
    if (sm) { out.size = s; rest = bare.slice(0, sm.index + sm[1].length).replace(/[\s,;]+$/, ""); break; }
  }
  out.desc = rest.trim();
  if (out.alt) out.notes = [`Also printed as: ${out.alt}`, out.notes].filter(Boolean).join(" ");
  if (parentText) {
    if (out._label === "cross") {
      const c = parseQuickCross(parentText);
      out.seed = c.seed; out.pollen = c.pollen; out.cert = c.certainty;
      if (c.warning) out.warnings.push(c.warning);
    } else {
      const c = parseQuickCross(parentText);   // reuse the placeholder and (unsure) handling; a sport has ONE parent
      out.sport = c.seed; out.cert = c.certainty;
      if (parentText.split(/\s+[x×X]\s+/).length > 1) out.warnings.push(`A sport has one parent, but "${parentText}" has two. Use Cross: for a cross.`);
    }
  }
  delete out._label;
  return out;
}

/** Many entries: one per line (blank lines ignored). Returns [{ line, ...parseListing result }]. */
function parseListings(text, sizes) {
  return String(text || "").split(/\r?\n/).map((l) => l.replace(/[\u00a0\u202f\u2007]/g, " ").trim()).filter(Boolean)
    .map((line) => Object.assign(parseListing(line, sizes), { line }));
}

/* ------------------------------------------------------------------ Part 2: the page (many entries) */
const QUICK_KEY = "av_quick_draft_v2";
const QUICK_FIELDS = ["name", "reg", "date", "hyb", "seed", "pollen", "sport", "cert", "size", "desc", "notes"];
const QUICK_CHUNK = 100;   // the receiver accepts at most 100 rows per request
const quick = { sid: "", text: "", rows: [], defHyb: "", about: { name: "", contact: "", license: false }, msg: null, sending: false, progress: "", ready: false,
  photos: [], photoOk: false };   // photos: [{ uid, file, url, rowUid }] (files cannot be kept between visits)
let quickUid = 0, quickPhotoUid = 0;

function quickNewRow(parsed) {
  const f = {};
  for (const k of QUICK_FIELDS) f[k] = parsed[k] || "";
  return { uid: "r" + (++quickUid), line: parsed.line, f, warnings: parsed.warnings || [], touched: new Set(),
    existing_id: "", existing_name: "", ids: { seed: "", pollen: "", sport: "" } };
}

function quickSave() {
  try {
    localStorage.setItem(QUICK_KEY, JSON.stringify({ sid: quick.sid, text: quick.text, defHyb: quick.defHyb, about: quick.about,
      rows: quick.rows.map((r) => ({ ...r, touched: [...r.touched] })) }));
  } catch (_) { /* storage blocked: the page still works */ }
}
function quickLoad() {
  try {
    const d = JSON.parse(localStorage.getItem(QUICK_KEY) || "null");
    if (d) {
      quick.sid = d.sid || ""; quick.text = d.text || ""; quick.defHyb = d.defHyb || "";
      quick.about = { ...quick.about, ...d.about };
      quick.rows = (d.rows || []).map((r) => ({ ...quickNewRow({ line: r.line }), ...r, uid: "r" + (++quickUid), touched: new Set(r.touched || []) }));
    }
    if (!quick.about.name) {   // share the name and contact with the full form's draft
      const full = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (full && full.about) { quick.about.name = full.about.name || ""; quick.about.contact = full.about.contact || ""; }
    }
  } catch (_) { /* damaged draft: ignore */ }
}

let quickSizeCache = null;
function quickSizes() {
  if (!quickSizeCache) {
    let db = [];
    try { db = q("SELECT size_class AS s FROM cultivars WHERE size_class <> '' GROUP BY size_class HAVING count(*) >= 5").map((r) => r.s); } catch (_) { /* no database yet */ }
    quickSizeCache = [...new Set([...QUICK_SIZES, ...db])];
  }
  return quickSizeCache;
}

/** The pasted text changed: keep the rows (and their hand edits) whose line is unchanged, parse the others. */
function quickReparse() {
  const pool = new Map();
  for (const r of quick.rows) { if (!pool.has(r.line)) pool.set(r.line, []); pool.get(r.line).push(r); }
  quick.rows = parseListings(quick.text, quickSizes()).map((p) => {
    const old = pool.get(p.line);
    return old && old.length ? old.shift() : quickNewRow(p);
  });
  quickRematchPhotos();
}

/** Photos whose cultivar line is gone, or that were never matched, are matched again by file name. */
function quickRematchPhotos() {
  for (const p of quick.photos) {
    if (p.rowUid && quick.rows.some((r) => r.uid === p.rowUid)) continue;
    p.rowUid = "";
    for (const c of pkNameCandidates(p.file.name)) {
      const hit = quick.rows.find((r) => qkey(r.f.name) === qkey(c));
      if (hit) { p.rowUid = hit.uid; break; }
    }
  }
}

/* ---- checks (the database is read-only, so answers are remembered) */
const quickMemo = new Map();
function qmemo(key, fn) { if (!quickMemo.has(key)) quickMemo.set(key, fn()); return quickMemo.get(key); }
const qkey = (s) => clean(s).toLowerCase().replace(/[‘’]/g, "'");
function quickNameMatches(name) {
  return qmemo("n:" + qkey(name), () => q("SELECT id, name, kind, registered_date AS d, hybridizer_raw AS hyb FROM cultivars WHERE name = :n COLLATE NOCASE LIMIT 8", { n: clean(name).replace(/[‘’]/g, "'") }));
}
const quickRegOwner = (reg) => qmemo("r:" + reg, () => q1("SELECT id, name FROM cultivars WHERE registration_no = :r LIMIT 1", { r: reg }));
function quickPerson(h) {
  return qmemo("p:" + qkey(h), () => q1("SELECT id, name FROM people WHERE name = :h COLLATE NOCASE OR aliases LIKE :a LIMIT 1", { h, a: "%" + h.replace(/[%_]/g, "") + "%" }));
}
const effHyb = (r) => clean(r.f.hyb) || clean(quick.defHyb);

/** Everything the table shows about one row. batch = { names: Map(key -> count), regs: Map(reg -> count) } */
function quickRowInfo(r, batch) {
  const f = r.f, name = clean(f.name), info = { errors: [], parents: {} };
  if (!name) info.errors.push("Enter the cultivar name.");
  if (clean(f.reg) && !/^\d+$/.test(clean(f.reg))) info.errors.push("The AVSA registration number must be digits only.");
  if (name && batch.names.get(qkey(name)) > 1) info.errors.push("The same name is on another line of this list. Send each cultivar once.");
  if (/^\d+$/.test(clean(f.reg))) {
    const owner = quickRegOwner(clean(f.reg));
    const same = owner && r.existing_id && owner.id === r.existing_id;
    if (owner && !same) info.errors.push(`Registration number ${clean(f.reg)} already belongs to ${owner.name}. To correct that cultivar use the full form.`);
    if (batch.regs.get(clean(f.reg)) > 1) info.errors.push(`Registration number ${clean(f.reg)} is on more than one line.`);
  }
  info.sameName = name && !r.existing_id ? quickNameMatches(name) : [];
  const h = effHyb(r);
  info.person = h && !h.includes(";") ? quickPerson(h) : null;
  info.hyb = h;
  const sp = clean(f.sport), se = clean(f.seed), po = clean(f.pollen);
  if (sp && (se || po)) info.errors.push("A sport has one parent. Clear the sport parent, or the seed and pollen parents.");
  for (const [role, label, val] of [["seed", "Seed parent", se], ["pollen", "Pollen parent", po], ["sport", "Sport of", sp]]) {
    if (!val) continue;
    if (name && qkey(val) === qkey(name)) { info.errors.push(`${label} cannot be the cultivar itself.`); continue; }
    const chosen = r.ids[role];
    const m = quickNameMatches(val);
    const inBatch = batch.names.has(qkey(val));
    info.parents[role] = { label, val, matches: m, chosen,
      state: chosen ? "picked" : m.length > 1 ? "many" : m.length === 1 ? "db" : inBatch ? "batch" : "new" };
  }
  return info;
}

function quickBatch() {
  const names = new Map(), regs = new Map();
  for (const r of quick.rows) {
    const k = qkey(r.f.name), g = clean(r.f.reg);
    if (k) names.set(k, (names.get(k) || 0) + 1);
    if (g) regs.set(g, (regs.get(g) || 0) + 1);
  }
  return { names, regs };
}

function quickAllErrors() {
  const errors = [], batch = quickBatch();
  if (!quick.rows.length) errors.push("Paste at least one entry.");
  quick.rows.forEach((r, i) => { quickRowInfo(r, batch).errors.forEach((e) => errors.push(`Line ${i + 1}${clean(r.f.name) ? " (" + clean(r.f.name) + ")" : ""}: ${e}`)); });
  const perRow = new Map();
  quick.photos.forEach((p, i) => {
    if (!p.rowUid) errors.push(`Photo ${i + 1} (${p.file.name}): choose which cultivar it belongs to, or remove it.`);
    else perRow.set(p.rowUid, (perRow.get(p.rowUid) || 0) + 1);
  });
  for (const [uid, n] of perRow) if (n > PK_MAX_PER_CULTIVAR) { const r = quick.rows.find((x) => x.uid === uid); errors.push(`${clean(r && r.f.name)}: at most ${PK_MAX_PER_CULTIVAR} photos per cultivar.`); }
  if (quick.photos.length && !quick.photoOk) errors.push("Confirm that you took the photos or have permission to share them, or remove the photos.");
  if (!clean(quick.about.name)) errors.push("Enter your name under About you (it is used as the credit).");
  if (!quick.about.license) errors.push("Tick the agreement box under About you.");
  return errors;
}

/** One CSV row per line. photoNames = Map(rowUid -> [file names as sent]) fills the photo columns of the rows that have photos. */
function quickRows(photoNames) {
  return quick.rows.map((r, i) => {
    const f = r.f, row = Object.fromEntries(CSV_COLS.map((k) => [k, ""]));
    const parent = (role) => (r.ids[role] ? "id:" + r.ids[role] : clean(f[role]));
    const sport = clean(f.sport), cross = !sport && (clean(f.seed) || clean(f.pollen));
    return Object.assign(row, {
      submission_id: quick.sid, entry_no: String(i + 1), submitter_name: clean(quick.about.name), contact: clean(quick.about.contact),
      agreed_license: quick.about.license ? "yes" : "no", action: r.existing_id ? "update" : "new", existing_id: r.existing_id,
      name: clean(f.name), kind: "cultivar", hybridizers: effHyb(r).split(";").map(clean).filter(Boolean).join("; "),
      seed_parent: cross ? parent("seed") : "", pollen_parent: cross ? parent("pollen") : "", sport_of: sport ? parent("sport") : "",
      parent_certainty: sport || cross ? (clean(f.cert) || "known") : "",
      registration_no: clean(f.reg), registered_date: clean(f.date), size_class: clean(f.size), description: clean(f.desc),
      notes: clean(f.notes), listing_text: clean(r.line),
    }, quickPhotoCols(r, photoNames));
  });
}
function quickPhotoCols(r, photoNames) {
  const names = photoNames && photoNames.get(r.uid);
  if (!names || !names.length) return {};
  return { photo_files: names.join("|"), photo_credits: names.map(() => pipeSafe(quick.about.name)).join("|"), photo_permission: "yes" };
}

/* ---- rendering */
const qfield = (label, inner, hint) => `<div class="fld"><label><span>${label}</span>${inner}</label>${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
const qin = (r, k, attrs = "") => `<input data-r="${r.uid}" data-q="${k}" value="${esc(r.f[k])}" ${attrs}>`;

/** The format cheat sheet beside the paste box. */
function quickCheatSheet() {
  return `<aside class="cheat" aria-label="Format cheat sheet">
    <h2>Format cheat sheet</h2>
    <p class="sample"><span style="background:#cfe3ff">Abbey Road</span> <span style="background:#ffe0b8">(6488)</span> <span style="background:#d6f0c9">02/21/1987</span> <span style="background:#f6d3ee">(L. Hale)</span> <span style="background:#e1e1e1">Double blue. Quilted.</span> <span style="background:#fff1a8">Standard</span> <span style="background:#ffd0d0">Cross: Seed &times; Pollen</span></p>
    <ol>
      <li><span class="tag t1">1</span><span><strong>Name</strong>, with an alternate name in [brackets]</span></li>
      <li><span class="tag t2">2</span><span><strong>Registration number</strong> in parentheses (leave out if none)</span></li>
      <li><span class="tag t3">3</span><span><strong>Date</strong> as month/day/year</span></li>
      <li><span class="tag t4">4</span><span><strong>Hybridizer</strong> in parentheses (<code>/</code> or <code>&amp;</code> for several)</span></li>
      <li><span class="tag t5">5</span><span><strong>Description</strong>: bloom, color, foliage</span></li>
      <li><span class="tag t6">6</span><span><strong>Size</strong>: Miniature, Semiminiature, Small standard, Standard, Large, Trailer</span></li>
      <li><span class="tag t7">7</span><span><strong>Cross:</strong> seed parent (mother) <strong>&times;</strong> pollen parent (father). Or <strong>Sport of:</strong> Name</span></li>
    </ol>
    <p class="muted" style="margin:0">Only the name is required. Use <code>?</code> for an unknown parent. You can type <code>x</code> instead of &times;.</p>
    <details><summary>More about parents and sports</summary>
      <p>Each parent is checked: it is in the database, on another line of your list, new (added with no details, which you can fill in later), or it has several matches and you choose the one you mean.</p>
      <p>A sport has one parent: end the line with <code>Sport of: Name</code>. Add <code>(unsure)</code> or <code>(assumed)</code> after a parent if you are not certain.</p>
    </details>
    <details><summary>No number, date or hybridizer?</summary>
      <p>Without any of them the page cannot tell where the name ends. Type the name in the Name box of that line. Everything it cannot place stays in the description.</p>
    </details>
    <details><summary>License and photos</summary>
      <ul><li>The text is published under CC BY-NC-SA 4.0 with your name as the credit. A reviewer checks everything before it is added.</li>
        <li>Photos are optional: name each file after its cultivar (<code>Abbey Road.jpg</code>).</li>
        <li>To correct a cultivar that is already in the database, or to add more detail, use the <a href="#/submit">full form</a>.</li></ul>
    </details>
  </aside>`;
}

function renderQuick(app) {
  if (!quick.ready) { quickLoad(); quick.ready = true; }
  if (!quick.sid) quick.sid = makeSid();
  const pg = q1("SELECT title, body FROM pages WHERE slug = 'quick'");
  app.innerHTML = `<h1>Quick add: your cultivars</h1>
    <div class="prose lede">${pg ? renderProse(pg.body) : "<p>Paste your cultivars, one per line, in the AVSA First Class format and add the cross at the end. Check what we understood, then send.</p>"}</div>
    <datalist id="dl-qsize">${quickSizes().map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
    <form id="qform" novalidate onsubmit="return false">
      <div class="entry-grid">
        <section class="panel"><h2>Your list</h2>
          <p class="muted" style="margin:0 0 6px">Each line looks like this:</p>
          <p class="sample">Abbey Road (6488) 02/21/1987 (L. Hale) Double blue-purple/white ruffled edge. Variegated medium green, pink and white, quilted. Standard Cross: Rob's Ember Glow × Blue Boy</p>
          <div class="fld"><label><span>Paste or type your cultivars, one per line</span>
            <textarea id="q-text" rows="10" placeholder="Paste your list here, one cultivar per line.">${esc(quick.text)}</textarea></label>
            <span class="hint">Only the name is required. Date as month/day/year.</span></div>
          ${qfield("Hybridizer for every line that has none", `<input id="q-defhyb" value="${esc(quick.defHyb)}" autocomplete="off">`, "Surname, Given (for example Hale, L.). Leave empty if every line has its own.")}
        </section>
        ${quickCheatSheet()}
      </div>
      <section class="panel"><h2>What we understood</h2>
        <div id="q-summary"></div>
        <div id="q-rows"></div>
      </section>
      <section class="panel"><h2>Photos (optional)</h2>
        <p class="hint">Name each file after its cultivar (<code>Abbey Road.jpg</code>, <code>Abbey Road 2.jpg</code>) and it is matched to that line for you. JPEG, PNG or WebP. Your photos are shrunk and camera data, such as location, is removed.</p>
        <p><label class="btn secondary small">Choose photos<input type="file" id="q-photos" accept="image/*" multiple hidden></label></p>
        <div id="q-photo-list"></div>
      </section>
      <section class="panel"><h2>About you</h2>
        <div class="two">${qfield("Your name <span class=req>(required)</span>", `<input data-qa="name" value="${esc(quick.about.name)}" autocomplete="name">`, "Shown as the credit.")}
          ${qfield("Contact <span class=req>(optional)</span>", `<input data-qa="contact" value="${esc(quick.about.contact)}" autocomplete="email">`, "Email or other. Only the reviewer sees this; it is never published.")}</div>
        <label class="check"><input type="checkbox" data-qa="license"${quick.about.license ? " checked" : ""}><span>I agree that this information may be published under the
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a> license (attribution, non-commercial, share-alike) with credit.</span></label>
      </section>
      <section id="q-review" class="panel"></section>
    </form>`;
  wireQuick(app);
  renderQuickRows();
  renderQuickPhotos();
  refreshQuick();
}

function renderQuickPhotos() {
  const box = $("#q-photo-list");
  if (!box) return;
  box.innerHTML = quick.photos.length ? quick.photos.map((p) => `<div style="display:flex;gap:12px;align-items:center;border-top:1px solid var(--border);padding:8px 0">
      <img src="${p.url}" alt="" loading="lazy" style="width:64px;height:64px;object-fit:cover;border-radius:6px;flex:none">
      <div style="flex:1;min-width:0"><span class="muted">${esc(p.file.name)}</span><br>
        <select data-pphoto="${p.uid}"><option value="">Which cultivar?</option>${quick.rows.map((r) => `<option value="${r.uid}"${r.uid === p.rowUid ? " selected" : ""}>${esc(clean(r.f.name) || "(no name)")}</option>`).join("")}</select></div>
      <button type="button" class="secondary small" data-act="delphoto" data-pphoto="${p.uid}">Remove</button></div>`).join("")
    + `<label class="check"><input type="checkbox" data-qa="photoOk"${quick.photoOk ? " checked" : ""}><span>I took these photos or have permission to share them, and agree they may be published with my name as the credit.</span></label>` : "";
}

const PSTATE = {
  db: (p) => `in the database: <a href="#/c/${encodeURIComponent(p.matches[0].id)}" target="_blank" rel="noopener">${esc(p.matches[0].name)}</a>`,
  batch: () => "on another line of this list",
  new: () => "not in the database yet: it will be added as a parent with no details",
  picked: (p) => `chosen: <a href="#/c/${encodeURIComponent(p.chosen)}" target="_blank" rel="noopener">${esc(p.chosen)}</a>`,
};
function quickParentLine(r, role, p) {
  if (!p) return "";
  let h;
  if (p.state === "many") {
    h = `${p.matches.length} cultivars have this name. Choose the one you mean: <select data-r="${r.uid}" data-pick="${role}"><option value="">Choose…</option>${
      p.matches.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}${m.hyb ? " (" + esc(m.hyb) + ")" : ""}${m.d ? " " + esc(String(m.d).slice(0, 4)) : ""}</option>`).join("")}</select>`;
  } else h = PSTATE[p.state](p);
  return `<li>${esc(p.label)} <strong>${esc(p.val)}</strong>: ${h}</li>`;
}

function quickRowChecks(r, inf) {
  const f = r.f;
  const parts = [];
  if (r.warnings.length) parts.push(`<div class="note-box"><ul class="plain">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>`);
  if (inf.errors.length) parts.push(`<div class="error"><ul class="plain">${inf.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>`);
  if (r.existing_id) parts.push(`<div class="note-box">This will be added to the existing record <a href="#/c/${encodeURIComponent(r.existing_id)}" target="_blank" rel="noopener">${esc(r.existing_id)}</a>. <button type="button" class="secondary small" data-act="undup" data-r="${r.uid}">Make it a separate cultivar</button></div>`);
  else if (inf.sameName.length) parts.push(`<div class="note-box">A cultivar named <strong>${esc(clean(f.name))}</strong> is already in the database:
    <ul class="plain">${inf.sameName.map((d) => `<li><a href="#/c/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">${esc(d.name)}</a> <span class="muted">${esc(d.hyb || "")}</span>
      <button type="button" class="secondary small" data-act="samedup" data-r="${r.uid}" data-id="${esc(d.id)}">Add my details to this one</button></li>`).join("")}</ul>
    If yours is a different cultivar with the same name, carry on.</div>`);
  const pl = ["seed", "pollen", "sport"].map((k) => quickParentLine(r, k, inf.parents[k])).join("");
  if (pl) parts.push(`<ul class="plain qparents">${pl}</ul>`);
  return parts.join("");
}

function quickStatus(inf, r) {
  if (inf.errors.length) return `<span class="badge" style="background:#fde8e8;color:#9b1c1c">Fix</span>`;
  const open = Object.values(inf.parents).filter((p) => p.state === "new" || p.state === "many").length;
  return open || r.warnings.length ? `<span class="badge">Check</span>` : `<span class="badge">OK</span>`;
}

function quickDateHtml(r) {
  return r.f.date ? esc(dateWordsOf(r.f.date)) + ` <span class="muted">(stored as ${esc(r.f.date)})</span>` : "";
}

function renderQuickRows() {
  const box = $("#q-rows");
  if (!box) return;
  const batch = quickBatch();
  box.innerHTML = quick.rows.length ? quick.rows.map((r, i) => {
    const inf = quickRowInfo(r, batch);
    return `<div class="qrow" id="qr-${r.uid}" style="border-top:1px solid var(--border);padding:12px 0">
      <p class="qhead"><strong>${i + 1}.</strong> <span id="qs-${r.uid}">${quickStatus(inf, r)}</span> <span class="muted">${esc(clean(r.f.name))}</span>
        <button type="button" class="secondary small" data-act="del" data-r="${r.uid}" style="float:right">Remove</button></p>
      <div class="two">${qfield("Cultivar name <span class=req>(required)</span>", qin(r, "name", 'autocomplete="off"'))}
        ${qfield("AVSA registration number", qin(r, "reg", 'inputmode="numeric"'), "Empty if not registered.")}</div>
      <div class="two">${qfield("Date registered", qin(r, "date", 'type="date"'), `<span data-words="${r.uid}">${quickDateHtml(r)}</span>`)}
        ${qfield("Hybridizer", qin(r, "hyb", `autocomplete="off" placeholder="${esc(clean(quick.defHyb))}"`), `<span data-hyb="${r.uid}">${quickHybHint(inf)}</span>`)}</div>
      <div class="two">${qfield("Seed parent (mother)", qin(r, "seed", 'autocomplete="off"'))}
        ${qfield("Pollen parent (father)", qin(r, "pollen", 'autocomplete="off"'))}</div>
      <div class="two">${qfield("Or: sport of", qin(r, "sport", 'autocomplete="off"'))}
        ${qfield("How sure are you of the parentage?", `<select data-r="${r.uid}" data-q="cert">${[["", "Known"], ["assumed", "Assumed"], ["unsure", "Unsure"]].map(([v, l]) => `<option value="${v}"${r.f.cert === v ? " selected" : ""}>${l}</option>`).join("")}</select>`)}</div>
      <div class="two">${qfield("Size class", qin(r, "size", 'list="dl-qsize"'))}
        ${qfield("Notes", qin(r, "notes"))}</div>
      ${qfield("Description", `<textarea data-r="${r.uid}" data-q="desc" rows="2">${esc(r.f.desc)}</textarea>`)}
      <div id="qc-${r.uid}">${quickRowChecks(r, inf)}</div>
    </div>`;
  }).join("") : `<p class="muted">Nothing yet. Paste your list above.</p>`;
}
function quickHybHint(inf) {
  if (!inf.hyb) return "Surname, Given. Separate several with a semicolon.";
  if (inf.person) return `In the database as <a href="#/p/${encodeURIComponent(inf.person.id)}" target="_blank" rel="noopener">${esc(inf.person.name)}</a>.`;
  return inf.hyb.includes(";") ? "Several hybridizers." : "Not in the database yet: a reviewer adds this person.";
}
function dateWordsOf(iso) {
  const p = parseQuickDate(iso);
  return p.words || "";
}

/** Update only what depends on the row (so typing is never interrupted). */
function refreshQuickRow(uid) {
  const r = quick.rows.find((x) => x.uid === uid);
  if (!r) return;
  const inf = quickRowInfo(r, quickBatch());
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set("qc-" + uid, quickRowChecks(r, inf));
  set("qs-" + uid, quickStatus(inf, r));
  const w = document.querySelector(`[data-words="${uid}"]`);
  if (w) w.innerHTML = quickDateHtml(r);
  const h = document.querySelector(`[data-hyb="${uid}"]`);
  if (h) h.innerHTML = quickHybHint(inf);
}

function refreshQuick() {
  const batch = quickBatch(), errors = quickAllErrors();
  const infos = quick.rows.map((r) => quickRowInfo(r, batch));
  const set = (id, html) => { const el = $("#" + id); if (el) el.innerHTML = html; };
  const n = quick.rows.length;
  const parents = { db: 0, batch: 0, new: 0, many: 0 };
  const newNames = new Set();
  infos.forEach((inf) => Object.values(inf.parents).forEach((p) => {
    parents[p.state === "picked" ? "db" : p.state]++;
    if (p.state === "new") newNames.add(qkey(p.val));
  }));
  const parentCount = parents.db + parents.batch + parents.new + parents.many;
  const bad = infos.filter((x) => x.errors.length).length;
  const noHyb = quick.rows.filter((r) => !effHyb(r)).length;
  set("q-summary", n ? `<div class="note-box"><strong>${n}</strong> cultivar${n === 1 ? "" : "s"}${bad ? `, <strong>${bad}</strong> to fix` : ""}.
    ${parentCount ? `Parents named: ${parents.db} already in the database, ${parents.batch} in this list, <strong>${newNames.size}</strong> new name${newNames.size === 1 ? "" : "s"}${parents.many ? `, ${parents.many} to choose` : ""}.` : "No parents entered yet."}
    ${noHyb ? `<br>${noHyb} without a hybridizer.` : ""}</div>` : "");
  const m = quick.msg, chunks = Math.ceil(n / QUICK_CHUNK);
  set("q-review", `<h2>Send</h2>
    ${errors.length ? `<div class="error"><strong>Please fix before sending:</strong><ul>${errors.slice(0, 12).map((e) => `<li>${esc(e)}</li>`).join("")}${errors.length > 12 ? `<li>…and ${errors.length - 12} more</li>` : ""}</ul></div>` : `<p class="ok">Everything required is filled in.</p>`}
    ${SUBMIT_URL ? `<p><button type="button" class="qbtn" id="q-send"${errors.length || quick.sending ? " disabled" : ""}>${quick.sending ? "Sending…" : `Send my ${n === 1 ? "cultivar" : n + " cultivars"}`}</button>
      ${chunks > 1 ? `<span class="hint"> (sent in ${chunks} parts)</span>` : ""} ${quick.progress ? `<span class="muted">${esc(quick.progress)}</span>` : ""}</p>` : ""}
    <div id="q-msg" role="status" aria-live="polite">${m ? `<div class="${m.ok ? "note-box" : "error"}">${esc(m.text)}</div>` : ""}</div>
    ${m && m.ok ? `<p><button type="button" class="qbtn" id="q-another">Add more cultivars</button></p>` : ""}
    <p><button type="button" id="q-csv" class="qbtn${SUBMIT_URL ? " secondary" : ""}"${errors.length ? " disabled" : ""}>Download a copy (.csv)</button></p>
    ${quick.photos.length ? `<p class="hint">If you download instead of sending, also email the ${quick.photos.length} photo file${quick.photos.length === 1 ? "" : "s"} to the project.</p>` : ""}
    <p class="hint">More photos later? Use <a href="#/photos">Send photos</a>. Need more detail for these cultivars? <button type="button" class="linklike" id="q-full"${n ? "" : " disabled"}>Continue in the full form</button> (every line is carried over; photos are not, so choose them again there).
      <button type="button" class="linklike" id="q-clear">Start over</button></p>
    <div class="hp" aria-hidden="true"><label>Leave this empty<input tabindex="-1" autocomplete="off" id="q-hp"></label></div>`);
}

function wireQuick(app) {
  const form = $("#qform", app);
  const text = $("#q-text", app);
  text.addEventListener("input", () => { quick.text = text.value; quickReparse(); quickSave(); renderQuickRows(); renderQuickPhotos(); refreshQuick(); });
  $("#q-photos", app).addEventListener("change", (ev) => {
    for (const file of ev.target.files) {
      if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(file.name)) continue;
      quick.photos.push({ uid: "qp" + (++quickPhotoUid), file, url: URL.createObjectURL(file), rowUid: "" });
    }
    ev.target.value = ""; quickRematchPhotos(); renderQuickPhotos(); refreshQuick();
  });
  form.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.id === "q-defhyb") { quick.defHyb = t.value; quick.rows.forEach((r) => refreshQuickRow(r.uid)); }
    else if (t.dataset.q && t.dataset.r) {
      const r = quick.rows.find((x) => x.uid === t.dataset.r);
      if (!r) return;
      r.f[t.dataset.q] = t.value; r.touched.add(t.dataset.q);
      if (t.dataset.q === "name" && clean(r.f.name) !== clean(r.existing_name)) r.existing_id = "";
      if (["seed", "pollen", "sport"].includes(t.dataset.q)) r.ids[t.dataset.q] = "";
      refreshQuickRow(r.uid);
    } else if (t.dataset.qa) {
      if (t.dataset.qa === "photoOk") quick.photoOk = t.checked; else quick.about[t.dataset.qa] = t.type === "checkbox" ? t.checked : t.value;
    } else return;
    quickSave(); refreshQuick();
  });
  form.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.pphoto) {
      const p = quick.photos.find((x) => x.uid === t.dataset.pphoto);
      if (p) { p.rowUid = t.value; refreshQuick(); }
    } else if (t.dataset.pick) {
      const r = quick.rows.find((x) => x.uid === t.dataset.r);
      if (r) { r.ids[t.dataset.pick] = t.value; refreshQuickRow(r.uid); quickSave(); refreshQuick(); }
    }
  });
  form.addEventListener("click", (ev) => {
    const t = ev.target;
    const row = t.dataset.r ? quick.rows.find((x) => x.uid === t.dataset.r) : null;
    if (t.id === "q-send") quickSend();
    else if (t.id === "q-another") quickReset(false);
    else if (t.id === "q-csv") quickDownload();
    else if (t.id === "q-full") quickToFullForm();
    else if (t.id === "q-clear") { if (confirm("Clear everything on this page?")) quickReset(true); }
    else if (t.dataset.act === "samedup" && row) { row.existing_id = t.dataset.id; row.existing_name = row.f.name; quickSave(); refreshQuickRow(row.uid); refreshQuick(); }
    else if (t.dataset.act === "delphoto") {
      const p = quick.photos.find((x) => x.uid === t.dataset.pphoto);
      if (p) { URL.revokeObjectURL(p.url); quick.photos = quick.photos.filter((x) => x !== p); renderQuickPhotos(); refreshQuick(); }
    }
    else if (t.dataset.act === "undup" && row) { row.existing_id = ""; quickSave(); refreshQuickRow(row.uid); refreshQuick(); }
    else if (t.dataset.act === "del" && row) {
      quick.rows = quick.rows.filter((x) => x !== row);
      // drop the line from the text box too, so the next edit does not bring it back
      const lines = quick.text.split(/\r?\n/), k = lines.findIndex((l) => l.replace(/[   ]/g, " ").trim() === row.line);
      if (k >= 0) { lines.splice(k, 1); quick.text = lines.join("\n"); text.value = quick.text; }
      quickRematchPhotos(); quickSave(); renderQuickRows(); renderQuickPhotos(); refreshQuick();
    }
  });
}

function quickReset(clearAbout) {
  quick.photos.forEach((p) => URL.revokeObjectURL(p.url));
  Object.assign(quick, { sid: makeSid(), text: "", rows: [], msg: null, sending: false, progress: "", photos: [], photoOk: false });
  if (clearAbout) { quick.about = { name: "", contact: "", license: false }; quick.defHyb = ""; }
  quickSave(); renderQuick($("#app"));
}

function quickDownload() {
  if (quickAllErrors().length) { refreshQuick(); return; }
  const blob = new Blob(["﻿" + toCsv(quickRows(), CSV_COLS)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `submission-${quick.sid}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Hand every line to the full form as entries (for cultivars that need more detail, such as photos). */
function quickToFullForm() {
  if (!sub.entries.length) loadDraft();
  if (!sub.sid) sub.sid = makeSid();
  const made = quick.rows.map((r) => {
    const f = r.f, sport = clean(f.sport), cross = !sport && (clean(f.seed) || clean(f.pollen));
    const ref = (role) => (r.ids[role] ? { text: clean(f[role]), id: r.ids[role], ambiguous: true } : { text: clean(f[role]), id: "" });
    return Object.assign(newEntry(), {
      name: clean(f.name), reg: clean(f.reg), regdate: clean(f.date), hyb: effHyb(r), size: clean(f.size),
      desc: clean(f.desc), notes: clean(f.notes), existing_id: r.existing_id,
      origin: sport ? "sport" : cross ? "cross" : "unknown", seed: ref("seed"), pollen: ref("pollen"), sport: ref("sport"),
      certainty: clean(f.cert) || "known",
    });
  });
  if (clean(quick.about.name) && !clean(sub.about.name)) sub.about.name = quick.about.name;
  if (clean(quick.about.contact) && !clean(sub.about.contact)) sub.about.contact = quick.about.contact;
  sub.entries = sub.entries.filter((x) => clean(x.name) || clean(x.desc)).concat(made);
  sub.open = new Set(made.length === 1 ? [made[0].uid] : []);
  saveDraft();
  location.hash = "#/submit";
}

/** Send in parts: at most QUICK_CHUNK rows and PK_PER_REQUEST photos each. Each part has its own submission id (the receiver numbers rows from 1 in every request). */
async function quickSend() {
  if (quick.sending) return;
  if (quickAllErrors().length) { refreshQuick(); return; }
  quick.sending = true; quick.msg = null; quick.progress = ""; refreshQuick();
  const total = quick.photos.length;
  let cur = { idx: [], photos: [], names: new Map(), bytes: 0 }, sent = 0, sentPhotos = 0, req = 0;
  const flush = async () => {
    if (!cur.idx.length) return;
    req++;
    const sid = req === 1 ? quick.sid : `${quick.sid}-${req}`;
    const rowNo = new Map(cur.idx.map((i, j) => [quick.rows[i].uid, j + 1]));
    const files = [];
    cur.photos.forEach((p) => {
      const name = pkFileName(sid, req, rowNo.get(p.rowUid), (cur.names.get(p.rowUid) || []).length + 1, p.file);
      if (!cur.names.has(p.rowUid)) cur.names.set(p.rowUid, []);
      cur.names.get(p.rowUid).push(name);
      files.push({ name, data: p.data });
    });
    const all = quickRows(cur.names);
    const rows = cur.idx.map((i, j) => ({ ...all[i], submission_id: sid, entry_no: String(j + 1) }));
    const hp = $("#q-hp");
    await pkPost({ v: 1, sid, hp: hp ? hp.value : "", rows, photos: files }, sent ? `${sent} cultivar${sent === 1 ? "" : "s"}` : "");
    sent += rows.length; sentPhotos += files.length;
    cur = { idx: [], photos: [], names: new Map(), bytes: 0 };
  };
  try {
    for (let i = 0; i < quick.rows.length; i++) {
      const r = quick.rows[i];
      const mine = quick.photos.filter((p) => p.rowUid === r.uid);
      const enc = [];
      for (const p of mine) {
        quick.progress = `Preparing photo ${sentPhotos + cur.photos.length + enc.length + 1} of ${total}…`; refreshQuick();
        enc.push({ rowUid: r.uid, file: p.file, data: await pkEncode(p.file) });
      }
      const bytes = enc.reduce((n, p) => n + p.data.length, 0);
      if (cur.idx.length && (cur.idx.length >= QUICK_CHUNK || cur.photos.length + enc.length > PK_PER_REQUEST || cur.bytes + bytes > PK_MAX_BASE64)) await flush();
      cur.idx.push(i); cur.photos.push(...enc); cur.bytes += bytes;
    }
    await flush();
    quick.msg = { ok: true, text: `Thank you! Your ${sent === 1 ? "cultivar was" : sent + " cultivars were"} received${sentPhotos ? ` with ${sentPhotos} photo${sentPhotos === 1 ? "" : "s"}` : ""}. Your reference is ${quick.sid}. A reviewer will check ${sent === 1 ? "it" : "them"} before anything is added.` };
  } catch (err) {
    quick.msg = { ok: false, text: err.message };
  }
  quick.sending = false; quick.progress = "";
  refreshQuick();
}
