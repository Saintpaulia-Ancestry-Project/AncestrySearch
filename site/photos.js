/* Photos page (route #/photos): send many photos of cultivars that are already in the database (donations, or photos for
 * cultivars added earlier). Each photo is matched to a cultivar by its file name (exact, never guessed) or by a name the
 * contributor types; every cultivar with photos becomes one `update` row with the photo columns of #/submit, sent through the
 * same receiver and review. Uses submit.js, app.js and photokit.js (loaded first). See notes/photos-plan.md.
 */
"use strict";

const PHOTOS_KEY = "av_photos_draft_v1";
const ph = { sid: "", items: [], about: { name: "", contact: "" }, ok: false, sending: false, progress: "", msg: null, ready: false };
let phUid = 0;

function photosSave() {
  try { localStorage.setItem(PHOTOS_KEY, JSON.stringify({ about: ph.about })); } catch (_) { /* storage blocked: still works */ }
}
function photosLoad() {
  try {
    const d = JSON.parse(localStorage.getItem(PHOTOS_KEY) || "null");
    if (d && d.about) ph.about = { ...ph.about, ...d.about };
    if (!ph.about.name) {   // share the name with the other forms' drafts
      for (const k of [typeof QUICK_KEY !== "undefined" ? QUICK_KEY : "", DRAFT_KEY]) {
        if (!k) continue;
        const o = JSON.parse(localStorage.getItem(k) || "null");
        if (o && o.about && o.about.name) { ph.about.name = o.about.name; ph.about.contact = o.about.contact || ""; break; }
      }
    }
  } catch (_) { /* damaged draft: ignore */ }
}

function photosAdd(files) {
  for (const file of files) {
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(file.name)) continue;
    const m = pkMatchFile(file.name);
    ph.items.push({ uid: "ph" + (++phUid), file, url: URL.createObjectURL(file), text: m.text, matches: m.matches, suggest: m.suggest || [],
      id: m.matches.length === 1 ? m.matches[0].id : "", caption: "", credit: "" });
  }
}
const phCultivar = (it) => it.matches.find((m) => m.id === it.id) || null;

function photosErrors() {
  const e = [], per = new Map();
  if (!ph.items.length) e.push("Choose at least one photo.");
  ph.items.forEach((it, i) => {
    const tag = `Photo ${i + 1} (${it.file.name})`;
    if (!clean(it.text)) e.push(`${tag}: type the cultivar's name.`);
    else if (!it.matches.length) e.push(`${tag}: no cultivar named "${clean(it.text)}" is in the database. Check the spelling, or add the cultivar first with Quick add.`);
    else if (!it.id) e.push(`${tag}: several cultivars have this name. Choose the one you mean.`);
    else per.set(it.id, (per.get(it.id) || 0) + 1);
  });
  for (const [id, n] of per) if (n > PK_MAX_PER_CULTIVAR) e.push(`${id}: at most ${PK_MAX_PER_CULTIVAR} photos per cultivar in one go (${n} chosen).`);
  if (!clean(ph.about.name)) e.push("Enter your name (it is shown as the photo credit).");
  if (!ph.ok) e.push("Tick the box confirming you took the photos or have permission to share them.");
  return e;
}

/** The page text, with its "## Good to know" section as a drop-down in a column beside "How it works" (below it on narrow screens). */
function photosIntro(pg) {
  if (!pg) return `<div class="prose"><p>Choose photos of cultivars that are in the database. Each photo is matched to a cultivar by its file name.</p></div>`;
  const i = pg.body.search(/^## Good to know\s*$/m);
  if (i < 0) return `<div class="prose">${renderProse(pg.body)}</div>`;
  const rest = pg.body.slice(i).replace(/^## Good to know\s*\n/, "");
  return `<div class="entry-grid intro-grid"><div class="prose">${renderProse(pg.body.slice(0, i))}</div>
    <aside class="cheat flat"><details class="good-to-know"><summary><strong>Good to know</strong></summary><div class="prose">${renderProse(rest)}</div></details></aside></div>`;
}

function renderPhotos(app) {
  if (!ph.ready) { photosLoad(); ph.ready = true; }
  if (!ph.sid) ph.sid = makeSid();
  const pg = q1("SELECT title, body FROM pages WHERE slug = 'photos'");
  app.innerHTML = `<h1>Send photos</h1>
    ${photosIntro(pg)}
    <datalist id="dl-pk"></datalist>
    <form id="pform" novalidate onsubmit="return false">
      <section class="panel" id="p-drop"><h2>Your photos</h2>
        <p class="hint">JPEG, PNG or WebP. Name each file after its cultivar (<code>Abbey Road.jpg</code>; <code>Abbey Road 2.jpg</code> for a second photo) and the page matches it for you. Your photos are shrunk (to 1600 pixels on the longest side) and camera data, such as location, is removed.</p>
        <p><label class="btn secondary small">Choose photos<input type="file" id="p-files" accept="image/*" multiple hidden></label>
          <span class="muted">or drop them here</span></p>
      </section>
      <section class="panel"><h2>Which cultivar is each photo?</h2>
        <div id="p-summary"></div><div id="p-items"></div></section>
      <section class="panel"><h2>About you</h2>
        <div class="two">${qfield("Your name <span class=req>(required)</span>", `<input data-pa="name" value="${esc(ph.about.name)}" autocomplete="name">`, "Shown as the photo credit.")}
          ${qfield("Contact <span class=req>(optional)</span>", `<input data-pa="contact" value="${esc(ph.about.contact)}" autocomplete="email">`, "Email or other. Only the reviewer sees this; it is never published.")}</div>
        <label class="check"><input type="checkbox" data-pa="ok"${ph.ok ? " checked" : ""}><span>I took these photos or have permission to share them, and I agree they may be published on this site under
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a> (attribution, non-commercial, share-alike) with the credit above.</span></label>
        <p class="hint">To credit a different photographer for one photo, type that name under the photo.</p>
      </section>
      <section id="p-review" class="panel"></section>
    </form>`;
  wirePhotos(app);
  renderPhotoItems();
  refreshPhotos();
}

function phStatus(it) {
  const c = phCultivar(it);
  if (c) return `<span class="ok">✓</span> <a href="#/c/${encodeURIComponent(c.id)}" target="_blank" rel="noopener">${esc(c.name)}</a> <span class="muted">${esc(c.hyb || "")}</span>`;
  if (it.matches.length > 1) {
    return `${it.matches.length} cultivars have this name. Choose: <select data-pi="${it.uid}" data-pick="1"><option value="">Choose…</option>${
      it.matches.map((m) => `<option value="${esc(m.id)}">${esc(pkLabel(m))}</option>`).join("")}</select>`;
  }
  if (it.suggest && it.suggest.length) {
    return `<span class="muted">Not in the database under this name. Did you mean:</span> ${it.suggest.map((m) => `<button type="button" class="secondary small" data-sug="${esc(m.id)}" data-pi="${it.uid}">${esc(m.name)}</button>`).join(" ")}`;
  }
  return clean(it.text) ? `<span class="muted">Not in the database. Check the spelling, or add the cultivar first with <a href="#/quick">Quick add</a>.</span>` : `<span class="muted">Type the cultivar's name.</span>`;
}

function renderPhotoItems() {
  const box = $("#p-items");
  if (!box) return;
  box.innerHTML = ph.items.length ? ph.items.map((it, i) => `<div class="qrow" id="pi-${it.uid}" style="display:flex;gap:12px;align-items:flex-start;border-top:1px solid var(--border);padding:10px 0">
      <img src="${it.url}" alt="" loading="lazy" style="width:84px;height:84px;object-fit:cover;border-radius:6px;flex:none">
      <div style="flex:1;min-width:0">
        <p style="margin:0 0 4px"><strong>${i + 1}.</strong> <span class="muted">${esc(it.file.name)}</span>
          <button type="button" class="secondary small" data-act="del" data-pi="${it.uid}" style="float:right">Remove</button></p>
        <div class="two">${qfield("Cultivar name", `<input data-pi="${it.uid}" data-pf="text" list="dl-pk" autocomplete="off" value="${esc(it.text)}">`, `<span data-status="${it.uid}">${phStatus(it)}</span>`)}
          ${qfield("Caption (optional)", `<input data-pi="${it.uid}" data-pf="caption" value="${esc(it.caption)}">`)}</div>
        ${qfield("Photographer, if not you (optional)", `<input data-pi="${it.uid}" data-pf="credit" value="${esc(it.credit)}" placeholder="${esc(clean(ph.about.name))}">`)}
      </div></div>`).join("") : `<p class="muted">No photos chosen yet.</p>`;
}

function refreshPhotos() {
  const errors = photosErrors(), n = ph.items.length;
  const set = (id, html) => { const el = $("#" + id); if (el) el.innerHTML = html; };
  const ids = new Set(ph.items.filter((it) => it.id).map((it) => it.id));
  const open = ph.items.filter((it) => !it.id).length;
  set("p-summary", n ? `<div class="note-box"><strong>${n}</strong> photo${n === 1 ? "" : "s"}, ${ids.size} cultivar${ids.size === 1 ? "" : "s"} matched${open ? `, <strong>${open}</strong> still to match` : ""}.</div>` : "");
  const m = ph.msg, parts = Math.ceil(n / PK_PER_REQUEST);
  set("p-review", `<h2>Send</h2>
    ${errors.length ? `<div class="error"><strong>Please fix before sending:</strong><ul>${errors.slice(0, 10).map((x) => `<li>${esc(x)}</li>`).join("")}${errors.length > 10 ? `<li>…and ${errors.length - 10} more</li>` : ""}</ul></div>` : `<p class="ok">Everything required is filled in.</p>`}
    <p><button type="button" class="qbtn" id="p-send"${errors.length || ph.sending ? " disabled" : ""}>${ph.sending ? "Sending…" : `Send ${n === 1 ? "my photo" : "my " + n + " photos"}`}</button>
      ${parts > 1 ? `<span class="hint"> (sent in ${parts} parts)</span>` : ""} ${ph.progress ? `<span class="muted">${esc(ph.progress)}</span>` : ""}</p>
    <div id="p-msg" role="status" aria-live="polite">${m ? `<div class="${m.ok ? "note-box" : "error"}">${esc(m.text)}</div>` : ""}</div>
    ${m && m.ok ? `<p><button type="button" class="qbtn" id="p-another">Send more photos</button></p>` : ""}
    <div class="hp" aria-hidden="true"><label>Leave this empty<input tabindex="-1" autocomplete="off" id="p-hp"></label></div>`);
}

function wirePhotos(app) {
  const form = $("#pform", app);
  const add = (files) => { photosAdd([...files]); renderPhotoItems(); refreshPhotos(); };
  $("#p-files", app).addEventListener("change", (ev) => { add(ev.target.files); ev.target.value = ""; });
  const drop = $("#p-drop", app);
  drop.addEventListener("dragover", (ev) => { ev.preventDefault(); });
  drop.addEventListener("drop", (ev) => { ev.preventDefault(); if (ev.dataTransfer && ev.dataTransfer.files.length) add(ev.dataTransfer.files); });
  form.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.pi && t.dataset.pf) {
      const it = ph.items.find((x) => x.uid === t.dataset.pi);
      if (!it) return;
      it[t.dataset.pf] = t.value;
      if (t.dataset.pf === "text") {
        it.matches = pkLookup(t.value);
        it.id = it.matches.length === 1 ? it.matches[0].id : "";
        it.suggest = it.matches.length ? [] : pkSuggestSpecies(t.value);
        const dl = $("#dl-pk"); if (dl) dl.innerHTML = pkSuggest(t.value).map((n) => `<option value="${esc(n)}">`).join("");
        const st = document.querySelector(`[data-status="${it.uid}"]`); if (st) st.innerHTML = phStatus(it);
      }
    } else if (t.dataset.pa) {
      if (t.dataset.pa === "ok") ph.ok = t.checked; else ph.about[t.dataset.pa] = t.value;
      photosSave();
    } else return;
    refreshPhotos();
  });
  form.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.pick) {
      const it = ph.items.find((x) => x.uid === t.dataset.pi);
      if (it) { it.id = t.value; const st = document.querySelector(`[data-status="${it.uid}"]`); if (st) st.innerHTML = phStatus(it); refreshPhotos(); }
    }
  });
  form.addEventListener("click", (ev) => {
    const t = ev.target;
    if (t.dataset.sug) {   // "Did you mean": take the clicked species name
      const it = ph.items.find((x) => x.uid === t.dataset.pi);
      if (it) {
        const hit = it.suggest.find((m) => m.id === t.dataset.sug);
        it.text = hit.name; it.matches = pkLookup(hit.name); it.id = hit.id; it.suggest = [];
        renderPhotoItems(); refreshPhotos();
      }
      return;
    }
    if (t.id === "p-send") photosSend();
    else if (t.id === "p-another") photosReset();
    else if (t.dataset.act === "del") {
      const it = ph.items.find((x) => x.uid === t.dataset.pi);
      if (it) { URL.revokeObjectURL(it.url); ph.items = ph.items.filter((x) => x !== it); renderPhotoItems(); refreshPhotos(); }
    }
  });
}

function photosReset() {
  ph.items.forEach((it) => URL.revokeObjectURL(it.url));
  Object.assign(ph, { sid: makeSid(), items: [], msg: null, sending: false, progress: "", ok: false });
  renderPhotos($("#app"));
}

/** One `update` row per cultivar in a request; the photos of a cultivar are in photo_files (| separated). */
function photosRows(sid, reqNo, group) {
  const byId = new Map();
  for (const g of group) { if (!byId.has(g.it.id)) byId.set(g.it.id, []); byId.get(g.it.id).push(g); }
  let n = 0;
  return [...byId.entries()].map(([id, list]) => {
    const row = Object.fromEntries(CSV_COLS.map((k) => [k, ""]));
    const c = phCultivar(list[0].it);
    n++;
    return Object.assign(row, {
      submission_id: sid, entry_no: String(n), submitter_name: clean(ph.about.name), contact: clean(ph.about.contact), agreed_license: "yes",
      action: "update", existing_id: id, name: c.name,
      photo_files: list.map((g) => g.name).join("|"),
      photo_captions: list.some((g) => clean(g.it.caption)) ? list.map((g) => pipeSafe(g.it.caption)).join("|") : "",
      photo_credits: list.map((g) => pipeSafe(g.it.credit || ph.about.name)).join("|"),
      photo_permission: "yes",
    });
  });
}

/** Shrink and send the photos in requests of at most PK_PER_REQUEST photos (and PK_MAX_BASE64 of text). Each request has its own submission id. */
async function photosSend() {
  if (ph.sending) return;
  if (photosErrors().length) { refreshPhotos(); return; }
  ph.sending = true; ph.msg = null; ph.progress = ""; refreshPhotos();
  const total = ph.items.length;
  let cur = { group: [], bytes: 0, ids: new Map() }, sent = 0, req = 0;
  const flush = async () => {
    if (!cur.group.length) return;
    req++;
    const sid = req === 1 ? ph.sid : `${ph.sid}-${req}`;
    cur.group.forEach((g, k) => { g.name = pkFileName(sid, req, k + 1, 1, g.it.file); });
    const photos = cur.group.map((g) => ({ name: g.name, data: g.data }));
    const hp = $("#p-hp");
    await pkPost({ v: 1, sid, hp: hp ? hp.value : "", rows: photosRows(sid, req, cur.group), photos }, sent ? `${sent} photo${sent === 1 ? "" : "s"}` : "");
    sent += photos.length;
    cur = { group: [], bytes: 0, ids: new Map() };
  };
  try {
    for (const it of ph.items) {
      const nm = phCultivar(it).name.toLowerCase();
      const other = cur.ids.get(nm);
      if (other && other !== it.id) await flush();   // two cultivars with one name cannot share a request (the receiver rejects it)
      ph.progress = `Preparing photo ${sent + cur.group.length + 1} of ${total}…`; refreshPhotos();
      const data = await pkEncode(it.file);
      if (cur.group.length >= PK_PER_REQUEST || cur.bytes + data.length > PK_MAX_BASE64) await flush();
      cur.group.push({ it, data, name: "" }); cur.bytes += data.length; cur.ids.set(phCultivar(it).name.toLowerCase(), it.id);
    }
    await flush();
    const cultivars = new Set(ph.items.map((it) => it.id)).size;
    ph.msg = { ok: true, text: `Thank you! ${sent === 1 ? "Your photo was" : "Your " + sent + " photos were"} received for ${cultivars} cultivar${cultivars === 1 ? "" : "s"}. Your reference is ${ph.sid}. A reviewer will check ${sent === 1 ? "it" : "them"} before anything is added.` };
  } catch (err) {
    ph.msg = { ok: false, text: err.message };
  }
  ph.sending = false; ph.progress = "";
  refreshPhotos();
}
