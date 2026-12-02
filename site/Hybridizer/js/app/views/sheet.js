// Spreadsheet view: one row per seedling, editable in place. Only the rows on screen are built (thousands of seedlings stay fast).
// Click or tap a cell and type, Enter / Tab / arrows move, Esc cancels, Delete clears, paste a block copied from a spreadsheet, Ctrl+Z undoes.
// Every edit is a normal per-field edit of the record (stamped, synced). Logic that needs no DOM lives in ../sheet-model.js.
import { h, showDate, blobUrl } from "../dom.js";
import { statusChip, STATUSES, STATUS_LABEL, msgOf } from "./common.js";
import { preparePhoto } from "../photos.js";
import { parentPicker } from "../picker.js";
import { familyOf, seedlingLabel } from "../lineage.js";
import { refKind } from "../../core/ids.js";
import { compareLabels } from "../../core/codes.js";
import { COLUMNS, COLUMN_IDS, buildRows, filterRows, sortRows, flatten, cellText, coerce, parseTsv, planPaste, toCsv, UndoStack, crossLabel, isEditable, opensEditor, toTsv, rangeMatrix, fillMatrix, planClear, planTraitChanges, TRAIT_NAME_MAX, TRAIT_VALUE_MAX } from "../sheet-model.js";

const COLS_KEY = "hybridizer-sheet-cols";
const OPEN_W = 64;
let gridId = 0;

function loadCols() {
  try { const a = JSON.parse(localStorage.getItem(COLS_KEY)); if (Array.isArray(a)) { const ok = COLUMN_IDS.filter((id) => a.includes(id)); if (ok.length) return ok.includes("label") ? ok : ["label", ...ok]; } } catch (_) { /* default */ }
  return COLUMN_IDS.slice();
}
const saveCols = (ids) => { try { localStorage.setItem(COLS_KEY, JSON.stringify(ids)); } catch (_) { /* not remembered */ } };

export async function sheetPage(app, parts, query) {
  const { repo } = app, gid = "sg" + ++gridId;
  const [crossesLive, seedlings, photos, traits, settings] = await Promise.all([repo.list("crosses"), repo.list("seedlings"), repo.list("photos"), repo.list("traits"), repo.getSettings()]);
  const crosses = [...crossesLive].sort((a, b) => compareLabels(crossLabel(a), crossLabel(b)));
  const ROW_H = settings.density === "compact" ? 36 : 48, HEAD_H = ROW_H, OVERSCAN = 6;
  const st = { q: (query.get("q") || "").trim(), status: query.get("status") || "", cross: query.get("cross") || "", sort: query.get("sort") || "", dir: query.get("dir") === "desc" ? "desc" : "asc", group: query.get("group") !== "0", family: query.get("family") || "" };
  // Family mode (#/sheet?family=<seedling id>): only that seedling and every seedling that came from it, with a Gen. column
  const famMap = st.family ? familyOf(st.family, crossesLive, seedlings) : null, famOn = !!famMap && famMap.size > 0;
  const chosen = loadCols(), visCols = COLUMNS.filter((c) => (c.familyOnly ? famOn : chosen.includes(c.id)));
  const grouped = st.group && !st.sort;

  let all = buildRows(crossesLive, seedlings, photos, traits), items = [], rowIndex = new Map();
  if (famOn) for (const r of all) r.gen = famMap.get(r.id);
  const inScope = (r) => !famOn || famMap.has(r.id), scopeCount = () => (famOn ? all.reduce((n, r) => n + (famMap.has(r.id) ? 1 : 0), 0) : all.length);
  const byId = () => new Map(all.map((r) => [r.id, r]));
  const rebuild = () => {
    items = flatten(sortRows(filterRows(all.filter(inScope), st), famOn && !st.sort ? { sort: "generation" } : st), { group: grouped });
    rowIndex = new Map(); items.forEach((it, i) => { if (it.type === "row") rowIndex.set(it.row.id, i); });
  };
  rebuild();

  const root = h("div", { class: "sheet" }, h("h1", {}, "Spreadsheet"));
  if (!crossesLive.length) { root.append(h("p", {}, "No crosses yet. ", h("a", { href: "#/cross/new" }, "Record a cross"), " first, then add its seedlings here or on the cross page.")); return root; }

  // ---------------------------------------------------------------- toolbar
  const hashFor = (o) => { const p = new URLSearchParams(); const m = { ...st, group: st.group ? "" : "0", ...o }; for (const k of ["q", "status", "cross", "sort", "dir", "group", "family"]) if (m[k] && !(k === "dir" && !m.sort)) p.set(k, m[k]); const s = p.toString(); return "#/sheet" + (s ? "?" + s : ""); };
  const crossSel = h("select", { name: "cross", "aria-label": "Cross" }, h("option", { value: "" }, "All crosses"), ...crosses.map((c) => h("option", { value: c.id, selected: c.id === st.cross }, crossLabel(c))));
  const statusSel = h("select", { name: "status", "aria-label": "Status" }, h("option", { value: "" }, "Any status"), ...STATUSES.map((s) => h("option", { value: s, selected: s === st.status }, STATUS_LABEL[s])));
  const qInput = h("input", { type: "search", name: "q", value: st.q, placeholder: "Search every cell", "aria-label": "Search" });
  const groupBox = h("input", { type: "checkbox", name: "group", checked: grouped, disabled: !!st.sort });
  const bar = h("form", { class: "sheet-bar", role: "search", onsubmit: (e) => { e.preventDefault(); location.hash = hashFor({ q: qInput.value.trim(), status: statusSel.value, cross: crossSel.value, group: groupBox.checked || st.sort ? "" : "0" }); } },
    qInput, crossSel, statusSel, h("label", { class: "inline" }, groupBox, " Group by cross"), h("button", {}, "Apply"),
    st.sort ? h("a", { class: "btn secondary", href: hashFor({ sort: "", dir: "" }) }, "Clear sort") : null);
  root.append(bar);

  if (st.family && !famOn) root.append(h("p", { class: "muted" }, "That seedling is not here any more, so every seedling is shown. ", h("a", { href: hashFor({ family: "" }) }, "Clear")));
  if (famOn) {
    const top = all.find((r) => r.id === st.family), gens = Math.max(...famMap.values()) + 1, n = scopeCount();
    root.append(h("div", { class: "panel familybar" }, h("b", {}, "Family of " + (top ? seedlingLabel(top.rec, top.cross) : "this seedling")),
      ` \u00B7 ${n} seedling${n === 1 ? "" : "s"} in ${gens} generation${gens === 1 ? "" : "s"} (Gen. 0 is the seedling itself). `,
      h("a", { href: "#/seedling/" + st.family }, "Open the seedling"), " \u00B7 ", h("a", { href: hashFor({ family: "" }) }, "Show all seedlings")));
  }
  const chooser = h("details", { class: "colpick" }, h("summary", {}, "Columns"),
    h("div", {}, ...COLUMNS.filter((c) => !c.familyOnly).map((c) => h("label", { class: "inline" }, h("input", { type: "checkbox", checked: chosen.includes(c.id), disabled: c.id === "label", onchange: (e) => { const now = new Set(chosen); if (e.target.checked) now.add(c.id); else now.delete(c.id); saveCols(COLUMN_IDS.filter((x) => now.has(x))); app.rerender(true); } }), " " + c.title))));
  const undo = new UndoStack(200), redo = new UndoStack(200);
  const undoBtn = h("button", { class: "secondary lab", disabled: true, onclick: () => doUndo() }, "Undo");
  const redoBtn = h("button", { class: "secondary lab", disabled: true, onclick: () => doRedo() }, "Redo");
  const rangeBtn = h("button", { class: "secondary", "aria-pressed": "false", title: "Tap the first cell, then the last cell, to select the block between them", onclick: () => { extendMode = !extendMode; anchorSet = false; rangeBtn.setAttribute("aria-pressed", String(extendMode)); rangeBtn.classList.toggle("on", extendMode); toast(extendMode ? "Select range is on: tap the first cell, then the last cell." : "Select range is off."); } }, "Select range");
  const delBtn = h("button", { class: "secondary", title: "Move the selected rows to the Trash (Ctrl+Delete). Undo brings them back.", onclick: () => deleteRows() }, "Delete row");
  const count = h("span", { class: "muted", role: "status" });
  const rangeNote = h("p", { class: "muted small rangenote", role: "status" });          // its own line of fixed height: the grid must not move under the pointer while dragging
  const addCross = h("select", { "aria-label": "Add a seedling to this cross" }, ...crosses.map((c) => h("option", { value: c.id, selected: c.id === (st.cross || crosses[crosses.length - 1].id) }, crossLabel(c))));
  const addBtn = h("button", { onclick: () => addRow() }, "Add seedling");
  const exportBtn = h("button", { class: "secondary", onclick: exportCsv }, "Export CSV");
  const group = (label, ...kids) => h("div", { class: "tgroup", role: "group", "aria-label": label }, ...kids);
  const tools = h("div", { class: "sheet-tools" },
    group("Add a seedling", addCross, addBtn), group("Selected cells and rows", rangeBtn, delBtn), group("Undo and redo", undoBtn, redoBtn), group("Columns and export", chooser, exportBtn), count);
  root.append(tools);
  root.append(h("details", { class: "sheethelp muted small" }, h("summary", {}, "Help: editing, selecting, copying and deleting"), h("p", {}, "Click a cell and type to change it. Enter and Tab move on, Esc cancels, Delete clears. Drag, or hold Shift and use the arrows or click, to select a block of cells (on a phone use Select range): then copy it, press Delete to empty it, or paste to fill it. Ctrl+Delete (or the Delete row button) moves the selected rows to the Trash. Paste a block copied from a spreadsheet to fill several cells. Ctrl+Z undoes.")));

  root.append(rangeNote);

  // ---------------------------------------------------------------- the grid
  const colsAll = [...visCols.map((c) => c.width), OPEN_W], template = [...visCols.map((c) => (c.long ? `minmax(${c.width}px, 1fr)` : c.width + "px")), OPEN_W + "px"].join(" "), totalW = colsAll.reduce((a, b) => a + b, 0);
  const scroll = h("div", { class: "sheet-scroll", role: "grid", tabindex: "0", "aria-label": "Seedlings", "aria-rowcount": String(items.length + 1), "aria-colcount": String(visCols.length + 1) });
  const inner = h("div", { class: "sheet-inner" }), body = h("div", { class: "sheet-body" });
  inner.style.minWidth = totalW + "px";                 // on a wide screen the Description and Notes columns grow to fill the width
  const head = h("div", { class: "srow shead", role: "row", "aria-rowindex": "1" });
  head.style.gridTemplateColumns = template; head.style.height = HEAD_H + "px";
  visCols.forEach((c, ci) => {
    const active = st.sort === c.id;
    const cell = h("div", { class: "cell hcell" + (ci === 0 ? " first" : ""), role: "columnheader", "aria-colindex": String(ci + 1), "aria-sort": active ? (st.dir === "desc" ? "descending" : "ascending") : "none" },
      h("a", { href: hashFor({ sort: active && st.dir === "desc" ? "" : c.id, dir: active && st.dir === "asc" ? "desc" : "asc" }), title: "Sort by " + c.title }, c.title, active ? (st.dir === "desc" ? " ▼" : " ▲") : ""));
    head.append(cell);
  });
  head.append(h("div", { class: "cell hcell", role: "columnheader", "aria-colindex": String(visCols.length + 1) }, ""));
  inner.append(head, body); scroll.append(inner); root.append(scroll);

  const first = items.find((i) => i.type === "row");
  let sel = { id: first ? first.row.id : null, col: 0 }, ext = null, curRect = null, extendMode = false, anchorSet = false, drag = null, justDragged = false, editing = null, busy = false, lastPointer = "mouse", lastFirst = -1, lastLast = -1;
  const urlCache = new Map();
  const selIndex = () => (sel.id !== null && rowIndex.has(sel.id) ? rowIndex.get(sel.id) : -1);
  const cellId = (i, ci) => `${gid}-${i}-${ci}`;
  /** The selected block (null for a single cell): item indexes of its first and last row, and its first and last column. */
  function rect() {
    if (!ext) return null;
    const a = selIndex(), b = rowIndex.has(ext.id) ? rowIndex.get(ext.id) : -1;
    if (a < 0 || b < 0) return null;
    const r0 = Math.min(a, b), r1 = Math.max(a, b), c0 = Math.min(sel.col, ext.col), c1 = Math.max(sel.col, ext.col);
    return r0 === r1 && c0 === c1 ? null : { r0, r1, c0, c1 };
  }
  const rangeRows = (rt) => items.slice(rt.r0, rt.r1 + 1).filter((x) => x.type === "row").map((x) => x.row);
  const rangeCols = (rt) => visCols.slice(rt.c0, rt.c1 + 1);
  const cellsIn = (rt) => rangeRows(rt).length * (rt.c1 - rt.c0 + 1);

  function thumbImg(p) {
    const img = h("img", { class: "thumb sm", alt: "" }), sha = p.thumb_sha256 || p.sha256;
    const u = urlCache.get(sha);
    if (u) img.src = u; else repo.getBlob(sha).then((b) => { if (!b) return; const url = urlCache.get(sha) || blobUrl(b.bytes); urlCache.set(sha, url); img.src = url; }).catch(() => {});
    return img;
  }

  function cellContent(row, col) {
    const r = row.rec;
    switch (col.kind) {
      case "status": return [statusChip(r.status)];
      case "parent": {
        const name = row.cross[col.nameField], ref = row.cross[col.refField], k = refKind(ref);
        if (!name) return [""];
        return [name, k === "official" ? h("a", { class: "plink", href: "../#/c/" + encodeURIComponent(ref), target: "_blank", rel: "noopener noreferrer", title: "Official page", "aria-label": "Official page of " + name }, "\u2197")
          : k === "local" ? h("a", { class: "plink", href: "#/seedling/" + ref, title: "Your own seedling", "aria-label": "Open " + name }, "\u2197") : null];
      }
      case "date": return [showDate(r.date_added)];
      case "cross": return [h("a", { href: "#/cross/" + row.cross.id }, crossLabel(row.cross))];
      case "photo": return [row.photos[0] ? h("a", { href: "#/seedling/" + row.id, "aria-label": "Open seedling " + r.label }, thumbImg(row.photos[0])) : null, row.photos.length > 1 ? h("span", { class: "badge" }, String(row.photos.length)) : null,
        h("button", { class: "plus", "aria-label": "Add a photo to seedling " + r.label, title: "Add a photo", onclick: () => pickPhoto(row.id) }, "+")];
      default: return [cellText(row, col.id)];
    }
  }

  const inRange = (i, ci) => !!curRect && i >= curRect.r0 && i <= curRect.r1 && ci >= curRect.c0 && ci <= curRect.c1;

  function rowEl(i) {
    const it = items[i], el = h("div", { class: "srow", role: "row", "aria-rowindex": String(i + 2) });
    el.style.gridTemplateColumns = template; el.style.height = ROW_H + "px";
    if (it.type === "group") {
      el.classList.add("sgroup");
      const g = h("div", { class: "gcell", role: "gridcell" }, h("a", { href: "#/cross/" + it.cross.id }, crossLabel(it.cross)), h("span", { class: "muted" }, ` · ${it.cross.seed_parent_name || "unknown"} × ${it.cross.pollen_parent_name || "unknown"} · ${it.count} seedling${it.count === 1 ? "" : "s"}`));
      g.style.gridColumn = "1 / -1"; el.append(g); return el;
    }
    const row = it.row, isSelRow = row.id === sel.id;
    visCols.forEach((col, ci) => {
      const cell = h("div", { class: "cell k-" + col.kind + (ci === 0 ? " first" : "") + (isSelRow && sel.col === ci ? " sel" : "") + (inRange(i, ci) ? " inrange" : "") + (opensEditor(col) ? " editable" : ""), role: "gridcell", id: cellId(i, ci), "aria-colindex": String(ci + 1), "aria-selected": String((isSelRow && sel.col === ci) || inRange(i, ci)), "data-r": row.id, "data-c": String(ci) }, ...cellContent(row, col));
      if (col.kind === "text" || col.kind === "traits" || col.kind === "parent") cell.title = cellText(row, col.id);
      el.append(cell);
    });
    el.append(h("div", { class: "cell k-open", role: "gridcell", "aria-colindex": String(visCols.length + 1) }, h("a", { href: "#/seedling/" + row.id, "aria-label": "Open seedling " + row.rec.label }, "Open")));
    return el;
  }

  function renderWindow(force = false) {
    if (editing) return;
    const viewH = scroll.clientHeight || 600, top = Math.max(0, scroll.scrollTop - HEAD_H);
    const firstI = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN), lastI = Math.min(items.length, firstI + Math.ceil(viewH / ROW_H) + OVERSCAN * 2);
    if (!force && firstI === lastFirst && lastI === lastLast) return;
    lastFirst = firstI; lastLast = lastI; curRect = rect();
    body.style.paddingTop = firstI * ROW_H + "px"; body.style.paddingBottom = (items.length - lastI) * ROW_H + "px";
    const frag = document.createDocumentFragment();
    for (let i = firstI; i < lastI; i++) frag.append(rowEl(i));
    body.replaceChildren(frag);
    const si = selIndex(); scroll.setAttribute("aria-activedescendant", si >= 0 ? cellId(si, sel.col) : "");
    count.textContent = `${rowIndex.size} of ${scopeCount()} seedling${scopeCount() === 1 ? "" : "s"}`;
    rangeNote.textContent = curRect ? `${cellsIn(curRect)} cells selected. Ctrl+C copies them, Delete empties them, Esc selects one cell.` : "";
    undoBtn.disabled = !undo.size; redoBtn.disabled = !redo.size;
    { const n = targetRows().length; delBtn.disabled = !n; delBtn.textContent = n > 1 ? `Delete ${n} rows` : "Delete row"; }
    undoBtn.textContent = undo.size ? "Undo: " + undo.peek().label : "Undo"; redoBtn.textContent = redo.size ? "Redo: " + redo.peek().label : "Redo";
    undoBtn.title = undo.size ? "Undo: " + undo.peek().label + " (Ctrl+Z)" : "Nothing to undo"; redoBtn.title = redo.size ? "Redo: " + redo.peek().label + " (Ctrl+Y)" : "Nothing to redo";
  }
  const refresh = () => renderWindow(true);

  function ensureVisible(i, col = sel.col) {
    const rowTop = HEAD_H + i * ROW_H, viewH = scroll.clientHeight;
    if (rowTop < scroll.scrollTop + HEAD_H) scroll.scrollTop = rowTop - HEAD_H;
    else if (rowTop + ROW_H > scroll.scrollTop + viewH) scroll.scrollTop = rowTop + ROW_H - viewH;
    refresh();
    const el = document.getElementById(cellId(i, col)); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function select(id, col) { ext = null; sel = { id, col: Math.max(0, Math.min(visCols.length - 1, col)) }; const i = selIndex(); if (i >= 0) ensureVisible(i); }
  function stepRow(from, dir) { let i = from + dir; while (i >= 0 && i < items.length && items[i].type !== "row") i += dir; return i >= 0 && i < items.length ? i : -1; }
  function move(dr, dc) {
    let i = selIndex(), c = sel.col + dc;
    if (i < 0) return;
    if (dr) { const n = stepRow(i, dr); if (n >= 0) i = n; }
    if (c >= visCols.length) { const n = stepRow(i, 1); if (n >= 0) { i = n; c = 0; } else c = visCols.length - 1; }
    if (c < 0) { const n = stepRow(i, -1); if (n >= 0) { i = n; c = visCols.length - 1; } else c = 0; }
    select(items[i].row.id, c);
  }

  /** Shift+arrow: move the far corner of the selected block (the active cell stays where it was). */
  function extend(dr, dc) {
    const base = ext || sel, i0 = rowIndex.get(base.id); if (i0 === undefined) return;
    let i = i0; if (dr) { const n = stepRow(i, dr); if (n >= 0) i = n; }
    ext = { id: items[i].row.id, col: Math.max(0, Math.min(visCols.length - 1, base.col + dc)) };
    ensureVisible(i, ext.col);
  }

  // ---------------------------------------------------------------- editing
  const toast = (m, bad, action) => app.toast(m, bad, action);
  /** Remember a change so it can be undone, and tell the person how (the button is on the message, because a phone has no Ctrl+Z). */
  function record(entry, label, msg) { entry.label = label; undo.push(entry); redo.clear(); toast(msg || `Changed ${label}.`, false, { label: "Undo", onclick: () => doUndo() }); }
  function startEdit(typed = null) {
    if (editing || busy) return;
    const i = selIndex(), col = visCols[sel.col]; if (i < 0 || !opensEditor(col)) return;
    const row = items[i].row, cell = document.getElementById(cellId(i, sel.col)); if (!cell) return;
    if (col.editor === "traits") return editTraits(row, cell);
    const cur = col.cross ? (row.cross[col.nameField] ?? "") : (row.rec[col.field] ?? "");
    const isParent = col.kind === "parent", isLong = !!col.long;
    let ed, input = null, hidden = null;
    if (isParent) { ed = parentPicker(app, { label: col.title, nameField: "name", refField: "ref", name: cur, ref: row.cross[col.refField] ?? "", excludeCrossId: row.cross.id }); input = ed.querySelector("input[type=text]"); hidden = ed.querySelector("input[type=hidden]"); }
    else if (col.kind === "status") ed = h("select", { "aria-label": col.title }, ...STATUSES.map((s) => h("option", { value: s, selected: s === row.rec.status }, STATUS_LABEL[s])));
    else if (col.kind === "date") ed = h("input", { type: "date", "aria-label": col.title, value: cur });
    else if (isLong) {
      // a roomy panel next to the cell: all the text is visible and the caret goes to the end, so a clarification can be added or the caret placed with a click
      input = h("textarea", { "aria-label": col.title, rows: Math.max(8, Math.min(18, String(cur).split("\n").length + Math.ceil(String(cur).length / 55))) }, cur);
      ed = h("div", { class: "longedit", role: "group", "aria-label": `${col.title} of seedling ${row.rec.label}` },
        h("div", { class: "lhead" }, `${col.title}, seedling ${row.rec.label}`), input,
        h("div", { class: "lbtns" },
          h("button", { type: "button", onclick: () => finish(true, 0, 0) }, "Save"),
          h("button", { type: "button", class: "secondary", onclick: () => finish(false) }, "Cancel"),
          h("button", { type: "button", class: "secondary", onclick: () => { input.value = cur; input.focus(); input.setSelectionRange(cur.length, cur.length); } }, "Restore original")),
        h("div", { class: "muted small" }, "Enter adds a line. Ctrl+Enter saves. Esc cancels and keeps the original."));
      ed.querySelector(".lbtns").addEventListener("pointerdown", (e) => e.preventDefault());       // keep the caret in the text while a button is pressed
    } else { input = h("input", { type: "text", "aria-label": col.title, value: cur }); ed = input; }
    editing = { row, col, cell, ed, input, hidden, original: cur, done: false };
    cell.classList.add("editing"); if (isParent) cell.classList.add("pop");
    cell.replaceChildren(ed);
    if (isLong) placePanel(ed, cell);
    (input || ed).focus();
    if (col.kind === "status" && typed) { const m = STATUSES.find((s) => STATUS_LABEL[s].toLowerCase().startsWith(typed.toLowerCase())); if (m) ed.value = m; }
    if (isParent) { if (typed !== null) { input.value = typed; input.dispatchEvent(new Event("input")); } }
    else if (input && input.setSelectionRange) {
      if (typed !== null) { input.select(); if (!document.execCommand("insertText", false, typed)) input.value = typed; }       // replaces the text, and the box's own undo can bring it back
      else { const n = input.value.length; input.setSelectionRange(n, n); if (isLong) input.scrollTop = input.scrollHeight; }
    }
    ed.addEventListener("keydown", (e) => {
      if (isParent && e.defaultPrevented) { e.stopPropagation(); return; }     // the picker used the key (choosing a suggestion, closing its list)
      if (isLong) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true, 0, 0); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false); }
      } else if (e.key === "Enter") { e.preventDefault(); finish(true, 1, 0); }
      else if (e.key === "Tab") { e.preventDefault(); finish(true, 0, e.shiftKey ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
      e.stopPropagation();                                                  // everything else (including Ctrl+Z) belongs to the box
    });
    if (isParent || isLong) ed.addEventListener("focusout", (e) => { if (editing && !editing.done && !ed.contains(e.relatedTarget)) setTimeout(() => { if (editing && !editing.done && !ed.contains(document.activeElement)) finish(true, 0, 0, false); }, 150); });
    else ed.addEventListener("blur", () => { if (editing && !editing.done) finish(true, 0, 0, false); });
    if (col.kind === "status") ed.addEventListener("change", () => finish(true, 0, 0));
  }

  // ---------------------------------------------------------------- traits: a panel listing the traits of a seedling (each trait is its own record)
  function editTraits(row, cell) {
    const dl = h("datalist", { id: gid + "-tnames" }, ...[...new Set(all.flatMap((r) => r.traits.map((t) => t.trait)))].sort(compareLabels).map((n) => h("option", { value: n })));
    const err = h("div", { class: "bad", role: "alert" }), list = h("div", { class: "trows" }), rowsUi = [];
    const addRowUi = (t) => {
      const name = h("input", { type: "text", "aria-label": "Trait name", value: t ? t.trait : "", list: dl.id, maxlength: TRAIT_NAME_MAX, placeholder: "Trait (for example bloom size)" });
      const value = h("input", { type: "text", "aria-label": "Value", value: t ? (t.value ?? "") : "", maxlength: TRAIT_VALUE_MAX, placeholder: "Value" });
      const u = { id: t ? t.id : null, name, value, removed: false, el: null };
      const btn = h("button", { type: "button", class: "secondary", onclick: () => {
        if (!u.id) { u.el.remove(); rowsUi.splice(rowsUi.indexOf(u), 1); placePanel(panel, cell); return; }               // a row that is not saved yet is just dropped
        u.removed = !u.removed; u.el.classList.toggle("removed", u.removed); btn.textContent = u.removed ? "Keep" : "Remove"; name.disabled = u.removed; value.disabled = u.removed;
      } }, "Remove");
      u.el = h("div", { class: "trow" }, name, value, btn); rowsUi.push(u); list.append(u.el); return u;
    };
    row.traits.forEach((t) => addRowUi(t)); addRowUi(null);
    const rowsNow = () => rowsUi.map((u) => ({ id: u.id, name: u.name.value, value: u.value.value, removed: u.removed }));
    const panel = h("div", { class: "longedit traitedit", role: "group", "aria-label": `Traits of seedling ${row.rec.label}` },
      h("div", { class: "lhead" }, `Traits, seedling ${row.rec.label}`), dl, list,
      h("div", { class: "lbtns" }, h("button", { type: "button", class: "secondary", onclick: () => { const u = addRowUi(null); placePanel(panel, cell); u.name.focus(); } }, "Add another trait")), err,
      h("div", { class: "lbtns" }, h("button", { type: "button", onclick: () => saveTraits() }, "Save"), h("button", { type: "button", class: "secondary", onclick: () => cancelTraits() }, "Cancel")),
      h("div", { class: "muted small" }, "Enter saves. Esc cancels. Remove marks a trait to be removed when you save."));
    editing = { row, col: visCols[sel.col], cell, ed: panel, input: null, hidden: null, original: "", done: false, traits: true, rowsNow, err };
    cell.classList.add("editing"); cell.replaceChildren(panel); placePanel(panel, cell);
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); saveTraits(); }
      else if (e.key === "Escape") { e.preventDefault(); cancelTraits(); }
      e.stopPropagation();
    });
    (row.traits.length ? rowsUi[0].value : rowsUi[rowsUi.length - 1].name).focus();
  }
  function closeTraits() { const e = editing; if (!e) return; e.done = true; editing = null; refresh(); scroll.focus({ preventScroll: true }); }
  function cancelTraits() {
    const e = editing; if (!e || !e.traits || busy) return;
    const p = planTraitChanges(e.row.traits, e.rowsNow());
    const changed = p.creates.length + p.updates.length + p.deletes.length + p.errors.length > 0;          // typed text that cannot be saved counts too
    closeTraits(); if (changed) toast("Edit cancelled: the original is kept.");
  }
  async function reloadTraits(seedlingId) { const row = byId().get(seedlingId); if (row) row.traits = await repo.traitsOf(seedlingId); app.dirty(); }
  /** Apply (or reverse) the steps of one traits save. Undo goes backwards: created traits go to the Trash, removed ones come back, renamed ones get their old text. */
  async function runTraitOps(ops, dir) {
    for (const o of dir === "undo" ? [...ops].reverse() : ops) {
      if (o.kind === "create") { if (dir === "undo") await repo.softDelete("traits", o.id); else await repo.restore("traits", o.id); }
      else if (o.kind === "delete") { if (dir === "undo") await repo.restore("traits", o.id); else await repo.softDelete("traits", o.id); }
      else await repo.update("traits", o.id, dir === "undo" ? o.before : o.patch);
    }
  }
  async function saveTraits() {
    const e = editing; if (!e || !e.traits || e.done || busy) return;
    const plan = planTraitChanges(e.row.traits, e.rowsNow());
    if (plan.errors.length) { e.err.textContent = plan.errors.join(" "); return; }
    const n = plan.creates.length + plan.updates.length + plan.deletes.length;
    if (!n) return closeTraits();
    busy = true; const done = [], id = e.row.id;
    try {
      for (const tid of plan.deletes) { await repo.softDelete("traits", tid); done.push({ kind: "delete", id: tid }); }
      for (const u of plan.updates) { await repo.update("traits", u.id, u.patch); done.push({ kind: "update", id: u.id, patch: u.patch, before: u.before }); }
      for (const c of plan.creates) { const rec = await repo.create("traits", { seedling_id: id, ...c }); done.push({ kind: "create", id: rec.id }); }
    } catch (ex) {
      try { await runTraitOps(done, "undo"); } catch (_) { /* best effort: the list is reloaded from the records below */ }
      await reloadTraits(id); busy = false; e.err.textContent = msgOf(ex) + " Nothing was changed."; return;
    }
    await reloadTraits(id); busy = false; closeTraits();
    const parts = [plan.creates.length ? `${plan.creates.length} added` : "", plan.updates.length ? `${plan.updates.length} changed` : "", plan.deletes.length ? `${plan.deletes.length} removed` : ""].filter(Boolean).join(", ");
    record({ type: "traits", seedling: id, ops: done }, `traits of seedling ${e.row.rec.label}`, `Traits of seedling ${e.row.rec.label}: ${parts}.`);
  }

  // ---------------------------------------------------------------- delete rows (to the Trash, with their photos and traits; Undo brings them back)
  /** The rows a delete would act on: every row of the selected block, or the row of the active cell. */
  function targetRows() {
    const rt = rect(); if (rt) return rangeRows(rt);
    const i = selIndex(); return i >= 0 && items[i] && items[i].type === "row" ? [items[i].row] : [];
  }
  async function deleteRows() {
    if (editing || busy) return;
    const rows = targetRows(); if (!rows.length) return;
    if (rows.length > 1 && !confirm(`Move ${rows.length} seedlings, with their photos and traits, to the Trash? You can bring them back with Undo or from the Trash.`)) return;
    const ids = new Set(rows.map((r) => r.id)), idxs = rows.map((r) => rowIndex.get(r.id)).filter((i) => i !== undefined);
    const lo = Math.min(...idxs), hi = Math.max(...idxs);
    let next = null;                                              // the cursor goes to the row after the deleted ones, or else the one before
    for (let i = hi + 1; i < items.length && !next; i++) if (items[i].type === "row" && !ids.has(items[i].row.id)) next = items[i].row.id;
    for (let i = lo - 1; i >= 0 && !next; i--) if (items[i].type === "row" && !ids.has(items[i].row.id)) next = items[i].row.id;
    busy = true; const moved = [];
    try { for (const r of rows) { await repo.softDelete("seedlings", r.id); moved.push(r); } }
    catch (ex) {
      try { for (const r of moved) await repo.restore("seedlings", r.id); } catch (_) { /* best effort */ }
      busy = false; return toast(msgOf(ex) + " Nothing was moved to the Trash.", true);
    }
    all = all.filter((r) => !ids.has(r.id)); app.dirty(); rebuild(); ext = null; anchorSet = false; sel = { id: next, col: sel.col };
    busy = false;
    const n = rows.length, label = `moved ${n} seedling${n === 1 ? "" : "s"} to the Trash`;
    record({ type: "delete", rows }, label, `Moved ${n} seedling${n === 1 ? "" : "s"} to the Trash.`);
    refresh();
    if (next && rowIndex.has(next)) ensureVisible(rowIndex.get(next));
    scroll.focus({ preventScroll: true });
  }
  /** Undo of a delete: the seedlings come back with the photos and traits that went with them. */
  async function restoreRows(rows) {
    for (const r of rows) {
      await repo.restore("seedlings", r.id);
      r.rec = await repo.get("seedlings", r.id); r.photos = await repo.photosOf(r.id); r.traits = await repo.traitsOf(r.id);
      r.cross = crossesLive.find((c) => c.id === r.cross.id) || r.cross;            // the cross may have been edited meanwhile
      if (!all.includes(r)) all.push(r);
    }
    app.dirty(); rebuild();
  }
  async function trashRows(rows) {
    const ids = new Set(rows.map((r) => r.id));
    for (const r of rows) await repo.softDelete("seedlings", r.id);
    all = all.filter((r) => !ids.has(r.id)); app.dirty(); rebuild();
    if (sel.id !== null && !rowIndex.has(sel.id)) { const f = items.find((x) => x.type === "row"); sel = { id: f ? f.row.id : null, col: sel.col }; }
    ext = null;
  }

  /** Put the long-text panel beside its cell, inside the window. */
  function placePanel(panel, cell) {
    const r = cell.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight, w = Math.min(560, vw - 16);
    panel.style.width = w + "px"; panel.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + "px"; panel.style.top = Math.max(8, r.top) + "px";
    const overflow = panel.getBoundingClientRect().bottom - (vh - 8);
    if (overflow > 0) panel.style.top = Math.max(8, r.top - overflow) + "px";
  }

  async function finish(save, dr = 0, dc = 0, refocus = true) {
    if (!editing || editing.done) return;
    const e = editing; e.done = true;
    const text = e.input ? e.input.value : e.ed.value, linkRef = e.hidden ? e.hidden.value : ""; editing = null;
    let err = null;
    if (!save && text.trim() !== String(e.original ?? "").trim()) toast("Edit cancelled: the original is kept.");
    if (save && e.col.cross) {
      const name = text.trim(), c = e.row.cross, col = e.col;
      const patch = { [col.nameField]: name || null, [col.refField]: name && linkRef ? linkRef : null };
      if ((c[col.nameField] ?? null) !== patch[col.nameField] || (c[col.refField] ?? null) !== patch[col.refField]) {
        busy = true;
        try {
          const before = { [col.nameField]: c[col.nameField] ?? null, [col.refField]: c[col.refField] ?? null };
          const res = await repo.update("crosses", c.id, patch);
          setCross(res.record); app.dirty();
          record({ type: "edit", edits: [{ table: "crosses", id: c.id, patch, before }] }, `${col.title} of ${crossLabel(c)}`);
        } catch (ex) { err = msgOf(ex); } finally { busy = false; }
      }
    } else if (save) {
      const r = coerce(e.col.id, text);
      if (!r.ok) err = r.error;
      else if ((e.row.rec[e.col.field] ?? null) !== r.value) {
        busy = true;
        try {
          const before = e.row.rec[e.col.field] ?? null;
          const res = await repo.update("seedlings", e.row.id, { [e.col.field]: r.value });
          e.row.rec = res.record; app.dirty();
          record({ type: "edit", edits: [{ table: "seedlings", id: e.row.id, patch: { [e.col.field]: r.value }, before: { [e.col.field]: before } }] }, `${e.col.title} of seedling ${e.row.rec.label}`);
        } catch (ex) { err = msgOf(ex); } finally { busy = false; }
      }
    }
    refresh();
    if (err) toast(err, true);
    if (refocus) scroll.focus({ preventScroll: true });
    if (dr || dc) move(dr, dc);
  }

  /** A cross changed: every seedling row and group heading of that cross shows the new parents. */
  function setCross(rec) {
    for (const r of all) if (r.cross.id === rec.id) r.cross = rec;
    for (const it of items) if (it.type === "group" && it.cross.id === rec.id) it.cross = rec;
    const k = crossesLive.findIndex((c) => c.id === rec.id); if (k >= 0) crossesLive[k] = rec;
  }

  async function clearCell() {
    const i = selIndex(), col = visCols[sel.col]; if (i < 0 || !isEditable(col) || busy) return;
    const row = items[i].row, r = coerce(col.id, col.kind === "status" ? "" : "");
    if (col.cross) {
      const c = row.cross; if (!c[col.nameField] && !c[col.refField]) return;
      busy = true;
      try { const before = { [col.nameField]: c[col.nameField] ?? null, [col.refField]: c[col.refField] ?? null }, patch = { [col.nameField]: null, [col.refField]: null }; const res = await repo.update("crosses", c.id, patch); setCross(res.record); app.dirty(); record({ type: "edit", edits: [{ table: "crosses", id: c.id, patch, before }] }, `${col.title} of ${crossLabel(c)} cleared`); }
      catch (ex) { toast(msgOf(ex), true); } finally { busy = false; }
      return refresh();
    }
    if (col.kind === "status") return toast("A seedling always has a status: choose one.", true);
    if (!r.ok) return toast(r.error, true);
    if ((row.rec[col.field] ?? null) === null) return;
    busy = true;
    try { const before = row.rec[col.field]; const res = await repo.update("seedlings", row.id, { [col.field]: null }); row.rec = res.record; app.dirty(); record({ type: "edit", edits: [{ table: "seedlings", id: row.id, patch: { [col.field]: null }, before: { [col.field]: before } }] }, `${col.title} of seedling ${row.rec.label} cleared`); }
    catch (ex) { toast(msgOf(ex), true); } finally { busy = false; }
    refresh();
  }

  /** Delete with a block selected: empty every cell that can be emptied (the number and status cannot), as one undoable step. */
  async function clearRange(rt) {
    if (busy) return;
    const plan = planClear(rangeRows(rt), rangeCols(rt).map((c) => c.id));
    const left = plan.skipped.length ? ` ${plan.skipped.join(" and ")} cannot be emptied, so ${plan.skipped.length > 1 ? "they were" : "it was"} left as ${plan.skipped.length > 1 ? "they were" : "it was"}.` : "";
    if (plan.errors.length) return toast(`Nothing cleared. ${plan.errors.slice(0, 3).join(" ")}`, true);
    if (!plan.edits.length) return toast("Nothing to clear: those cells are already empty." + left);
    busy = true;
    try { await applyEdits(plan.edits, "patch"); undo.push({ type: "group", edits: plan.edits, label: `clear ${plan.edits.length} record${plan.edits.length === 1 ? "" : "s"}` }); redo.clear(); }
    catch (ex) { toast(msgOf(ex), true); busy = false; return refresh(); } finally { busy = false; }
    refresh();
    toast(`Cleared cells in ${plan.edits.length} record${plan.edits.length === 1 ? "" : "s"}.${left}`, false, { label: "Undo", onclick: () => doUndo() });
  }

  async function applyEdits(list, key) {                    // key: "patch" (forward) or "before" (undo)
    const rows = byId();
    for (const ed of key === "before" ? [...list].reverse() : list) {
      if (ed.table === "crosses") { const res = await repo.update("crosses", ed.id, ed[key]); setCross(res.record); continue; }
      const row = rows.get(ed.id); if (!row) continue;
      const res = await repo.update("seedlings", ed.id, ed[key]); row.rec = res.record;
    }
    app.dirty();
  }

  async function doUndo() {
    if (editing || busy) return;
    const entry = undo.pop(); if (!entry) return toast("Nothing to undo.");
    busy = true;
    try {
      if (entry.type === "add") { entry.row = all.find((r) => r.id === entry.id) || entry.row; await repo.softDelete("seedlings", entry.id); all = all.filter((r) => r.id !== entry.id); app.dirty(); rebuild(); if (sel.id === entry.id) { const f = items.find((x) => x.type === "row"); sel = { id: f ? f.row.id : null, col: sel.col }; } }
      else if (entry.type === "traits") { try { await runTraitOps(entry.ops, "undo"); } finally { await reloadTraits(entry.seedling); } }
      else if (entry.type === "delete") { await restoreRows(entry.rows); ext = null; if (sel.id === null) sel = { id: entry.rows[0].id, col: sel.col }; }
      else await applyEdits(entry.edits, "before");
      redo.push(entry);
      toast(`Undone: ${entry.label}.`, false, { label: "Redo", onclick: () => doRedo() });
    } catch (ex) { undo.push(entry); toast(msgOf(ex), true); } finally { busy = false; }
    refresh();
  }

  async function doRedo() {
    if (editing || busy) return;
    const entry = redo.pop(); if (!entry) return toast("Nothing to redo.");
    busy = true;
    try {
      if (entry.type === "add") { await repo.restore("seedlings", entry.id); entry.row.rec = await repo.get("seedlings", entry.id); all.push(entry.row); app.dirty(); rebuild(); }
      else if (entry.type === "traits") { try { await runTraitOps(entry.ops, "redo"); } finally { await reloadTraits(entry.seedling); } }
      else if (entry.type === "delete") await trashRows(entry.rows);
      else await applyEdits(entry.edits, "patch");
      undo.push(entry);
      toast(`Redone: ${entry.label}.`, false, { label: "Undo", onclick: () => doUndo() });
    } catch (ex) { redo.push(entry); toast(msgOf(ex), true); } finally { busy = false; }
    refresh();
  }

  // ---------------------------------------------------------------- paste, copy, export, add
  scroll.addEventListener("paste", async (e) => {
    if (editing || busy) return;
    e.preventDefault();
    const rt = rect(), i = rt ? rt.r0 : selIndex(), col0 = rt ? rt.c0 : sel.col; if (i < 0) return;
    const text = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
    let matrix = parseTsv(text);
    if (rt) matrix = fillMatrix(matrix, rangeRows(rt).length, rt.c1 - rt.c0 + 1);          // one copied value fills the whole block
    const plan = planPaste(matrix, items.slice(i).filter((x) => x.type === "row").map((x) => x.row), visCols.slice(col0).map((c) => c.id));
    if (plan.errors.length) return toast(`Nothing pasted. ${plan.errors.slice(0, 3).join(" ")}${plan.errors.length > 3 ? ` (and ${plan.errors.length - 3} more)` : ""}`, true);
    if (!plan.edits.length) return toast("Nothing to change: the pasted text matches what is already there.");
    busy = true;
    try { await applyEdits(plan.edits, "patch"); undo.push({ type: "group", edits: plan.edits, label: `paste into ${plan.edits.length} record${plan.edits.length === 1 ? "" : "s"}` }); redo.clear(); }
    catch (ex) { toast(msgOf(ex), true); } finally { busy = false; }
    refresh();
    const extra = [plan.skippedRows ? `${plan.skippedRows} pasted row${plan.skippedRows === 1 ? "" : "s"} did not fit below` : "", plan.skippedCols ? `${plan.skippedCols} pasted column${plan.skippedCols === 1 ? "" : "s"} did not fit to the right` : ""].filter(Boolean).join("; ");
    toast(`Pasted into ${plan.edits.length} record${plan.edits.length === 1 ? "" : "s"}.${extra ? " " + extra + "." : ""}`, false, { label: "Undo", onclick: () => doUndo() });
  });
  scroll.addEventListener("copy", (e) => {
    if (editing) return;
    const i = selIndex(); if (i < 0) return;
    const rt = rect();
    e.clipboardData.setData("text/plain", toTsv(rt ? rangeMatrix(rangeRows(rt), rangeCols(rt).map((c) => c.id)) : [[cellText(items[i].row, visCols[sel.col].id)]])); e.preventDefault();
    if (rt) toast(`Copied ${cellsIn(rt)} cells.`);
  });

  function exportCsv() {
    const csv = "﻿" + toCsv(items.filter((x) => x.type === "row").map((x) => x.row), visCols.filter((c) => c.kind !== "photo").map((c) => c.id));
    const d = new Date(), name = `hybridizer-seedlings-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.csv`;
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    toast(`${rowIndex.size} seedlings exported.`);
  }

  async function addRow() {
    if (editing || busy) return;
    busy = true;
    try {
      const crossId = addCross.value, cross = crossesLive.find((c) => c.id === crossId);
      const rec = await repo.create("seedlings", { cross_id: crossId, label: await repo.suggestLabel(crossId) });
      const row = { id: rec.id, rec, cross, photos: [], traits: [] };
      all.push(row); app.dirty(); undo.push({ type: "add", id: rec.id, row, label: `added seedling ${rec.label}` }); redo.clear(); rebuild();
      if (rowIndex.has(rec.id)) { select(rec.id, 0); toast(`Added seedling ${rec.label} to ${crossLabel(cross)}.`, false, { label: "Undo", onclick: () => doUndo() }); }
      else { toast(`Added seedling ${rec.label} to ${crossLabel(cross)}. The current search or filter hides it.`); refresh(); }
    } catch (ex) { toast(msgOf(ex), true); } finally { busy = false; }
  }

  const fileIn = h("input", { type: "file", accept: "image/*", capture: "environment", class: "sr", "aria-hidden": "true", tabindex: "-1" });
  let photoFor = null;
  const pickPhoto = (id) => { photoFor = id; fileIn.value = ""; fileIn.click(); };
  fileIn.addEventListener("change", async () => {
    const row = byId().get(photoFor), f = fileIn.files[0]; if (!row || !f) return;
    try { const x = await preparePhoto(f); const rec = await repo.addPhoto({ seedling_id: row.id, full: x.full, thumb: x.thumb, width: x.width, height: x.height }); row.photos.push(rec); app.dirty(); refresh(); toast("Photo added."); }
    catch (ex) { toast(msgOf(ex), true); }
  });
  root.append(fileIn);

  // ---------------------------------------------------------------- events
  scroll.addEventListener("scroll", () => { if (!scroll._raf) scroll._raf = requestAnimationFrame(() => { scroll._raf = 0; renderWindow(); }); });
  const cellAt = (el) => (el && el.closest ? el.closest(".cell[data-r]") : null);
  scroll.addEventListener("pointerdown", (e) => {
    lastPointer = e.pointerType || "mouse";
    const cell = cellAt(e.target);
    if (e.pointerType !== "mouse" || e.button !== 0 || e.shiftKey || editing || !cell || e.target.closest("a, button")) return;
    drag = { id: cell.dataset.r, col: Number(cell.dataset.c), moved: false };
  });
  // dragging with the mouse selects a block; the pointer is captured on the first move so the drag continues over the headings and past the edges
  scroll.addEventListener("pointermove", (e) => {
    if (!drag || editing) return;
    const r = scroll.getBoundingClientRect();
    if (e.clientY > r.bottom - 28) scroll.scrollTop += 24; else if (e.clientY < r.top + HEAD_H + 28) scroll.scrollTop -= 24;
    const cell = cellAt(document.elementFromPoint(e.clientX, e.clientY)); if (!cell) return;
    const id = cell.dataset.r, col = Number(cell.dataset.c);
    if (!drag.moved) { if (id === drag.id && col === drag.col) return; drag.moved = true; sel = { id: drag.id, col: drag.col }; try { scroll.setPointerCapture(e.pointerId); } catch (_) { /* the drag still works */ } scroll.focus({ preventScroll: true }); }
    if (!ext || ext.id !== id || ext.col !== col) { ext = { id, col }; refresh(); }
  });
  const endDrag = () => { if (drag && drag.moved) { justDragged = true; setTimeout(() => { justDragged = false; }, 0); } drag = null; };
  scroll.addEventListener("pointerup", endDrag); scroll.addEventListener("pointercancel", endDrag);
  scroll.addEventListener("click", (e) => {
    if (editing || justDragged) return;
    const cell = cellAt(e.target);
    if (!cell || e.target.closest("a, button")) return;
    const id = cell.dataset.r, ci = Number(cell.dataset.c), same = sel.id === id && sel.col === ci;
    if (e.shiftKey && sel.id !== null) { ext = same ? null : { id, col: ci }; }               // Shift+click: from the active cell to this one
    else if (extendMode) {                                                                      // phone: tap the first cell, then the last one
      if (!anchorSet) { sel = { id, col: ci }; ext = null; anchorSet = true; }
      else { ext = same ? null : { id, col: ci }; anchorSet = false; }
    } else { sel = { id, col: ci }; ext = null; }
    refresh(); scroll.focus({ preventScroll: true });
    if (same && lastPointer === "touch" && !extendMode && !e.shiftKey) startEdit();
  });
  scroll.addEventListener("dblclick", (e) => { const cell = e.target.closest && e.target.closest(".cell[data-r]"); if (cell && !e.target.closest("a, button") && !editing) { sel = { id: cell.dataset.r, col: Number(cell.dataset.c) }; refresh(); startEdit(); } });
  scroll.addEventListener("keydown", (e) => {
    if (editing || busy) return;
    const mod = e.ctrlKey || e.metaKey, page = Math.max(1, Math.floor((scroll.clientHeight - HEAD_H) / ROW_H) - 1);
    if (mod && (e.key === "z" || e.key === "Z") && !e.shiftKey) { e.preventDefault(); doUndo(); return; }
    if (mod && (e.key === "y" || e.key === "Y" || ((e.key === "z" || e.key === "Z") && e.shiftKey))) { e.preventDefault(); doRedo(); return; }
    if (mod && (e.key === "a" || e.key === "A")) {                           // select every cell
      e.preventDefault(); const f = items.find((x) => x.type === "row"), l = [...items].reverse().find((x) => x.type === "row");
      if (f && l) { sel = { id: f.row.id, col: 0 }; ext = { id: l.row.id, col: visCols.length - 1 }; refresh(); }
      return;
    }
    if (mod && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); deleteRows(); return; }
    if (mod && e.key !== "Home" && e.key !== "End") return;                 // copy, paste and the browser's own shortcuts
    const sh = e.shiftKey;
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); sh ? extend(1, 0) : move(1, 0); break;
      case "ArrowUp": e.preventDefault(); sh ? extend(-1, 0) : move(-1, 0); break;
      case "ArrowRight": e.preventDefault(); sh ? extend(0, 1) : move(0, 1); break;
      case "ArrowLeft": e.preventDefault(); sh ? extend(0, -1) : move(0, -1); break;
      case "PageDown": e.preventDefault(); for (let k = 0; k < page; k++) sh ? extend(1, 0) : move(1, 0); break;
      case "PageUp": e.preventDefault(); for (let k = 0; k < page; k++) sh ? extend(-1, 0) : move(-1, 0); break;
      case "Home": e.preventDefault(); if (sh && !mod) { ext = { id: (ext || sel).id, col: 0 }; refresh(); } else if (mod) { const f = items.find((x) => x.type === "row"); if (f) select(f.row.id, 0); } else select(sel.id, 0); break;
      case "End": e.preventDefault(); if (sh && !mod) { ext = { id: (ext || sel).id, col: visCols.length - 1 }; refresh(); } else if (mod) { const l = [...items].reverse().find((x) => x.type === "row"); if (l) select(l.row.id, visCols.length - 1); } else select(sel.id, visCols.length - 1); break;
      case "Escape": if (ext) { e.preventDefault(); ext = null; anchorSet = false; refresh(); } break;
      case "Enter": case "F2": e.preventDefault(); startEdit(); break;
      case "Delete": case "Backspace": e.preventDefault(); { const rt = rect(); if (rt) clearRange(rt); else clearCell(); } break;
      case "Tab": { const i = selIndex(), last = [...items].reverse().find((x) => x.type === "row"); const atEnd = !e.shiftKey && last && items[i] === last && sel.col === visCols.length - 1; const atStart = e.shiftKey && i === items.findIndex((x) => x.type === "row") && sel.col === 0; if (!atEnd && !atStart) { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); } break; }
      default:
        if (e.key.length === 1 && !e.altKey) { const col = visCols[sel.col]; if (isEditable(col)) { e.preventDefault(); startEdit(e.key); } }
    }
  });

  if (window.ResizeObserver) new ResizeObserver(() => renderWindow(true)).observe(scroll); else queueMicrotask(() => renderWindow(true));
  return root;
}
