/* Saintpaulia Ancestry: read-only front end. SQLite runs in the browser via sql.js.
 * Routes (hash based, shareable):
 *   #/                      search + browse         (#/?q=rob&size=Miniature&page=2)
 *   #/c/<cultivar id>       cultivar page + lineage graph
 *   #/p/<person id>         hybridizer page
 *   #/species               species grouped by AVSA code
 *   #/about                 project history
 *   #/downloads             downloadable files (list: DOWNLOADS below)
 *   #/submit                contributor form (submit.js)
 *   #/photos                send photos of cultivars already in the database (photos.js)
 *   #/quick                 quick add: one cultivar from an AVSA-style list entry (quickadd.js)
 */
"use strict";

const DB_URL = "avancestry.sqlite";
// Files offered on #/downloads. To add one: put the file under site/downloads/ (or generate it in the
// deploy workflow) and add an entry here. An entry whose file is missing is listed as "not available".
const DOWNLOADS = [
  {
    title: "Ancestry data (Excel)",
    file: "downloads/AfricanVioletAncestry.xlsx",
    format: "Excel workbook (.xlsx)",
    text: "Every cultivar with at least one recorded parent, with its seed parent, pollen parent and hybridizer, " +
      "on the Ancestry sheet. The Sports sheet lists each sport with the cultivar it is a sport of. " +
      "The About sheet explains the columns.",
  },
];
const PAGE_SIZE = 40;
const MAX_GRAPH_NODES = 220;
const MAX_FAN = 8;  // most children drawn under one parent; the full list is on the page

let db = null;
let SQLJS = null;     // the sql.js module (needed again when the old names are attached)
let oldDb = null;
let IMG_BASE = ""; // where photo files are served from (database meta: image_base_url)
let cy = null;

/* ------------------------------------------------------------------ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Number(n).toLocaleString("en-US");

/** Run a query; params is a plain object like {id: "x"} (":" prefix added for sql.js). */
function q(sql, params = {}) {
  const stmt = db.prepare(sql);
  const bound = {};
  for (const [k, v] of Object.entries(params)) bound[":" + k] = v;
  stmt.bind(bound);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}
const q1 = (sql, params) => q(sql, params)[0] ?? null;

function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean), params: new URLSearchParams(query) };
}
function hashFor(path, params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== "" && v != null && v !== false) p.set(k, v === true ? "1" : v);
  const s = p.toString();
  return "#" + path + (s ? "?" + s : "");
}

// The last search (filters, query, page), so "Search" links on cultivar and hybridizer pages return to it.
let lastSearch = "#/";
try { lastSearch = sessionStorage.getItem("lastSearch") || "#/"; } catch (e) { /* storage may be blocked */ }
const searchHref = () => lastSearch;

/* ------------------------------------------------------------------ boot */
// Download the database with a progress bar. The bytes counted are the unpacked ones (the server sends the file gzipped),
// so the total is the size remembered from the last visit, or a rough guess on the first one.
const DB_GUESS_BYTES = 38600000;
async function fetchDb(onProgress, url = DB_URL, opts = { cache: "no-cache" }) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error("Could not load " + url.split("?")[0] + " (HTTP " + res.status + ")");
  if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(got);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
async function boot() {
  const app = $("#app");
  let known = DB_GUESS_BYTES;
  try { known = parseInt(localStorage.getItem("dbBytes"), 10) || DB_GUESS_BYTES; } catch (e) { /* storage may be blocked */ }
  app.innerHTML = `<div class="loading"><p class="muted" id="load-text">Loading the database&hellip;</p>
    <progress id="load-bar" max="100" value="0" aria-label="Loading the database" style="width:100%;max-width:26rem"></progress></div>`;
  const text = $("#load-text"), bar = $("#load-bar");
  const showStep = (msg, pct) => { if (text) text.textContent = msg; if (bar && pct != null) bar.value = pct; };
  try {
    showStep("Loading the search engine…", 0);
    const SQL = SQLJS = await initSqlJs({ locateFile: (f) => "vendor/" + f });
    let lastShown = 0;
    const bytes = await fetchDb((got) => {
      if (got - lastShown < 200000) return; // update about every 0.2 MB
      lastShown = got;
      showStep(`Loading the database… ${(got / 1048576).toFixed(1)} MB of about ${(known / 1048576).toFixed(0)} MB`, Math.min(99, (got / known) * 100));
    });
    try { localStorage.setItem("dbBytes", String(bytes.length)); } catch (e) { /* storage may be blocked */ }
    showStep("Opening the database…", 100);
    await new Promise((r) => setTimeout(r, 0)); // let the browser paint the message before the (blocking) open
    db = new SQL.Database(bytes);
  } catch (err) {
    const file = location.protocol === "file:";
    app.innerHTML = `<div class="error" role="alert"><strong>The database could not be loaded.</strong><br>
      ${esc(err.message || err)}<br>
      ${file ? "This page was opened as a file. Browsers block loading the database that way. Run <code>python scripts/serve.py</code> and open the address it prints." : ""}</div>`;
    return;
  }
  const ib = q1("SELECT value FROM meta WHERE key='image_base_url'");
  IMG_BASE = ib ? ib.value : "";
  const built = q1("SELECT value FROM meta WHERE key='built_at'");
  if (built) $("#footer").insertAdjacentHTML("beforeend", ` <span class="muted">Database built ${esc(built.value)}.</span>`);
  window.addEventListener("hashchange", () => route());
  route();
  // The old names (1963 list, old supplement-only names) are a second file: load it quietly once the page is up.
  if (OLD.needed()) (window.requestIdleCallback || ((f) => setTimeout(f, 800)))(() => ensureOld().then(() => { if (OLD.state === "ready") refreshAfterOld(); }, () => {}), { timeout: 4000 });
}

/* ------------------------------------------------------------------ the old names (second database file) */
// The build splits the database in two: avancestry.sqlite (everything except the names hidden by default) and
// avancestry-old.sqlite (the 1963-only and old supplement-only names; none of them has parents, children or sports).
// The page opens on the first file; the second is ATTACHed in the background. Temp views with the table names then
// show both files together, so the rest of the code does not need to know about the split.
const SPLIT_TABLES = ["cultivars", "cultivar_list", "cultivar_hybridizers", "cultivar_links", "external_photos", "images"];
const OLD = { state: "idle", promise: null, error: null, got: 0, listener: null, needed() { return this.state === "idle" && metaValue("part") === "main"; } };
function metaValue(key) { const r = db && q1("SELECT value FROM meta WHERE key = :k", { k: key }); return r ? r.value : null; }
function ensureOld() {
  if (OLD.state === "ready" || OLD.state === "failed") return Promise.resolve();
  if (metaValue("part") !== "main") { OLD.state = "ready"; return Promise.resolve(); } // a complete database: nothing to load
  if (OLD.promise) return OLD.promise;
  OLD.state = "loading";
  OLD.promise = (async () => {
    try {
      const built = metaValue("built_at") || "";
      const bytes = await fetchDb((got) => { OLD.got = got; if (OLD.listener) OLD.listener(got); }, "avancestry-old.sqlite?v=" + encodeURIComponent(built), { priority: "low" });
      await new Promise((r) => setTimeout(r, 0));
      oldDb = new SQLJS.Database(bytes);
      db.run(`ATTACH DATABASE '${oldDb.filename}' AS old`);
      for (const t of SPLIT_TABLES) db.run(`CREATE TEMP VIEW ${t} AS SELECT * FROM main.${t} UNION ALL SELECT * FROM old.${t}`);
      // the database's own views must see the combined tables: recreate them as temp views (temp objects win)
      for (const v of q("SELECT sql FROM main.sqlite_master WHERE type = 'view'")) db.run(v.sql.replace(/^\s*CREATE\s+VIEW/i, "CREATE TEMP VIEW"));
      _stats = null; _sizes = null;
      OLD.state = "ready";
    } catch (err) {
      OLD.state = "failed"; OLD.error = err; OLD.promise = null;
      console.error(err);
    }
  })();
  return OLD.promise;
}
/** The page changed under the visitor's feet while the old names loaded: refresh only what shows hidden-match counts. */
function refreshAfterOld() {
  const { parts } = parseHash();
  if (!parts[0] || parts[0] === "advanced") route(true);
}
/** Loading screen with progress while a page needs the old names and they are not here yet. */
function waitForOld(app) {
  app.innerHTML = `<div class="loading"><p class="muted" id="load-text">Loading the older names&hellip;</p>
    <progress id="load-bar" max="100" value="0" aria-label="Loading the older names" style="width:100%;max-width:26rem"></progress></div>`;
  const known = 12400000;
  OLD.listener = (got) => { const t = $("#load-text"), b = $("#load-bar"); if (t) t.textContent = `Loading the older names… ${(got / 1048576).toFixed(1)} MB`; if (b) b.value = Math.min(99, (got / known) * 100); };
  ensureOld().then(() => { OLD.listener = null; route(); });
  OLD.listener(OLD.got);
}

function route(keepScroll) {
  const { parts, params } = parseHash();
  const app = $("#app");
  // pages that need the old names: a record that is not in the first file, a hybridizer's full list, and searches with
  // the "include old names" boxes ticked
  if (OLD.state !== "ready" && OLD.state !== "failed" && metaValue("part") === "main") {
    const missing = parts[0] === "c" && parts[1] && !q1("SELECT 1 AS x FROM cultivars WHERE id = :id", { id: decodeURIComponent(parts[1]) });
    const wants = (!parts[0] || parts[0] === "advanced") && (params.get("old") || params.get("supp"));
    if (missing || parts[0] === "p" || wants) { waitForOld(app); return; }
  }
  if (cy) { cy.destroy(); cy = null; }
  const lb = $("#lightbox");
  if (lb && lb.open) lb.close();
  try {
    if (parts[0] === "c" && parts[1]) renderCultivar(app, decodeURIComponent(parts[1]));
    else if (parts[0] === "p" && parts[1]) renderPerson(app, decodeURIComponent(parts[1]), params);
    else if (parts[0] === "species") renderSpecies(app);
    else if (parts[0] === "advanced") renderAdvanced(app, params);
    else if (parts[0] === "about") renderAbout(app);
    else if (parts[0] === "downloads") renderDownloads(app);
    else if (parts[0] === "submit") renderSubmit(app);   // submit.js
    else if (parts[0] === "quick") renderQuick(app);     // quickadd.js
    else if (parts[0] === "photos") renderPhotos(app);   // photos.js
    else renderSearch(app, params);
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="error" role="alert">Something went wrong showing this page: ${esc(err.message)}</div>`;
  }
  document.title = ($("h1", app)?.textContent ? $("h1", app).textContent + " – " : "") + "Saintpaulia Ancestry";
  if (!route.first) route.first = true; else if (!keepScroll) window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------ shared bits */
// `kind` is an internal data label: never show it raw. "stub" = a name that appears only as a parent.
const KIND_LABEL = { stub: "parent only", seedling: "seedling", species: "species", unknown: "unknown" };
const kindLabel = (k) => KIND_LABEL[k] || k;
function badges(r) {
  const b = [];
  if (r.kind && r.kind !== "cultivar") b.push(`<span class="badge kind">${esc(kindLabel(r.kind))}</span>`);
  if (r.is_sport) b.push(`<span class="badge">sport</span>`);
  if (r.has_description) b.push(`<span class="badge">description</span>`);
  if (r.has_photo) b.push(`<span class="badge">photo</span>`);
  if (r.has_link_photo) b.push(`<span class="badge" title="Links to a photo on another site">photo link</span>`);
  if (r.in_masterlist_1963) b.push(`<span class="badge">1963 list</span>`);
  if (r.has_ancestry) b.push(`<span class="badge">ancestry</span>`);
  if (r.registration_no) b.push(`<span class="badge">AVSA #${esc(r.registration_no)}</span>`);
  else if (r.registered_1963) b.push(`<span class="badge">registered by 1963</span>`);
  return b.length ? `<div class="badges">${b.join("")}</div>` : "";
}
/** Link to the page of the HathiTrust scan of the 1963 book (scan sequence = printed page + 2). */
function scanLink(listing) {
  const m = /p\. (\d+)/.exec(listing || "");
  return m ? ` &middot; <a href="https://babel.hathitrust.org/cgi/pt?id=coo.31924019134067&amp;seq=${parseInt(m[1], 10) + 2}" rel="noopener" target="_blank">view the page</a>` : "";
}
const photoUrl = (f) => IMG_BASE + "photos/" + encodeURIComponent(f);
const thumbUrl = (f) => IMG_BASE + "thumbs/" + encodeURIComponent(f);
/** The 72 px thumbnail of a photo file ('' when there is none); used by search cards and the species page. */
const thumbImg = (file) => file ? `<img class="thumb" src="${esc(thumbUrl(file))}" alt="" loading="lazy" width="72" height="72" onerror="this.remove()">` : "";
function card(r) {
  const meta = [r.hybridizers, r.size_class, r.color, r.registered_year ? "registered " + r.registered_year : ""].filter(Boolean);
  const thumb = thumbImg(r.photo);
  return `<li class="card${thumb ? " has-thumb" : ""}">${thumb}<div class="card-body">
    <a class="title" href="#/c/${encodeURIComponent(r.id)}">${esc(r.name)}</a>
    ${meta.length ? `<div class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join("")}</div>` : ""}
    ${badges(r)}</div></li>`;
}
function linkCultivar(id, name) { return `<a href="#/c/${encodeURIComponent(id)}">${esc(name)}</a>`; }

/** Words in the user's text (letters/digits only, so nothing can break the FTS query syntax). */
function searchWords(text) {
  return (text.match(/[\p{L}\p{N}]+/gu) || []).slice(0, 12);
}
/** One FTS4 prefix term per word. Anywhere: "baby*" (quoted, so AND/OR/NOT stay literal words). Limited to one
 *  column: name:baby* (FTS4 does not accept a quoted term after a column name; the words are letters/digits only). */
const ftsTerms = (words, col) => words.map((w) => (col ? `${col}:${w}*` : `"${w}*"`));

// Advanced-search parameters (URL keys) and what they mean; see renderAdvanced.
const ADV_KEYS = ["nm", "hy", "co", "tx", "y1", "y2", "pa", "sd", "po", "rg", "sort"];
let _stats = null, _sizes = null; // the same on every search: computed once

/* ------------------------------------------------------------------ search page */
function renderSearch(app, params) {
  lastSearch = location.hash && location.hash !== "#" ? location.hash : "#/";
  try { sessionStorage.setItem("lastSearch", lastSearch); } catch (e) { /* ignore */ }
  const state = {
    q: (params.get("q") || "").trim(),
    size: params.get("size") || "",
    all: params.get("all") === "1",
    sport: params.get("sport") === "1",
    anc: params.get("anc") === "1",
    desc: params.get("desc") === "1",
    photo: params.get("photo") === "1",
    plink: params.get("plink") === "1", // has a photo here OR a link to a photo on another site
    old: params.get("old") === "1", // include names found only in the 1963 Master List (hidden by default)
    supp: params.get("supp") === "1", // include old unregistered names found only in the 1964-2002 supplements (hidden by default)
    wide: params.get("wide") === "1", // multi-word search: also show matches outside the name
    page: Math.max(1, parseInt(params.get("page") || "1", 10) || 1),
  };
  for (const k of ADV_KEYS) state[k] = (params.get(k) || "").trim();
  const t0 = performance.now();

  // ---- filters that do not depend on the text search
  const where = [];
  const bind = {};
  if (state.size) { where.push("l.size_class = :size"); bind.size = state.size; }
  if (state.sport) where.push("l.is_sport = 1");
  if (state.anc) where.push("l.has_ancestry = 1");
  if (state.desc) where.push("l.has_description = 1");
  if (state.photo) where.push("l.has_photo = 1");
  if (state.plink) where.push("(l.has_photo = 1 OR l.has_link_photo = 1)");
  if (state.rg === "1") where.push("l.registration_no IS NOT NULL");
  const y1 = parseInt(state.y1, 10), y2 = parseInt(state.y2, 10);
  if (y1) { where.push("l.registered_year >= :y1"); bind.y1 = y1; }
  if (y2) { where.push("l.registered_year <= :y2"); bind.y2 = y2; }
  const plain = (s) => s.replace(/[%_\\]/g, " ").trim();
  for (const [key, role] of [["pa", null], ["sd", "seed"], ["po", "pollen"]]) {
    if (!state[key]) continue;
    where.push(`EXISTS (SELECT 1 FROM edges e JOIN cultivars pc ON pc.id = e.parent_id WHERE e.child_id = l.id
                        AND pc.name LIKE '%' || :${key} || '%'${role ? ` AND e.role = '${role}'` : ""})`);
    bind[key] = plain(state[key]);
  }

  // ---- text search
  const words = searchWords(state.q);
  const reg = /^\d{3,6}$/.test(state.q) ? parseInt(state.q, 10) : null;
  const nmWords = searchWords(state.nm);
  const advFts = [...ftsTerms(nmWords, "name"), ...ftsTerms(searchWords(state.hy), "hybridizers"),
    ...ftsTerms(searchWords(state.co), "color"), ...ftsTerms(searchWords(state.tx))];
  const hasText = !!(words.length || advFts.length);
  const useFts = hasText && !reg;
  // each file has its own index; with the old names attached the matches of both are combined.
  // CROSS JOIN fixes the loop order (index first): with a plain JOIN SQLite flattens the UNION into the ORDER BY and runs the
  // MATCH once per record (13 s per search with both files attached instead of 10 ms).
  const ftsPart = (s) => `SELECT l.* FROM ${s}cultivars_fts CROSS JOIN ${s}cultivar_list l ON l.rid = cultivars_fts.docid WHERE cultivars_fts MATCH :m`;
  const from = useFts ? (OLD.state === "ready" && oldDb ? `(${ftsPart("main.")} UNION ALL ${ftsPart("old.")}) l` : `(${ftsPart("")}) l`) : "cultivar_list l";
  if (reg) { where.push("l.registration_no = :reg"); bind.reg = reg; }

  // Which kinds of record are shown by default, and how many more matches each hidden group holds.
  const K = state.all ? "1" : "l.kind = 'cultivar'";
  const A = state.old ? "1" : "l.only_1963 = 0";
  const B = state.supp ? "1" : "l.only_supp_unreg = 0";
  const counts = (mainFts) => {
    const m = [...mainFts, ...advFts];
    const w = [...where];
    const b = useFts ? { ...bind, m: m.join(" ") } : bind;
    const sum = (e) => `coalesce(sum(${e}), 0)`;
    const r = q1(`SELECT ${sum(`${K} AND ${A} AND ${B}`)} AS total, ${sum(`NOT (${K}) AND ${A} AND ${B}`)} AS hk,
                         ${sum(`(${K}) AND NOT (${A}) AND ${B}`)} AS h63, ${sum(`(${K}) AND (${A}) AND NOT (${B})`)} AS hs
                  FROM ${from} ${w.length ? "WHERE " + w.join(" AND ") : ""}`, b);
    return { ...r, any: r.total + r.hk + r.h63 + r.hs, where: w, bind: b };
  };
  // Several words: names that contain ALL the words (the phrase first, other word order after it) come first
  // and, when there are any, are the only matches shown; "Show N more" widens to descriptions, hybridizers etc.
  let c, moreElsewhere = 0;
  if (words.length > 1 && !state.wide && !reg) {
    c = counts(ftsTerms(words, "name"));
    if (c.total > 0) moreElsewhere = counts(ftsTerms(words)).total - c.total;
    else c = counts(ftsTerms(words));
  } else {
    c = counts(reg ? [] : ftsTerms(words));
  }
  const rankWords = words.length ? words : nmWords;
  const phrase = rankWords.join(" ").toLowerCase();
  const sortSql = { new: "l.registered_year IS NULL, l.registered_year DESC, ", old: "l.registered_year IS NULL, l.registered_year ASC, " }[state.sort] || "";
  let order = sortSql + "l.name COLLATE NOCASE, l.id", orderBind = {};
  if (rankWords.length && !reg) {
    // FTS4 has no relevance ranking: name starts with the phrase, then contains it, then contains the first word
    order = sortSql + "CASE WHEN l.name LIKE :ph || '%' THEN 0 WHEN l.name LIKE '%' || :ph || '%' THEN 1 WHEN l.name LIKE '%' || :w1 || '%' THEN 2 ELSE 3 END, l.name COLLATE NOCASE, l.id";
    orderBind = { ph: phrase, w1: rankWords[0] };
  }
  const total = c.total;
  const rowWhere = [...c.where, K, A, B].filter((x) => x !== "1");
  const rows = q(`SELECT l.* FROM ${from} ${rowWhere.length ? "WHERE " + rowWhere.join(" AND ") : ""} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ${(state.page - 1) * PAGE_SIZE}`, { ...c.bind, ...orderBind });
  const searching = hasText || !!reg;
  const hidden = searching ? c.hk : 0, hidden63 = searching ? c.h63 : 0, hiddenSupp = searching ? c.hs : 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (!_sizes) _sizes = q("SELECT DISTINCT size_class AS s FROM cultivars WHERE size_class IS NOT NULL ORDER BY 1").map((r) => r.s);
  // header numbers: precomputed by the build (the old names are loaded later, so counting them here would be wrong)
  if (!_stats) {
    const m = (k) => parseInt(metaValue(k), 10);
    _stats = isNaN(m("stat_n")) ? q1(`SELECT coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0), 0) AS n,
                        coalesce(sum(only_1963 = 1), 0) AS old, coalesce(sum(only_supp_unreg = 1), 0) AS supp,
                        coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0 AND has_ancestry), 0) AS a,
                        coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0 AND has_description), 0) AS d
                      FROM cultivar_list`) : { n: m("stat_n"), old: m("stat_old"), supp: m("stat_supp"), a: m("stat_anc"), d: m("stat_desc") };
  }
  const st = _stats, sizes = _sizes;
  const ms = Math.round(performance.now() - t0);

  const cur = { q: state.q, size: state.size, all: state.all, sport: state.sport, anc: state.anc, desc: state.desc, photo: state.photo, plink: state.plink, old: state.old, supp: state.supp, wide: state.wide };
  for (const k of ADV_KEYS) cur[k] = state[k];
  const mk = (o) => hashFor("/", { ...cur, ...o });
  const hasAdv = ADV_KEYS.some((k) => state[k]);
  const ADV_LABEL = { nm: "name contains", hy: "hybridizer", co: "color", tx: "text", y1: "registered from", y2: "registered to", pa: "any parent", sd: "seed parent", po: "pollen parent" };
  const chips = ADV_KEYS.filter((k) => ADV_LABEL[k] && state[k]).map((k) => `<span class="chip">${ADV_LABEL[k]}: ${esc(state[k])}</span>`)
    .concat(state.rg === "1" ? ['<span class="chip">AVSA-registered only</span>'] : [],
      state.sort ? [`<span class="chip">sorted by registration year, ${state.sort === "new" ? "newest" : "oldest"} first</span>`] : []);

  app.innerHTML = `
    <h1>African violet cultivars</h1>
    <p class="lede">${num(st.n)} cultivars${st.old ? ` and ${num(st.old)} older names from the 1963 Master List` : ""}${st.supp ? `${st.old ? " and" : " and"} ${num(st.supp)} old unregistered names from the 1964–2002 supplements` : ""} &middot; ${num(st.a)} with ancestry &middot; ${num(st.d)} with descriptions.
      Search by name, hybridizer, color or description, or enter an AVSA registration number.</p>
    <form class="search-form" id="sform" role="search">
      ${ADV_KEYS.map((k) => (state[k] ? `<input type="hidden" name="${k}" value="${esc(state[k])}">` : "")).join("")}
      <div class="search-row">
        <input type="search" id="sq" name="q" value="${esc(state.q)}" placeholder="e.g. Rob's, Baby Pink, pink ruffled, 10627" aria-label="Search cultivars" autocomplete="off">
        <button type="submit">Search</button>
      </div>
      <div class="filters">
        <label>Size <select name="size"><option value="">Any</option>${sizes.map((s) => `<option${s === state.size ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
        <label><input type="checkbox" name="sport"${state.sport ? " checked" : ""}> Sports only</label>
        <label><input type="checkbox" name="anc"${state.anc ? " checked" : ""}> Has ancestry</label>
        <label><input type="checkbox" name="desc"${state.desc ? " checked" : ""}> Has description</label>
        <label><input type="checkbox" name="photo"${state.photo ? " checked" : ""}> Has photo</label>
        <label><input type="checkbox" name="plink"${state.plink ? " checked" : ""}> Has photo or photo link</label>
        <label><input type="checkbox" name="excl63"${state.old ? "" : " checked"}> Exclude names found only in the 1963 Master List</label>
        <label><input type="checkbox" name="exclsupp"${state.supp ? "" : " checked"}> Exclude old unregistered names</label>
        <label><input type="checkbox" name="all"${state.all ? " checked" : ""}> Include seedlings, species &amp; unlisted parents</label>
        <a href="${hashFor("/advanced", cur)}">Advanced search</a>
      </div>
      ${chips.length ? `<div class="chips">${chips.join("")} <a href="${hashFor("/advanced", cur)}">Edit</a> &middot; <a href="${mk(Object.fromEntries(ADV_KEYS.map((k) => [k, ""])))}">Clear</a></div>` : ""}
    </form>
    <p class="stats" role="status">${num(total)} ${total === 1 ? "result" : "results"}${state.q ? ` for “${esc(state.q)}”` : ""}${total > PAGE_SIZE ? ` &middot; page ${state.page} of ${pages}` : ""}${searching || hasAdv ? ` <span class="muted">(${ms} ms)</span>` : ""}</p>
    ${moreElsewhere > 0 ? `<p class="note-box">Showing cultivars whose <em>name</em> contains ${words.map((w) => `“${esc(w)}”`).join(" and ")}. ${num(moreElsewhere)} more ${moreElsewhere === 1 ? "cultivar mentions" : "cultivars mention"} these words elsewhere (descriptions, hybridizer, notes).
        <a href="${mk({ wide: true, page: "" })}">Show ${moreElsewhere === 1 ? "it" : "them"}</a></p>` : ""}
    ${hidden > 0 ? `<p class="note-box">${num(hidden)} more ${hidden === 1 ? "match is a name that appears only as a parent, seedling or species." : "matches are names that appear only as parents, seedlings or species."}
        <a href="${mk({ all: true, page: "" })}">Include ${hidden === 1 ? "it" : "them"}</a></p>` : ""}
    ${hidden63 > 0 ? `<p class="note-box">${num(hidden63)} more ${hidden63 === 1 ? "match is a name" : "matches are names"} found only in the 1963 Master List.
        <a href="${mk({ old: true, page: "" })}">Include ${hidden63 === 1 ? "it" : "them"}</a></p>` : ""}
    ${hiddenSupp > 0 ? `<p class="note-box">${num(hiddenSupp)} more ${hiddenSupp === 1 ? "match is an old unregistered name" : "matches are old unregistered names"} found only in the 1964–2002 supplements.
        <a href="${mk({ supp: true, page: "" })}">Include ${hiddenSupp === 1 ? "it" : "them"}</a></p>` : ""}
    ${rows.length ? `<ul class="results">${rows.map(card).join("")}</ul>` : `<p>No cultivars match. Try fewer words or clear a filter.</p>`}
    ${pages > 1 ? `<div class="pager">
        <a class="btn secondary" ${state.page > 1 ? `href="${mk({ page: state.page - 1 > 1 ? state.page - 1 : "" })}"` : 'aria-disabled="true" style="visibility:hidden"'}>&larr; Previous</a>
        <span class="muted">Page ${state.page} of ${pages}</span>
        <a class="btn secondary" ${state.page < pages ? `href="${mk({ page: state.page + 1 })}"` : 'aria-disabled="true" style="visibility:hidden"'}>Next &rarr;</a></div>` : ""}`;

  $("#sform").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const p = { q: (f.get("q") || "").trim(), size: f.get("size"), sport: !!f.get("sport"), anc: !!f.get("anc"), desc: !!f.get("desc"), photo: !!f.get("photo"), plink: !!f.get("plink"), all: !!f.get("all"), old: f.get("excl63") ? "" : "1", supp: f.get("exclsupp") ? "" : "1" };
    for (const k of ADV_KEYS) p[k] = f.get(k) || "";
    location.hash = hashFor("/", p);
  });
  $("#sform").addEventListener("change", (e) => { if (e.target.type !== "search") $("#sform").requestSubmit(); });
}

/* ------------------------------------------------------------------ advanced search page */
function renderAdvanced(app, params) {
  const v = (k) => esc(params.get(k) || "");
  const on = (k) => (params.get(k) === "1" ? " checked" : "");
  if (!_sizes) _sizes = q("SELECT DISTINCT size_class AS s FROM cultivars WHERE size_class IS NOT NULL ORDER BY 1").map((r) => r.s);
  const yr = q1("SELECT min(registered_year) AS a, max(registered_year) AS b FROM cultivar_list WHERE registered_year IS NOT NULL");
  const size = params.get("size") || "", sort = params.get("sort") || "";
  app.innerHTML = `
    <h1>Advanced search</h1>
    <p class="lede">Fill in any of the boxes; every box you fill must match. Words are matched from the start (“rob” finds Robin and Rob's). Leave a box empty to ignore it.</p>
    <form class="adv-form" id="aform">
      <label>Name contains <input type="search" name="nm" value="${v("nm")}" placeholder="e.g. Baby Pink"><small>Every word must be in the name; names with the words together come first.</small></label>
      <label>Any text <input type="search" name="q" value="${v("q")}" placeholder="e.g. pink ruffled"><small>Words anywhere: name, hybridizer, description. If several words are in cultivar names, only those are shown.</small></label>
      <label>Hybridizer <input type="search" name="hy" value="${v("hy")}" placeholder="e.g. Sorano"></label>
      <label>Color <input type="search" name="co" value="${v("co")}" placeholder="e.g. lavender"></label>
      <label>Description words <input type="search" name="tx" value="${v("tx")}" placeholder="e.g. girl foliage"></label>
      <fieldset><legend>Registered (year)</legend>
        <span><input type="number" name="y1" min="${yr.a}" max="${yr.b}" value="${v("y1")}" aria-label="From year" placeholder="${yr.a}"> to
        <input type="number" name="y2" min="${yr.a}" max="${yr.b}" value="${v("y2")}" aria-label="To year" placeholder="${yr.b}"></span></fieldset>
      <fieldset><legend>Parents (the name contains)</legend>
        <label>Seed parent <input type="search" name="sd" value="${v("sd")}"></label>
        <label>Pollen parent <input type="search" name="po" value="${v("po")}"></label>
        <label>Either parent, or sport of <input type="search" name="pa" value="${v("pa")}"></label></fieldset>
      <div class="filters">
        <label>Size <select name="size"><option value="">Any</option>${_sizes.map((s) => `<option${s === size ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
        <label>Sort <select name="sort"><option value="">Name</option><option value="new"${sort === "new" ? " selected" : ""}>Registration year, newest first</option><option value="old"${sort === "old" ? " selected" : ""}>Registration year, oldest first</option></select></label>
        <label><input type="checkbox" name="rg"${on("rg")}> AVSA-registered only</label>
        <label><input type="checkbox" name="sport"${on("sport")}> Sports only</label>
        <label><input type="checkbox" name="anc"${on("anc")}> Has ancestry</label>
        <label><input type="checkbox" name="desc"${on("desc")}> Has description</label>
        <label><input type="checkbox" name="photo"${on("photo")}> Has photo</label>
        <label><input type="checkbox" name="plink"${on("plink")}> Has photo or photo link</label>
        <label><input type="checkbox" name="all"${on("all")}> Include seedlings, species &amp; unlisted parents</label>
      </div>
      <div class="search-row"><button type="submit">Search</button> <a class="btn secondary" href="#/advanced">Clear</a> <a class="btn secondary" href="#/">Simple search</a></div>
    </form>`;
  $("#aform").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const p = {};
    for (const [k, val] of f.entries()) p[k] = typeof val === "string" ? val.trim() : val;
    p.old = params.get("old") || ""; p.supp = params.get("supp") || "";
    location.hash = hashFor("/", p);
  });
}

/* ------------------------------------------------------------------ photos */
const captionHtml = (p) => `${p.caption ? esc(p.caption) + " " : ""}<span class="credit">Photo: ${esc(p.credit)}</span>`;
const photoAlt = (c, p) => c.name + (p.caption ? ": " + p.caption : "");

function renderGallery(c, photos) {
  if (!photos.length) return "";
  const p = photos[0];
  return `<section class="gallery" aria-label="Photos of ${esc(c.name)}">
    <figure class="gallery-main">
      <button type="button" class="photo-btn" id="photo-main" aria-label="Enlarge photo">
        <img id="photo-main-img" src="${esc(photoUrl(p.file))}" alt="${esc(photoAlt(c, p))}"${p.width ? ` width="${p.width}" height="${p.height}"` : ""}>
      </button>
      <figcaption id="photo-main-cap">${captionHtml(p)}</figcaption>
    </figure>
    ${photos.length > 1 ? `<div class="gallery-strip">${photos.map((ph, i) => `<button type="button" class="strip-btn${i === 0 ? " current" : ""}" data-i="${i}" aria-label="Show photo ${i + 1} of ${photos.length}"><img src="${esc(thumbUrl(ph.file))}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
  </section>`;
}

/* Link-outs to photos hosted elsewhere: the AVSA Photo Gallery and the Gesneriad Reference Web (we never copy the images). */
function renderExternalPhotos(ext, hasOwn) {
  if (!ext.length) return "";
  const avsa = ext.filter((e) => e.source !== "gesneriads-reference-web");
  const gr = ext.filter((e) => e.source === "gesneriads-reference-web");
  const first = hasOwn ? "More photos" : "Photos";
  let html = "";
  if (avsa.length) {
    const links = avsa.map((e, i) => `<a href="${esc(e.url)}" rel="noopener" target="_blank">Photo at the AVSA Photo Gallery${avsa.length > 1 ? " (" + (i + 1) + ")" : ""}</a>`);
    html += `<section class="ext-photos" aria-label="Photo elsewhere"><h2>${first}</h2>
      <p>${links.join(" &middot; ")} <span class="muted">(submitted by AVSA members)</span></p></section>`;
  }
  if (gr.length) {
    const page = gr[0].page_url;
    const items = gr.map((e) => `<li><a href="${esc(e.url)}" rel="noopener" target="_blank">${esc(e.description || "Photo")}</a>
      <span class="muted">${[e.credit && "photo: " + esc(e.credit), e.license && esc(e.license)].filter(Boolean).join(", ")}</span></li>`);
    html += `<section class="ext-photos" aria-label="Photos at the Gesneriad Reference Web"><h2>${avsa.length || hasOwn ? "More photos" : "Photos"}: Gesneriad Reference Web</h2>
      <ul class="plain">${items.join("")}</ul>
      <p class="muted">Photos on the <a href="${esc(page || "https://gesneriads.info")}" rel="noopener" target="_blank">Gesneriad Reference Web</a>, a project of the Gesneriad Society.
        They belong to their photographers; the photographer is named on that page where known. Where no license is shown here, see that page.</p></section>`;
  }
  return html;
}

function wireGallery(c, photos) {
  if (!photos.length) return;
  let cur = 0;
  const dlg = $("#lightbox");
  const fillLightbox = () => {
    const p = photos[cur];
    $("#lb-img").src = photoUrl(p.file);
    $("#lb-img").alt = photoAlt(c, p);
    $("#lb-cap").innerHTML = captionHtml(p);
    $("#lb-prev").hidden = $("#lb-next").hidden = photos.length < 2;
  };
  const show = (i) => {
    cur = (i + photos.length) % photos.length;
    const p = photos[cur], img = $("#photo-main-img");
    img.src = photoUrl(p.file);
    img.alt = photoAlt(c, p);
    if (p.width) { img.width = p.width; img.height = p.height; }
    $("#photo-main-cap").innerHTML = captionHtml(p);
    document.querySelectorAll(".strip-btn").forEach((b, k) => b.classList.toggle("current", k === cur));
    if (dlg.open) fillLightbox();
  };
  document.querySelectorAll(".strip-btn").forEach((b) => b.addEventListener("click", () => show(parseInt(b.dataset.i, 10))));
  $("#photo-main-img").addEventListener("error", (e) => {
    e.target.closest("figure").insertAdjacentHTML("afterbegin", `<p class="muted">This photo could not be loaded.</p>`);
    e.target.closest("button").remove();
  });
  // handlers on the shared dialog are assigned (not added), so they never stack up across pages
  $("#photo-main").addEventListener("click", () => { fillLightbox(); dlg.showModal(); });
  $("#lb-close").onclick = () => dlg.close();
  $("#lb-prev").onclick = () => show(cur - 1);
  $("#lb-next").onclick = () => show(cur + 1);
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
  dlg.onkeydown = (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); show(cur - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); show(cur + 1); }
  };
}

/* ------------------------------------------------------------------ cultivar page */
function renderCultivar(app, id) {
  const c = q1(`SELECT c.*, h.hybridizers FROM cultivars c LEFT JOIN cultivar_hybridizer_names h ON h.cultivar_id = c.id WHERE c.id = :id`, { id });
  if (!c) { app.innerHTML = `<h1>Not found</h1><p>There is no cultivar with the id “${esc(id)}”. <a href="${searchHref()}">Back to search</a></p>`; return; }

  const people = q(`SELECT p.id, p.name, p.kind, p.country FROM cultivar_hybridizers ch JOIN people p ON p.id = ch.person_id WHERE ch.cultivar_id = :id ORDER BY ch.position`, { id });
  const parents = q(`SELECT * FROM v_parents WHERE child_id = :id ORDER BY CASE role WHEN 'seed' THEN 1 WHEN 'pollen' THEN 2 WHEN 'sport' THEN 0 ELSE 3 END, parent_name`, { id });
  const children = q(`SELECT * FROM v_children WHERE parent_id = :id AND role <> 'sport' ORDER BY child_name`, { id });
  const sports = q(`SELECT id, name FROM cultivars WHERE sport_of_id = :id ORDER BY name`, { id });
  const links = q(`SELECT url, kind FROM cultivar_links WHERE cultivar_id = :id`, { id });
  const photos = q(`SELECT * FROM images WHERE cultivar_id = :id ORDER BY sort_order, id`, { id });
  const extPhotos = q(`SELECT url, source, credit, license, description, page_url FROM external_photos WHERE cultivar_id = :id ORDER BY source, sort_order, url`, { id });
  const family = q(`
    WITH RECURSIVE up(id) AS (SELECT :id UNION SELECT c.sport_of_id FROM cultivars c JOIN up ON c.id = up.id WHERE c.sport_of_id IS NOT NULL),
    fam(id, depth) AS (SELECT c.id, 0 FROM up JOIN cultivars c ON c.id = up.id WHERE c.sport_of_id IS NULL
                       UNION SELECT c.id, fam.depth + 1 FROM cultivars c JOIN fam ON c.sport_of_id = fam.id)
    SELECT c.id, c.name, fam.depth FROM fam JOIN cultivars c ON c.id = fam.id ORDER BY fam.depth, c.name`, { id });

  // Species have no hybridizer and no ancestry: the page shows who described them and their heritage (progeny) instead.
  const isSp = c.kind === "species";
  const heritage = isSp ? q1(`
    WITH RECURSIVE d(id, gen) AS (SELECT child_id, 1 FROM edges WHERE parent_id = :id
                                  UNION SELECT e.child_id, d.gen + 1 FROM d JOIN edges e ON e.parent_id = d.id)
    SELECT count(DISTINCT id) AS n, max(gen) AS gens FROM d`, { id }) : null;
  const hasParents = parents.length > 0;          // only a species x species cross has any

  const facts = [
    ["Type", c.kind === "cultivar" ? "" : ({ stub: "Appears only as a parent in other records; no record of its own", seedling: "Seedling / unnamed", species: "Species" }[c.kind] || c.kind)],
    ...(isSp ? [["Described by", esc(c.authority)]] : []),
    ...(isSp ? [] : [["Hybridizer", people.length ? people.map((p) => `<a href="#/p/${encodeURIComponent(p.id)}">${esc(p.name)}</a>${p.country ? ` <span class="muted">(${esc(p.country)})</span>` : ""}`).join(" / ")
      : (c.hybridizer_raw ? `${esc(c.hybridizer_raw)}${c.masterlist_1963 ? ` <span class="muted">(as printed in the 1963 Master List)</span>` : ""}` : "")]]),
    ["Size", esc(c.size_class)],
    ["Color", esc(c.color)],
    ["Bloom", esc(c.bloom_description)],
    ["Foliage", esc(c.foliage_description)],
    ["Description", c.description ? `${esc(c.description)}${c.masterlist_1963 ? ` <span class="muted">(1963 Master List)</span>` : ""}` : ""],
    ["AVSA registration", c.registration_no ? `#${esc(c.registration_no)}${c.registered_date ? `, registered ${esc(c.registered_date)}` : ""}`
      : (c.registered_1963 ? "Registered before 1964 (marked REG. in the 1963 Master List, which gives no number)" : (c.registered_mvl ? "Marked as registered in the AVSA Master List supplements (no number printed)" : ""))],
    ["1963 Master List", c.masterlist_1963 ? `Listed in the 1963 Master List: ${esc(c.masterlist_1963)}${scanLink(c.masterlist_1963)}` : ""],
  ].filter(([, v]) => v);

  const parentLine = (p) => `<li>${linkCultivar(p.parent_id, p.parent_name)}${p.parent_kind !== "cultivar" ? ` <span class="role">${esc(kindLabel(p.parent_kind))}</span>` : ""}
      <span class="role${p.certainty !== "known" ? " unsure" : ""}">${esc({ seed: "seed parent", pollen: "pollen parent", unordered: "parent (seed/pollen not stated)", sport: "sport of" }[p.role])}${p.certainty !== "known" ? `, ${esc(p.certainty)}` : ""}</span></li>`;

  const rawSeed = c.seed_parent_raw, rawPollen = c.pollen_parent_raw;
  const hasSeed = parents.some((p) => p.role === "seed" || p.role === "unordered");
  const hasPollen = parents.some((p) => p.role === "pollen" || p.role === "unordered");
  const unknownNotes = [];
  if (!c.sport_of_id) {
    if (rawSeed && !hasSeed) unknownNotes.push(`seed parent recorded as “${esc(rawSeed)}”`);
    if (rawPollen && !hasPollen) unknownNotes.push(`pollen parent recorded as “${esc(rawPollen)}”`);
  }

  const showAll = (arr, render, n = 25) => arr.length <= n ? `<ul class="plain">${arr.map(render).join("")}</ul>`
    : `<ul class="plain">${arr.slice(0, n).map(render).join("")}</ul><details><summary>Show all ${arr.length}</summary><ul class="plain">${arr.slice(n).map(render).join("")}</ul></details>`;

  const SOURCE_LABEL = { xlsx: "Saintpaulia Ancestry spreadsheet", sqlite: "Saintpaulia Ancestry database", supplement: "AVSA Master List supplements",
    masterlist1963: "1963 Master List", mvl_supp: "AVSA Master List supplements 1964–2002", submission: "contributed by a hybridizer", parent: "named as a parent in other records" };
  const sourceText = (c.sources || "").split("+").map((x) => SOURCE_LABEL[x] || x).join(", ");
  const sources = [c.sources && `Sources: ${esc(sourceText)}`, c.supplement_year && `AVSA Master List supplement ${esc(c.supplement_year)}`, c.source_note && esc(c.source_note)].filter(Boolean);

  app.innerHTML = `
    <div class="crumbs"><a href="${searchHref()}">&larr; Search</a></div>
    <h1>${esc(c.name)}</h1>
    ${badges({ kind: c.kind, is_sport: !!c.sport_of_id, registration_no: null })}
    ${renderGallery(c, photos)}
    ${renderExternalPhotos(extPhotos, photos.length > 0)}
    <div class="grid2" style="margin-top:16px">
      <section class="panel" aria-labelledby="h-desc"><h2 id="h-desc">Description</h2>
        ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : `<p class="muted">No description recorded.</p>`}
        ${c.notes ? `<p class="note-box">${esc(c.notes)}</p>` : ""}
        ${links.length ? `<p class="small">${links.map((l) => `<a href="${esc(l.url)}" rel="noopener" target="_blank">${l.kind === "photos" ? "Photos" : "Link"}</a>`).join(" &middot; ")}</p>` : ""}
        ${sources.length ? `<p class="muted small">${sources.join(" &middot; ")}</p>` : ""}
      </section>
      <section class="panel" aria-labelledby="h-anc"><h2 id="h-anc">${isSp ? (hasParents ? "Hybrid of two species" : "Heritage") : "Parentage"}</h2>
        ${isSp && !hasParents ? `<p>${heritage.n ? `<strong>${num(heritage.n)}</strong> ${heritage.n === 1 ? "cultivar descends" : "cultivars descend"} from this species: ${num(children.length)} directly${heritage.gens > 1 ? `, through ${heritage.gens} generations in all` : ""}.` : `<span class="muted">No cultivar in this database is recorded as descending from this species.</span>`}</p>
          <p class="muted small">A species has no hybridizer and no ancestors; only its progeny are recorded.</p>`
          : parents.length ? `<ul class="plain">${parents.map(parentLine).join("")}</ul>` : `<p class="muted">No parentage recorded.</p>`}
        ${isSp && hasParents && heritage.n ? `<p><strong>${num(heritage.n)}</strong> ${heritage.n === 1 ? "cultivar descends" : "cultivars descend"} from this cross.</p>` : ""}
        ${unknownNotes.length && !isSp ? `<p class="note-box">${unknownNotes.join("; ")}.</p>` : ""}
        ${sports.length && !isSp ? `<h2>Sports of this cultivar</h2>${showAll(sports, (s) => `<li>${linkCultivar(s.id, s.name)}</li>`)}` : ""}
        ${children.length ? `<h2>${isSp ? "Direct progeny" : "Used as a parent of"} (${children.length})</h2>${showAll(children, (ch) => `<li>${linkCultivar(ch.child_id, ch.child_name)}<span class="role">${esc({ seed: "as seed parent", pollen: "as pollen parent", unordered: "as parent" }[ch.role])}</span></li>`)}` : ""}
      </section>
    </div>
    ${family.length > 1 && !isSp ? `<section class="panel" style="margin-top:16px" aria-labelledby="h-fam"><h2 id="h-fam">Sport family</h2>
      <ul class="plain">${family.map((f) => `<li style="padding-left:${f.depth * 20}px">${f.id === c.id ? `<strong>${esc(f.name)}</strong>` : linkCultivar(f.id, f.name)}</li>`).join("")}</ul></section>` : ""}
    <h2 id="h-graph">${isSp && !hasParents ? "Progeny" : "Lineage"}</h2>
    <div class="lin-tabs" role="tablist" aria-label="Lineage direction"${isSp && !hasParents ? " hidden" : ""}>
      <button type="button" role="tab" id="tab-anc" aria-selected="true">Ancestors</button>
      <button type="button" role="tab" id="tab-dec" aria-selected="false">${isSp ? "Progeny" : "Descendants"}</button>
      <button type="button" role="tab" id="tab-both" aria-selected="false">Both</button>
    </div>
    <div class="graph-tools">
      <label id="anc-label">Ancestors <select id="anc-depth"></select><span class="gen-word"> generations</span></label>
      <label id="dec-label">${isSp ? "Progeny" : "Descendants"} <select id="dec-depth"></select><span class="gen-word"> generations</span></label>
      <span class="seg" role="group" aria-label="Lineage display">
        <button type="button" id="v-list" aria-pressed="false">Outline</button>
        <button type="button" id="v-graph" aria-pressed="true">Graph</button>
      </span>
      <button type="button" class="secondary" id="fit">Fit to view</button>
      <span class="show-toggles" role="group" aria-label="Show on the diagram">Show:
        <label><input type="checkbox" id="show-color"> Color</label>
        <label><input type="checkbox" id="show-size"> Size</label></span>
      <label class="hl-pick">Highlight <select id="hl">${linHlOptions()}</select></label>
      <span class="muted small" id="hl-count" role="status"></span>
    </div>
    ${linKeyHtml()}
    <div id="graph" role="img" aria-label="Lineage graph for ${esc(c.name)}"></div>
    <div id="outline" hidden></div>
    <div class="legend" aria-hidden="true"><span class="seed">seed parent</span><span class="pollen">pollen parent</span>${isSp ? "" : `<span class="sport">sport of</span>`}<span class="unordered">parent, role not stated</span></div>
    <p class="graph-msg" id="graph-msg" role="status"></p>
    <p class="muted small" id="lin-help"></p>`;

  wireGallery(c, photos);
  const DEPTHS = { anc: [1, 2, 3, 4, 5, 6, 8, 12, 0], dec: [1, 2, 3, 4, 6, 8, 0] };   // 0 = all generations
  const pureSpecies = isSp && !hasParents;      // no ancestors to show: open on the progeny, two generations
  const st = { dir: pureSpecies ? "dec" : "anc", view: isNarrow() ? "list" : "graph", depth: { anc: 4, dec: pureSpecies ? 2 : 1 } };
  for (const k of ["anc", "dec"]) {
    $("#" + k + "-depth").innerHTML = DEPTHS[k].map((n) => `<option value="${n}"${n === st.depth[k] ? " selected" : ""}>${n || "All"}</option>`).join("");
    $("#" + k + "-depth").addEventListener("change", (e) => { st.depth[k] = parseInt(e.target.value, 10); draw(); });
  }
  linHl = "";    // a highlight lasts for this page only
  $("#hl").addEventListener("change", (e) => { linHl = e.target.value; applyHighlight(); });
  const showColor = $("#show-color"), showSize = $("#show-size");
  showColor.checked = linShow.color; showSize.checked = linShow.size;
  showColor.addEventListener("change", () => { linShow.color = showColor.checked; saveLinShow(); applyLinShow(); });
  showSize.addEventListener("change", () => { linShow.size = showSize.checked; saveLinShow(); draw(); });   // a second line changes the node size, so lay out again
  const draw = () => {
    const both = st.dir === "both";
    const upN = st.dir === "dec" ? 0 : (st.depth.anc || 40), downN = st.dir === "anc" ? 0 : (st.depth.dec || 40);
    for (const k of ["anc", "dec", "both"]) $("#tab-" + k).setAttribute("aria-selected", st.dir === k);
    $("#anc-label").hidden = st.dir === "dec";
    $("#dec-label").hidden = st.dir === "anc";
    $$(".gen-word").forEach((w) => { w.hidden = both; });
    $("#v-list").setAttribute("aria-pressed", st.view === "list");
    $("#v-graph").setAttribute("aria-pressed", st.view === "graph");
    $("#graph").hidden = st.view !== "graph";
    $("#outline").hidden = st.view !== "list";
    applyLinShow();
    $("#fit").hidden = st.view !== "graph";
    $(".legend").hidden = st.view !== "graph";
    $("#graph-msg").textContent = "";
    $("#lin-help").textContent = st.view === "graph"
      ? `Tap any ${isSp ? "name" : "cultivar"} in the graph to open it. The outline around a parent's name matches the line drawn from it to its offspring. Pale italic names appear only as parents.`
      : "Tap an arrow to open or close a branch; tap a name to open that cultivar. Every generation is in the outline.";
    if (st.view === "graph") drawGraph(id, upN, downN);
    else {
      if (cy) { cy.destroy(); cy = null; }
      const out = $("#outline");
      out.innerHTML = "";
      for (const [dir, n] of [["anc", upN], ["dec", downN]]) {
        if (!n) continue;
        const sec = document.createElement("section");
        sec.className = "ol-section";
        if (both) sec.innerHTML = `<h3>${dir === "anc" ? "Ancestors" : "Descendants"}</h3>`;
        out.appendChild(sec);
        drawOutline(id, dir, n, sec);
      }
    }
    applyHighlight();
  };
  for (const k of ["anc", "dec", "both"]) $("#tab-" + k).addEventListener("click", () => { st.dir = k; draw(); });
  $("#v-list").addEventListener("click", () => { st.view = "list"; draw(); });
  $("#v-graph").addEventListener("click", () => { st.view = "graph"; draw(); });
  $("#fit").addEventListener("click", () => fitGraph(id));
  draw();
}

/* ------------------------------------------------------------------ lineage outline */
const ROLE_LABEL = { seed: "seed", pollen: "pollen", unordered: "parent", sport: "sport of" };
const ROLE_ORDER = { seed: 0, pollen: 1, unordered: 2, sport: 3 };

/** Indented, collapsible tree. "anc": rows are the parents of the row above. "dec": rows are its children.
 *  Every generation is included; branches below the first levels are drawn only when opened. */
function drawOutline(id, dir, maxDepth, box) {
  const edges = edgeSet(id, dir === "anc" ? "up" : "down", maxDepth);
  if (!edges.length) { box.insertAdjacentHTML("beforeend", `<p class="muted" style="padding:8px 0">No recorded ${dir === "anc" ? "ancestry" : "descendants"} for this cultivar.</p>`); return; }
  const ids = new Set([id]);
  edges.forEach((e) => { ids.add(e.child_id); ids.add(e.parent_id); });
  const reps = routeCounts(edges, id, dir === "anc" ? "up" : "down");
  const info = new Map();
  const all = [...ids];
  for (let i = 0; i < all.length; i += 400) {
    const part = all.slice(i, i + 400);
    const stmt = db.prepare(`SELECT id, name, kind, color, size_class, color_swatch, color_swatch2, size_code FROM cultivars WHERE id IN (${part.map(() => "?").join(",")})`);
    stmt.bind(part);
    while (stmt.step()) { const r = stmt.getAsObject(); r.rep = reps.get(r.id) || 0; info.set(r.id, r); }
    stmt.free();
  }
  // node -> [{id, role, certainty}]: its parents ("anc") or its children ("dec")
  const next = new Map();
  for (const e of edges) {
    const from = dir === "anc" ? e.child_id : e.parent_id, to = dir === "anc" ? e.parent_id : e.child_id;
    if (!next.has(from)) next.set(from, []);
    next.get(from).push({ id: to, role: e.role, certainty: e.certainty });
  }
  const nm = (x) => (info.get(x.id) ? info.get(x.id).name : "");
  for (const list of next.values()) list.sort((a, b) => (ROLE_ORDER[a.role] - ROLE_ORDER[b.role]) || nm(a).localeCompare(nm(b), undefined, { sensitivity: "base" }));
  // descendants: show the other parent of each child ("x Rob's Twist")
  const others = new Map();
  if (dir === "dec") {
    const kids = [...new Set(edges.map((e) => e.child_id))];
    for (let i = 0; i < kids.length; i += 400) {
      const part = kids.slice(i, i + 400);
      const stmt = db.prepare(`SELECT e.child_id, e.parent_id, c.name FROM edges e JOIN cultivars c ON c.id = e.parent_id WHERE e.child_id IN (${part.map(() => "?").join(",")})`);
      stmt.bind(part);
      while (stmt.step()) { const r = stmt.getAsObject(); if (!others.has(r.child_id)) others.set(r.child_id, []); others.get(r.child_id).push(r); }
      stmt.free();
    }
  }
  const expanded = new Set();   // cultivars whose branch is already drawn; later copies link back instead of repeating it
  const openLevels = dir === "anc" ? 3 : 1;
  const noun = (n) => dir === "anc" ? (n === 1 ? "parent" : "parents") : (n === 1 ? "child" : "children");

  function row(nid, via, parentId, level, path) {
    const n = info.get(nid) || { name: nid, kind: "stub" };
    const kids = (next.get(nid) || []).filter((k) => !path.has(k.id));
    const cls = n.kind === "stub" ? " stub" : n.kind === "seedling" ? " seedling" : "";
    let tag = "";
    if (via) {
      const unsure = via.certainty !== "known";
      tag = `<span class="ol-role ${via.role}${unsure ? " unsure" : ""}">${esc(ROLE_LABEL[via.role] || via.role)}${unsure ? " (" + esc(via.certainty) + ")" : ""}</span>`;
      if (dir === "dec") {
        const o = (others.get(nid) || []).filter((x) => x.parent_id !== parentId);
        if (o.length) tag += `<span class="ol-other">&times; ${o.map((x) => esc(x.name)).join(", ")}</span>`;
      }
    }
    const nameHtml = traitDot(n) + (nid === id ? `<strong>${esc(n.name)}</strong>` : linkCultivar(nid, n.name)) + traitSize(n) + (n.rep > 1 ? `<span class="ol-rep" title="${esc(repTitle(n.rep))}">×${n.rep}</span>` : "");
    const repeat = kids.length && expanded.has(nid);
    if (!kids.length || repeat) {
      return `<div class="ol-row leaf${cls}" data-cid="${esc(nid)}" data-trait="${esc(traitTokens(n))}">${tag}${nameHtml}${repeat ? ` <a class="ol-again" href="#" data-goto="${esc(nid)}">branch shown above</a>` : ""}</div>`;
    }
    expanded.add(nid);
    const open = level < openLevels;
    const sub = new Set(path); sub.add(nid);
    return `<details class="ol-node${cls}" data-cid="${esc(nid)}" data-level="${level}"${open ? " open data-filled=\"1\"" : ""}>
      <summary data-trait="${esc(traitTokens(n))}">${tag}${nameHtml}<span class="ol-count">${kids.length} ${noun(kids.length)}</span></summary>
      <div class="ol-kids">${open ? kids.map((k) => row(k.id, k, nid, level + 1, sub)).join("") : ""}</div></details>`;
  }

  box.insertAdjacentHTML("beforeend", `<div class="ol-tools"><button type="button" class="secondary ol-open">Open all</button> <button type="button" class="secondary ol-close">Close all</button></div>
    <div class="ol-root">${row(id, null, null, 0, new Set())}</div>`);

  function fill(det) {
    if (det.dataset.filled) return;
    det.dataset.filled = "1";
    const path = new Set([id]);   // the cultivars above this row, to avoid loops
    for (let p = det.parentElement; p && p !== box; p = p.parentElement) if (p.dataset && p.dataset.cid) path.add(p.dataset.cid);
    const kids = (next.get(det.dataset.cid) || []).filter((k) => !path.has(k.id));
    det.querySelector(":scope > .ol-kids").innerHTML = kids.map((k) => row(k.id, k, det.dataset.cid, parseInt(det.dataset.level, 10) + 1, path)).join("");
    applyHighlight();
  }
  // "toggle" does not bubble, so listen in the capture phase
  box.addEventListener("toggle", (e) => { if (e.target.open && e.target.matches("details.ol-node")) fill(e.target); }, true);
  box.addEventListener("click", (e) => {
    const a = e.target.closest("[data-goto]");
    if (!a) return;
    e.preventDefault();
    const target = box.querySelector(`details[data-cid="${CSS.escape(a.dataset.goto)}"]`);
    if (!target) return;
    for (let p = target.parentElement; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
    target.open = true;
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1600);
  });
  $(".ol-open", box).addEventListener("click", () => {
    if (edges.length > 250 && !confirm(`This lineage has ${num(edges.length)} links. Opening every branch may be slow. Continue?`)) return;
    for (let guard = 0; guard < 60; guard++) {
      const closed = [...box.querySelectorAll("details.ol-node:not([open])")];
      if (!closed.length) break;
      closed.forEach((d) => { d.open = true; fill(d); });
    }
  });
  $(".ol-close", box).addEventListener("click", () => {
    box.querySelectorAll("details.ol-node").forEach((d, i) => { if (i) d.open = false; });
  });
}

/** True when the primary input is a mouse: only then is the wheel gated behind a click (touch keeps pinch-zoom). */
const WHEEL_GATED = window.matchMedia("(pointer: fine)").matches;

function isNarrow() { return window.matchMedia("(max-width: 700px)").matches; }

/** On a phone, fitting the whole graph makes the names unreadable. Fit to width, keep a readable minimum zoom,
 *  and start at the focus cultivar; the rest is a pan away. */
function fitGraph(id) {
  if (!cy) return;
  cy.fit(undefined, 20);
  if (!isNarrow()) return;
  const MIN = 0.55;
  if (cy.zoom() < MIN) {
    cy.zoom({ level: MIN, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    const f = cy.getElementById(id);
    if (f.length) cy.center(f);
  }
}

/* ------------------------------------------------------------------ lineage graph */
function edgeSet(id, dir, maxDepth) {
  if (maxDepth <= 0) return [];
  const col = dir === "up" ? "child_id" : "parent_id";
  const nxt = dir === "up" ? "parent_id" : "child_id";
  return q(`
    WITH RECURSIVE t(child_id, parent_id, role, certainty, depth) AS (
      SELECT child_id, parent_id, role, certainty, 1 FROM edges WHERE ${col} = :id
      UNION
      SELECT e.child_id, e.parent_id, e.role, e.certainty, t.depth + 1
      FROM edges e JOIN t ON e.${col} = t.${nxt} WHERE t.depth < :max
    ) SELECT child_id, parent_id, role, certainty, MIN(depth) AS depth FROM t GROUP BY child_id, parent_id, role`, { id, max: maxDepth });
}

/** Limit how many children one parent fans out to so a popular parent does not draw as one unreadable row.
 *  Keeps the children that have descendants of their own first. Adds a "+N more" placeholder node. */
function fanCap(focus, edges, msgEl) {
  const byParent = new Map();
  for (const e of edges) { if (!byParent.has(e.parent_id)) byParent.set(e.parent_id, []); byParent.get(e.parent_id).push(e); }
  const kids = (cid) => (byParent.get(cid) || []).length;
  const drop = new Set(), extra = [], notes = [];
  for (const [pid, list] of byParent) {
    if (list.length <= MAX_FAN) continue;
    const ranked = [...list].sort((a, b) => kids(b.child_id) - kids(a.child_id) || a.child_id.localeCompare(b.child_id));
    ranked.slice(MAX_FAN).forEach((e) => drop.add(e));
    const n = list.length - MAX_FAN;
    extra.push({ child_id: "more:" + pid, parent_id: pid, role: "unordered", certainty: "known", depth: list[0].depth, more: n });
    const nm = q1("SELECT name FROM cultivars WHERE id = :id", { id: pid });
    notes.push(`${nm ? nm.name : pid}: showing ${MAX_FAN} of ${list.length} children`);
  }
  if (!drop.size) return edges;
  // keep only edges still connected to the focus after pruning
  const kept = edges.filter((e) => !drop.has(e)).concat(extra);
  const adj = new Map();
  for (const e of kept) {
    for (const [a, b] of [[e.parent_id, e.child_id], [e.child_id, e.parent_id]]) { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); }
  }
  const seen = new Set([focus]); const stack = [focus];
  while (stack.length) for (const n of adj.get(stack.pop()) || []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  if (msgEl) msgEl.textContent = notes.join(". ") + ". The full list is shown above.";
  return kept.filter((e) => seen.has(e.parent_id) && seen.has(e.child_id));
}

/* ------------------------------------------------------------------ traits on the diagram (plan: notes/lineage-diagram-plan.md) */
const BAND_PX = 6;
const LIN_SHOW_KEY = "lineage-show";
const linShow = (() => {
  try { const v = JSON.parse(localStorage.getItem(LIN_SHOW_KEY)); return { color: v.color !== false, size: v.size !== false }; }
  catch (e) { return { color: true, size: true }; }
})();
function saveLinShow() { try { localStorage.setItem(LIN_SHOW_KEY, JSON.stringify(linShow)); } catch (e) { /* storage may be blocked */ } }
/** Second label line: the size code, then "×N" when the cultivar is reached by N routes in the lineage shown (the repeated-ancestor badge). */
function nodeLabel(name, size, rep) {
  const line = [linShow.size && size ? size : "", rep > 1 ? "×" + rep : ""].filter(Boolean).join(" ");
  return line ? name + "\n" + line : name;
}
/** Routes from the focus cultivar to every cultivar in the edge list: dir "up" = to its ancestors, "down" = to its descendants.
 *  A cultivar with 2 or more routes is a repeated ancestor (line-breeding) or, going down, a repeated descendant. Distinct
 *  child-parent pairs only (the seed/pollen role does not make a second route). */
function routeCounts(edges, focus, dir) {
  const via = new Map();   // node -> the neighbours one step closer to the focus
  for (const e of edges) {
    if (e.more) continue;
    const [node, near] = dir === "up" ? [e.parent_id, e.child_id] : [e.child_id, e.parent_id];
    if (!via.has(node)) via.set(node, new Set());
    via.get(node).add(near);
  }
  const memo = new Map([[focus, 1]]);
  const count = (n, active) => {
    if (memo.has(n)) return memo.get(n);
    if (active.has(n)) return 0;
    active.add(n);
    let t = 0;
    for (const v of via.get(n) || []) t += count(v, active);
    active.delete(n);
    memo.set(n, t);
    return t;
  };
  const out = new Map();
  for (const n of via.keys()) out.set(n, count(n, new Set()));
  return out;
}
function routeCountsBoth(edges, focus) {
  const up = routeCounts(edges, focus, "up"), down = routeCounts(edges, focus, "down"), out = new Map(up);
  for (const [k, v] of down) out.set(k, Math.max(v, out.get(k) || 0));
  return out;
}
const repTitle = (n) => `Reached by ${n} different routes in the lineage shown`;
const _bands = new Map();
/** The stripe along the bottom of a graph node: one swatch, or two halves for a bicolor (a faint top line keeps white visible). */
function bandImage(a, b) {
  const key = a + "|" + (b || "");
  if (!_bands.has(key)) {
    const r = (x, w, c) => `<rect x="${x}" y="0" width="${w}" height="${BAND_PX}" fill="${c}"/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="${BAND_PX}" viewBox="0 0 100 ${BAND_PX}" preserveAspectRatio="none">` +
      (b ? r(0, 50, SWATCH_HEX[a]) + r(50, 50, SWATCH_HEX[b]) : r(0, 100, SWATCH_HEX[a])) +
      `<rect x="0" y="0" width="100" height="1" fill="#000" fill-opacity="0.35"/></svg>`;
    _bands.set(key, "data:image/svg+xml;utf8," + encodeURIComponent(svg));
  }
  return _bands.get(key);
}
/** Outline view: a small dot (two halves for a bicolor) before the name, and the size code after it. */
function traitDot(n) {
  if (!n.color_swatch) return "";
  const a = SWATCH_HEX[n.color_swatch], b = n.color_swatch2 ? SWATCH_HEX[n.color_swatch2] : null;
  const bg = b ? `linear-gradient(to right, ${a} 50%, ${b} 50%)` : a;
  return `<span class="ol-dot" style="background:${bg}" title="${esc(n.color || "")}"></span>`;
}
function traitSize(n) { return n.size_code ? `<span class="ol-size" title="${esc(n.size_class || "")}">${esc(n.size_code)}</span>` : ""; }
/** Applies the Show: Color / Size choices to what is on screen (the size choice redraws, see the lineage page). */
function applyLinShow() {
  const o = $("#outline");
  if (o) { o.classList.toggle("hide-color", !linShow.color); o.classList.toggle("hide-size", !linShow.size); }
  if (cy) cy.batch(() => cy.nodes().forEach((n) => n.data("band", n.data("img") && linShow.color ? 1 : 0)));
}
/* Trait highlighting: pick a color or a size and everything else fades back (graph: classes on the nodes, outline: a class on the
   rows). Matching uses only what is already loaded; a color matches every shade ("pink" = light, medium and dark pink, either half of a bicolor). */
let linHl = "";   // "" | "hue:pink" | "size:SM"
const swatchHue = (k) => k.split("-")[0];
function traitTokens(n) {
  const t = [];
  for (const k of [n.color_swatch, n.color_swatch2]) if (k) t.push("hue:" + swatchHue(k));
  if (n.size_code) t.push("size:" + n.size_code);
  if (n.rep > 1) t.push("rep:1");
  return t.join(" ");
}
function linHlOptions() {
  const hues = [];
  for (const c of COLOR_SWATCHES) { const h = swatchHue(c.key); if (!hues.some((x) => x[0] === h)) hues.push([h, c.label.replace(/^(Light|Dark) /, "")]); }
  return `<option value="">None</option>
    <optgroup label="Blossom color">${hues.map(([h, l]) => `<option value="hue:${h}">${esc(l)}</option>`).join("")}</optgroup>
    <optgroup label="Size">${SIZE_KEY.map((k) => `<option value="size:${k.code}">${esc(k.code)} ${esc(k.name)}</option>`).join("")}</optgroup>
    <optgroup label="Lineage"><option value="rep:1">Repeated (reached by more than one route)</option></optgroup>`;
}
function applyHighlight() {
  const on = !!linHl, has = (tokens) => (tokens || "").split(" ").includes(linHl);
  const count = $("#hl-count");
  if (cy) cy.batch(() => {
    cy.nodes().forEach((n) => n.toggleClass("dim", on && !has(n.data("tr"))));
    cy.edges().forEach((e) => e.toggleClass("dim", on && (e.source().hasClass("dim") || e.target().hasClass("dim"))));
  });
  const out = $("#outline");
  if (out) out.querySelectorAll("[data-trait]").forEach((el) => el.classList.toggle("ol-dim", on && !has(el.dataset.trait)));
  if (count) {
    if (!on || !cy) count.textContent = "";
    else { const ns = cy.nodes().filter((n) => n.data("kind") !== "more"); count.textContent = `${ns.filter((n) => !n.hasClass("dim")).length} of ${ns.length} highlighted`; }
  }
}
/** The "Key" drop-down: what the size abbreviations and the stripe colors mean. */
function linKeyHtml() {
  return `<details class="lin-key"><summary>Key to colors and abbreviations</summary>
    <div class="key-body">
      <div><h3>Size</h3>
        <ul class="key-sizes">${SIZE_KEY.map((k) => `<li><b>${esc(k.code)}</b> ${esc(k.name)}</li>`).join("")}</ul>
        <p class="muted small">The size class is shown under the name. T after a size means a trailer.</p></div>
      <div><h3>Blossom color</h3>
        <p class="muted small">The stripe under a name is the blossom color; a bicolor has two halves. No stripe means no color is recorded or it was not recognized. Hover over a name (or press and hold on a phone) for the exact wording.</p>
        <ul class="key-colors">${COLOR_SWATCHES.map((c) => `<li><i style="background:${c.hex}"></i>${esc(c.label)}</li>`).join("")}</ul>
        <h3>Shapes</h3>
        <p class="muted small">A <b>hexagon</b> is a species. A pale italic name appears only as a parent.</p>
        <h3>Repeated cultivars</h3>
        <p class="muted small"><b>×3</b> after a name means the cultivar appears 3 times in the lineage shown, reached by 3 different routes (line-breeding in the ancestors). It is drawn once; use Highlight to find every repeated cultivar.</p></div>
    </div></details>`;
}

function drawGraph(id, up, down) {
  const msg = $("#graph-msg");
  msg.textContent = "";
  let edges = edgeSet(id, "up", up).concat(fanCap(id, edgeSet(id, "down", down), msg));
  let ids = new Set([id]);
  edges.forEach((e) => { ids.add(e.child_id); ids.add(e.parent_id); });
  if (ids.size > MAX_GRAPH_NODES) {
    // too many nodes to draw legibly: keep the nearest generations only
    const keep = edges.filter((e) => e.depth <= 2);
    const k = new Set([id]); keep.forEach((e) => { k.add(e.child_id); k.add(e.parent_id); });
    msg.textContent = `This lineage has ${num(ids.size)} cultivars, too many to draw clearly. Showing two generations each way; lower the generations above to simplify further.`;
    edges = keep; ids = k;
  }
  if (cy) { cy.destroy(); cy = null; }
  const container = $("#graph");
  if (ids.size === 1) {
    container.innerHTML = `<p class="muted" style="padding:16px">No recorded ancestry or descendants to draw for this cultivar.</p>`;
    return;
  }
  container.innerHTML = "";
  const moreNodes = edges.filter((e) => e.more).map((e) => ({ id: e.child_id, n: e.more }));
  const list = [...ids].filter((x) => !x.startsWith("more:"));
  const stmt = db.prepare(`SELECT id, name, kind, color, size_class, color_swatch, color_swatch2, size_code FROM cultivars WHERE id IN (${list.map(() => "?").join(",")})`);
  stmt.bind(list);
  const info = [];
  const reps = routeCountsBoth(edges, id);
  while (stmt.step()) { const r = stmt.getAsObject(); r.rep = reps.get(r.id) || 0; info.push(r); }
  stmt.free();

  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue(n).trim();
  const color = { seed: v("--seed"), pollen: v("--pollen"), sport: v("--sport"), unordered: v("--unordered") };
  // A parent's outline takes the role of the line leaving it (nearest to the focus if it has several).
  const parentRole = new Map(), parentDepth = new Map();
  for (const e of edges) {
    if (e.parent_id === id || e.more) continue;
    if (!parentRole.has(e.parent_id) || e.depth < parentDepth.get(e.parent_id)) { parentRole.set(e.parent_id, e.role); parentDepth.set(e.parent_id, e.depth); }
  }
  const els = [
    ...info.map((n) => ({ data: { id: n.id, label: nodeLabel(n.name, n.size_code, n.rep), rep: n.rep, nm: n.name, tr: traitTokens(n), kind: n.kind, focus: n.id === id ? 1 : 0, prole: parentRole.get(n.id) || "",
        img: n.color_swatch ? bandImage(n.color_swatch, n.color_swatch2) : "", band: n.color_swatch && linShow.color ? 1 : 0, tipColor: n.color || "", tipSize: n.size_class || "" } })),
    ...moreNodes.map((m) => ({ data: { id: m.id, label: `+${m.n} more`, kind: "more", focus: 0 } })),
    ...edges.map((e) => ({ data: { id: `${e.parent_id}>${e.child_id}:${e.role}`, source: e.parent_id, target: e.child_id, role: e.role, certainty: e.certainty } })),
  ];
  if (typeof cytoscapeDagre === "function") { try { cytoscape.use(cytoscapeDagre); } catch (e) { /* already registered */ } }
  const useDagre = typeof window.dagre !== "undefined";
  cy = cytoscape({
    container, elements: els, wheelSensitivity: 0.3, userZoomingEnabled: !WHEEL_GATED, minZoom: 0.15, maxZoom: 2.5,
    layout: useDagre ? { name: "dagre", rankDir: "TB", nodeSep: isNarrow() ? 10 : 18, rankSep: isNarrow() ? 36 : 48, padding: 20 } : { name: "breadthfirst", directed: true, padding: 20, spacingFactor: 1.1 },
    style: [
      { selector: "node", style: {
          label: "data(label)", "font-size": 12, color: v("--text"), "text-valign": "center", "text-halign": "center",
          "text-wrap": "wrap", "text-max-width": isNarrow() ? 84 : 110, shape: "round-rectangle", width: "label", height: "label", padding: "8px",
          "background-color": v("--node-cultivar"), "border-width": 1, "border-color": v("--node-border") } },
      { selector: 'node[kind="stub"]', style: { "background-color": v("--node-stub"), color: v("--muted"), "font-style": "italic" } },
      { selector: 'node[kind="seedling"]', style: { "background-color": v("--node-seedling") } },
      { selector: 'node[kind="more"]', style: { "background-opacity": 0, "border-width": 0, color: v("--muted") } },
      { selector: 'node[kind="species"]', style: { "background-color": v("--node-species"), shape: "hexagon", padding: "14px" } },
      { selector: 'node[prole="seed"]', style: { "border-style": "solid", "border-width": 3, "border-color": color.seed } },
      { selector: 'node[prole="pollen"]', style: { "border-style": "dashed", "border-width": 3, "border-color": color.pollen } },
      { selector: 'node[prole="sport"]', style: { "border-style": "dotted", "border-width": 3, "border-color": color.sport } },
      { selector: 'node[prole="unordered"]', style: { "border-style": "solid", "border-width": 2, "border-color": color.unordered } },
      { selector: "node[band = 1]", style: { "background-image": "data(img)", "background-width": "100%", "background-height": BAND_PX + "px",
          "background-position-x": "0%", "background-position-y": "100%", "background-fit": "none", "background-clip": "node", "background-image-opacity": 1 } },
      { selector: "node[focus = 1]", style: { "border-width": 3, "border-color": v("--accent"), "font-weight": "bold" } },
      { selector: "edge", style: { width: 2, "curve-style": "bezier", "target-arrow-shape": "triangle", "arrow-scale": 0.9,
          "line-color": color.unordered, "target-arrow-color": color.unordered } },
      { selector: 'edge[role="seed"]', style: { "line-style": "solid", width: 3, "line-color": color.seed, "target-arrow-color": color.seed } },
      { selector: 'edge[role="pollen"]', style: { "line-color": color.pollen, "target-arrow-color": color.pollen, "line-style": "dashed", width: 3 } },
      { selector: 'edge[role="sport"]', style: { "line-color": color.sport, "target-arrow-color": color.sport, "line-style": "dotted", width: 3 } },
      { selector: 'edge[role="unordered"]', style: { "line-style": "solid", width: 2, "line-color": color.unordered, "target-arrow-color": color.unordered } },
      { selector: 'edge[certainty != "known"]', style: { opacity: 0.55 } },
      { selector: "node.dim", style: { opacity: 0.2 } },     // trait highlighting: what does not match fades back
      { selector: "edge.dim", style: { opacity: 0.1 } },
    ],
  });
  if (isNarrow()) {   // dagre lays out synchronously, so the layout is already done here
    fitGraph(id);
    requestAnimationFrame(() => { if (cy) { cy.resize(); fitGraph(id); } });   // again once the canvas has its final size
  }
  cy.on("tap", "node", (evt) => { const nid = evt.target.id(); if (nid !== id && !nid.startsWith("more:")) location.hash = "#/c/" + encodeURIComponent(nid); });
  if (WHEEL_GATED) {
    // With a mouse, the wheel scrolls the page until the graph is clicked; leaving the graph (or Esc) hands it back.
    const hint = document.createElement("div");
    hint.className = "graph-hint";
    hint.textContent = "Click the graph to zoom with the mouse wheel";
    container.appendChild(hint);
    const setZoom = (on) => { if (!cy) return; cy.userZoomingEnabled(on); hint.hidden = on; };
    cy.on("tap", (evt) => { if (evt.target === cy) setZoom(true); });
    cy.on("tap", "node", () => setZoom(true));
    container.addEventListener("mouseleave", () => setZoom(false));
    document.addEventListener("keydown", function esc(e) {
      if (!cy || !container.isConnected) { document.removeEventListener("keydown", esc); return; }
      if (e.key === "Escape") setZoom(false);
    });
  }
  cy.on("mouseover", "node", () => { container.style.cursor = "pointer"; });
  cy.on("mouseout", "node", () => { container.style.cursor = ""; });
  // Tooltip with the full color and size text: hover with a mouse, long-press on touch (a tap still opens the cultivar).
  const tip = document.createElement("div");
  tip.className = "graph-tip"; tip.hidden = true; tip.setAttribute("role", "status");
  container.appendChild(tip);
  const hideTip = () => { tip.hidden = true; };
  const showTip = (n) => {
    if (n.data("kind") === "more") return;
    tip.textContent = "";
    const b = document.createElement("strong"); b.textContent = n.data("nm"); tip.appendChild(b);
    const line = (k, v) => { const d = document.createElement("div"); d.textContent = k + ": " + v; tip.appendChild(d); };
    if (n.data("tipColor")) line("Color", n.data("tipColor"));
    if (n.data("tipSize")) line("Size", n.data("tipSize"));
    if (n.data("rep") > 1) line("Repeated", repTitle(n.data("rep")).replace("Reached by ", "reached by "));
    if (!n.data("tipColor") && !n.data("tipSize") && !(n.data("rep") > 1)) { const d = document.createElement("div"); d.className = "muted"; d.textContent = "No color or size recorded"; tip.appendChild(d); }
    tip.hidden = false;
    const rp = n.renderedPosition(), cw = container.clientWidth, w = tip.offsetWidth;
    tip.style.left = Math.max(4, Math.min(rp.x - w / 2, cw - w - 4)) + "px";
    tip.style.top = Math.max(4, Math.min(rp.y + n.renderedOuterHeight() / 2 + 6, container.clientHeight - tip.offsetHeight - 4)) + "px";
  };
  if (WHEEL_GATED) { cy.on("mouseover", "node", (e) => showTip(e.target)); cy.on("mouseout", "node", hideTip); }
  cy.on("taphold", "node", (e) => showTip(e.target));
  cy.on("tap pan zoom drag", hideTip);
}

/* ------------------------------------------------------------------ person page */
function renderPerson(app, id, params) {
  const p = q1("SELECT * FROM people WHERE id = :id", { id });
  if (!p) { app.innerHTML = `<h1>Not found</h1><p><a href="${searchHref()}">Back to search</a></p>`; return; }
  const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
  const total = q1(`SELECT count(*) AS n FROM cultivar_hybridizers ch JOIN cultivars c ON c.id = ch.cultivar_id WHERE ch.person_id = :id AND c.kind = 'cultivar'`, { id }).n;
  const rows = q(`SELECT l.* FROM cultivar_hybridizers ch JOIN cultivar_list l ON l.id = ch.cultivar_id
                  WHERE ch.person_id = :id AND l.kind = 'cultivar' ORDER BY l.name COLLATE NOCASE, l.id LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, { id });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (n) => hashFor("/p/" + encodeURIComponent(id), { page: n > 1 ? n : "" });
  const aliases = p.aliases ? p.aliases.split(" | ") : [];
  app.innerHTML = `
    <div class="crumbs"><a href="${searchHref()}">&larr; Search</a></div>
    <h1>${esc(p.name)}</h1>
    <p class="lede">${esc({ person: "Hybridizer", organization: "Organization", species: "Species" }[p.kind])}${p.country ? `, ${esc(p.country)}` : ""}
      &middot; ${num(total)} ${total === 1 ? "cultivar" : "cultivars"}${aliases.length ? ` &middot; also written as ${aliases.map(esc).join(", ")}` : ""}</p>
    ${rows.length ? `<ul class="results">${rows.map(card).join("")}</ul>` : `<p class="muted">No cultivars recorded.</p>`}
    ${pages > 1 ? `<div class="pager">
        <a class="btn secondary" ${page > 1 ? `href="${link(page - 1)}"` : 'style="visibility:hidden"'}>&larr; Previous</a>
        <span class="muted">Page ${page} of ${pages}</span>
        <a class="btn secondary" ${page < pages ? `href="${link(page + 1)}"` : 'style="visibility:hidden"'}>Next &rarr;</a></div>` : ""}`;
}

/* ------------------------------------------------------------------ species page */
/** Sort key of an AVSA species code: 1, 2, 3, 4, 5, 5a, 5b, 5c, 5c1, 5c2, 5d ... 6, 7, 8, 9, 10. */
function speciesCodeKey(code) {
  const m = /^(\d+)([a-i]?)(\d?)$/.exec(code) || [];
  return [parseInt(m[1] || "999", 10), m[2] || "", m[3] || ""];
}
function renderSpecies(app) {
  const pg = q1("SELECT title, body FROM pages WHERE slug = 'species'");
  // descendants of every species through all generations (a species has progeny, not ancestors)
  const desc = new Map(q(`WITH RECURSIVE d(root, id) AS (
                            SELECT e.parent_id, e.child_id FROM edges e JOIN cultivars s ON s.id = e.parent_id AND s.kind = 'species'
                            UNION SELECT d.root, e.child_id FROM d JOIN edges e ON e.parent_id = d.id)
                          SELECT root, count(DISTINCT id) AS n FROM d GROUP BY root`).map((r) => [r.root, r.n]));
  const rows = q(`SELECT c.id, c.name, c.description, c.notes, c.authority,
                         (SELECT count(*) FROM parentage p WHERE p.parent_id = c.id) AS uses,
                         (SELECT count(*) FROM images i WHERE i.cultivar_id = c.id) AS photos,
                         (SELECT i.file FROM images i WHERE i.cultivar_id = c.id ORDER BY i.sort_order, i.id LIMIT 1) AS photo,
                         (SELECT count(*) FROM external_photos e WHERE e.cultivar_id = c.id) AS ext
                  FROM cultivars c WHERE c.kind = 'species'`);
  const groups = new Map();
  for (const r of rows) {
    const m = /^S\.\s+(\d+[a-i]?\d?)\.\s+(.*)$/.exec(r.name);
    const code = m ? m[1] : "other";
    const rest = m ? m[2] : r.name;
    const isClone = /^cl\./.test(rest);
    const g = groups.get(code) || { code, head: [], clones: [] };
    (isClone ? g.clones : g.head).push(r);
    groups.set(code, g);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const ka = speciesCodeKey(a.code), kb = speciesCodeKey(b.code);
    return ka[0] - kb[0] || ka[1].localeCompare(kb[1]) || ka[2].localeCompare(kb[2]);
  });
  const byName = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true });
  const excerpt = (t) => {
    const s = (t || "").replace(/\s+/g, " ").trim();
    return s.length > 190 ? s.slice(0, s.lastIndexOf(" ", 190)) + "…" : s;
  };
  const item = (r) => `<li class="card${r.photo ? " has-thumb" : ""}">${thumbImg(r.photo)}<div class="card-body"><a class="title" href="#/c/${encodeURIComponent(r.id)}">${esc(r.name)}</a>
      <div class="badges">${/Not in cultivation/.test(r.notes) ? `<span class="badge kind">not in cultivation</span>` : ""}${
        r.photos ? `<span class="badge">photo</span>` : ""}${
        r.ext ? `<span class="badge" title="Links to photos on other sites">${r.ext === 1 ? "photo link" : r.ext + " photo links"}</span>` : ""}${
        desc.get(r.id) ? `<span class="badge" title="${num(r.uses)} direct, ${num(desc.get(r.id))} through all generations">${num(desc.get(r.id))} ${desc.get(r.id) === 1 ? "descendant" : "descendants"}</span>` : ""}</div>
      ${r.authority ? `<div class="meta"><span>Described by ${esc(r.authority)}</span></div>` : ""}
      ${r.description ? `<div class="meta"><span>${esc(excerpt(r.description))}</span></div>` : ""}</div></li>`;
  const label = (g) => g.code === "other" ? "Other" : (g.head[0] ? g.head[0].name.replace(/^S\.\s+/, "") : g.code + ". clones");
  // one hosted photo of a species beside the intro text (the first one, by sort order)
  const pic = q1(`SELECT i.file, i.caption, i.credit, i.width, i.height, c.id AS cid, c.name AS cname
                  FROM images i JOIN cultivars c ON c.id = i.cultivar_id WHERE c.kind = 'species' ORDER BY i.sort_order, i.id LIMIT 1`);
  const figure = pic ? `<figure class="species-fig"><a href="#/c/${encodeURIComponent(pic.cid)}"><img src="${esc(photoUrl(pic.file))}" alt="${esc(pic.cname)}"${pic.width ? ` width="${pic.width}" height="${pic.height}"` : ""}></a>
      <figcaption><a href="#/c/${encodeURIComponent(pic.cid)}">${esc(pic.cname)}</a><br>${captionHtml(pic)}</figcaption></figure>` : "";
  app.innerHTML = `<h1>${esc(pg ? pg.title : "Species")}</h1>
    ${pg ? `<div class="species-intro"><div class="prose">${renderProse(pg.body)}</div>${figure}</div>` : ""}
    <p class="muted">${num(rows.length)} species, subspecies, varieties and clones.</p>
    <nav class="speciesnav" aria-label="Species codes">${ordered.map((g) => `<a href="#/species" data-jump="sp-${esc(g.code)}">${esc(g.code === "other" ? "Other" : g.code)}</a>`).join(" ")}</nav>
    <h2 class="species-title">Streptocarpus section Saintpaulia</h2>
    ${ordered.map((g) => `<section class="speciesgroup" id="sp-${esc(g.code)}">
      <h2>${esc(label(g))}</h2>
      <ul class="results">${g.head.sort(byName).map(item).join("")}${g.clones.sort(byName).map(item).join("")}</ul></section>`).join("")}`;
  $$("[data-jump]", app).forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const t = document.getElementById(a.dataset.jump);
    if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
}

/* ------------------------------------------------------------------ about page */
function renderProse(text) {
  const inline = (s) => {
    let out = "", last = 0;
    const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+|#\/[^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|(https?:\/\/[^\s<]+)|(\bwww\.[^\s<]+)/g;
    for (let m; (m = re.exec(s));) {
      out += esc(s.slice(last, m.index));
      if (m[3]) out += `<strong>${esc(m[3])}</strong>`;
      else if (m[4]) out += `<code>${esc(m[4])}</code>`;
      else {
        const url = m[2] || m[5] || "https://" + m[6];
        const label = m[1] || m[5] || m[6];
        out += url.startsWith("#/") ? `<a href="${esc(url)}">${esc(label)}</a>`   // a page of this site: same tab
                                    : `<a href="${esc(url)}" rel="noopener" target="_blank">${esc(label)}</a>`;
      }
      last = m.index + m[0].length;
    }
    return out + esc(s.slice(last));
  };
  return text.split(/\n{2,}/).map((blk) => {
    const lines = blk.split("\n");
    if (lines.length === 1 && lines[0].startsWith("## ")) return `<h2>${inline(lines[0].slice(3))}</h2>`;
    if (lines.every((l) => l.startsWith("- "))) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`;
    return `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("");
}

function renderAbout(app) {
  const pg = q1("SELECT title, body FROM pages WHERE slug = 'about'");
  app.innerHTML = `<h1>${esc(pg ? pg.title : "Project history")}</h1>
    <div class="prose">${pg ? renderProse(pg.body) : "<p>No project history is available.</p>"}</div>`;
}

function renderDownloads(app) {
  const pg = q1("SELECT title, body FROM pages WHERE slug = 'downloads'");
  app.innerHTML = `<h1>${esc(pg ? pg.title : "Downloads")}</h1>
    ${pg ? `<div class="prose">${renderProse(pg.body)}</div>` : ""}
    <ul class="downloads">${DOWNLOADS.map((d, i) => `<li class="card" id="dl-${i}">
      <h2>${esc(d.title)}</h2><p>${esc(d.text)}</p>
      <p class="muted">${esc(d.format)} <span class="dl-size"></span></p>
      <a class="btn" href="${esc(d.file)}" download hidden>Download</a>
      <span class="muted dl-missing" hidden>Not available in this copy of the site. Run the export script (see the README).</span>
    </li>`).join("")}</ul>`;
  DOWNLOADS.forEach((d, i) => {
    const li = $("#dl-" + i, app);
    fetch(d.file, { method: "HEAD" }).then((r) => {
      if (!r.ok) throw new Error(r.status);
      const n = Number(r.headers.get("content-length"));
      if (n) $(".dl-size", li).textContent = "· " + (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB");
      $(".btn", li).hidden = false;
    }).catch(() => { $(".dl-missing", li).hidden = false; });
  });
}

boot();
