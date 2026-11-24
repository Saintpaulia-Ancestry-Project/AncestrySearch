import test from "node:test";
import assert from "node:assert/strict";
import { buildRows, filterRows, sortRows, flatten, cellText, coerce, parseDateCell, parseStatusCell, parseTsv, planPaste, toCsv, UndoStack, COLUMNS, toTsv, rangeMatrix, fillMatrix, planClear, planTraitChanges, opensEditor, colById } from "../js/app/sheet-model.js";

const cross = (id, code, extra = {}) => ({ id, code, seed_parent_name: "Alpha", pollen_parent_name: "Beta", hybridizer: "Me", ...extra });
const seed = (id, cross_id, label, extra = {}) => ({ id, cross_id, label, status: "growing", description: null, notes: null, promoted_name: null, date_added: "2026-11-01", ...extra });
const C1 = cross("c1", "GG-26-001"), C2 = cross("c2", "GG-26-002");
const S = [seed("s10", "c1", "10"), seed("s2", "c1", "2", { status: "flowering", notes: "deep purple" }), seed("s1", "c2", "1", { promoted_name: "Purple Rain", description: "ruffled" }), seed("sx", "gone", "1")];
const rows = () => buildRows([C1, C2], S, [{ seedling_id: "s2" }, { seedling_id: "s2" }], [{ seedling_id: "s2", trait: "bloom size", value: "large" }, { seedling_id: "s1", trait: "variegated", value: null }]);
const ids = (list) => list.map((r) => r.id);

test("rows: a seedling whose cross is gone is left out; photos and traits are attached", () => {
  const r = rows();
  assert.equal(r.length, 3);
  assert.equal(cellText(r.find((x) => x.id === "s2"), "photo"), "2");
  assert.equal(cellText(r.find((x) => x.id === "s2"), "traits"), "bloom size: large");
  assert.equal(cellText(r.find((x) => x.id === "s1"), "traits"), "variegated");
});

test("sort: default is cross then natural number (2 before 10); a column sort keeps that order inside ties; empty cells go last", () => {
  assert.deepEqual(ids(sortRows(rows())), ["s2", "s10", "s1"]);
  assert.deepEqual(ids(sortRows(rows(), { sort: "status" })), ["s10", "s1", "s2"]);
  assert.deepEqual(ids(sortRows(rows(), { sort: "promoted_name", dir: "asc" })), ["s1", "s2", "s10"]);
  assert.deepEqual(ids(sortRows(rows(), { sort: "promoted_name", dir: "desc" })), ["s1", "s2", "s10"], "empty stays last when descending too");
  assert.equal(ids(sortRows(rows(), { sort: "photo", dir: "desc" }))[0], "s2");
});

test("filter: words in any order across cross, parents and every cell; status and cross filters", () => {
  assert.deepEqual(ids(filterRows(rows(), { q: "purple" })).sort(), ["s1", "s2"]);
  assert.deepEqual(ids(filterRows(rows(), { q: "rain purple" })), ["s1"]);
  assert.equal(filterRows(rows(), { q: "alpha" }).length, 3);
  assert.deepEqual(ids(filterRows(rows(), { status: "flowering" })), ["s2"]);
  assert.deepEqual(ids(filterRows(rows(), { cross: "c2" })), ["s1"]);
  assert.equal(filterRows(rows(), { q: "zzz" }).length, 0);
});

test("flatten: group headings with counts", () => {
  const items = flatten(sortRows(rows()), { group: true });
  assert.deepEqual(items.map((i) => i.type), ["group", "row", "row", "group", "row"]);
  assert.equal(items[0].count, 2); assert.equal(items[3].count, 1);
  assert.equal(flatten(sortRows(rows()), { group: false }).length, 3);
});

test("coerce: status names, dates, required label, one-line and long text", () => {
  assert.deepEqual(coerce("status", " FLOWERING "), { ok: true, value: "flowering" });
  assert.equal(coerce("status", "blooming").ok, false);
  assert.deepEqual(coerce("date_added", "2026-02-03"), { ok: true, value: "2026-02-03" });
  assert.deepEqual(coerce("date_added", "3 Feb 2026"), { ok: true, value: "2026-02-03" });
  assert.deepEqual(coerce("date_added", "3 February 2026"), { ok: true, value: "2026-02-03" });
  assert.deepEqual(coerce("date_added", ""), { ok: true, value: null });
  assert.equal(coerce("date_added", "3/2/2026").ok, false, "ambiguous spellings are refused");
  assert.equal(coerce("date_added", "2026-02-30").ok, false);
  assert.equal(coerce("label", "  ").ok, false);
  assert.deepEqual(coerce("label", " 12b "), { ok: true, value: "12b" });
  assert.deepEqual(coerce("promoted_name", "a\tb\nc"), { ok: true, value: "a b c" });
  assert.deepEqual(coerce("notes", "line1\r\nline2 "), { ok: true, value: "line1\nline2" });
  assert.deepEqual(coerce("notes", "   "), { ok: true, value: null });
  assert.equal(coerce("cross", "x").ok, false);
  assert.equal(parseDateCell("31 Apr 2026"), null);
  assert.equal(parseStatusCell("Released"), "released");
});

test("parseTsv: tabs, lines, quoted cells with tabs/newlines/quotes, trailing newline, empty cells", () => {
  assert.deepEqual(parseTsv("a\tb\nc\td\n"), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseTsv('"x\ty"\t"line1\nline2"\t"say ""hi"""'), [["x\ty", "line1\nline2", 'say "hi"']]);
  assert.deepEqual(parseTsv("a\t\tc\r\n\td"), [["a", "", "c"], ["", "d"]]);
  assert.deepEqual(parseTsv("single"), [["single"]]);
  assert.deepEqual(parseTsv(""), []);
  assert.deepEqual(parseTsv('5" pot'), [['5" pot']], "a quote inside a cell is just text");
});

test("planPaste: fills down and right, skips read-only columns, reports bad cells, counts what did not fit", () => {
  const r = sortRows(rows());                                   // s2, s10, s1
  const cols = ["label", "cross", "status", "notes"];
  let p = planPaste([["2a", "ignored", "Culled", "new note"], ["10", "x", "Growing", "n2"]], r, cols);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.edits.map((e) => [e.id, e.patch]), [["s2", { label: "2a", status: "culled", notes: "new note" }], ["s10", { notes: "n2" }]]);
  assert.deepEqual(p.edits[0].before, { label: "2", status: "flowering", notes: "deep purple" });
  p = planPaste([["1", "x", "nonsense", "n"]], r, cols);
  assert.equal(p.errors.length, 1); assert.match(p.errors[0], /Row 1, Status/);
  p = planPaste([["a"], ["b"], ["c"], ["d"]], r, ["label"]);
  assert.equal(p.skippedRows, 1);
  p = planPaste([["a", "b", "c"]], r, ["label", "cross"]);
  assert.equal(p.skippedCols, 1);
  assert.equal(planPaste([[""]], r, ["notes"]).edits.length, 0, "a single empty cell pasted over nothing changes nothing");
});

test("csv: header, quoting, formula text is defused, cross always included", () => {
  const r = rows().map((x) => (x.id === "s1" ? { ...x, rec: { ...x.rec, notes: '=SUM(A1) "x", y' } } : x));
  const lines = toCsv(sortRows(r), ["label", "notes"]).trim().split("\r\n");
  assert.equal(lines[0], "Cross,No.,Notes");
  assert.ok(lines.includes("GG-26-002,1,\"'=SUM(A1) \"\"x\"\", y\""), lines.join(" | "));
  assert.ok(lines.includes("GG-26-001,2,deep purple"));
  assert.equal(toCsv([], ["cross", "label"]), "Cross,No.\r\n");
  assert.equal(COLUMNS.filter((c) => c.field).every((c) => ["text", "status", "date"].includes(c.kind)), true);
});

test("parent columns: shown from the cross, searched, sorted, exported", () => {
  const r = rows();
  assert.equal(cellText(r[0], "seed_parent"), "Alpha");
  assert.equal(cellText(r[0], "pollen_parent"), "Beta");
  const noParent = r.map((x) => (x.id === "s1" ? { ...x, cross: { ...x.cross, seed_parent_name: null } } : x));
  assert.equal(cellText(noParent.find((x) => x.id === "s1"), "seed_parent"), "");
  assert.deepEqual(ids(sortRows(noParent, { sort: "seed_parent" })).at(-1), "s1", "empty parent last");
  assert.ok(toCsv(r, ["label", "seed_parent"]).includes("Cross,No.,Seed parent"));
  assert.deepEqual(coerce("seed_parent", "  Baby   Pink "), { ok: true, value: "Baby   Pink" });
  assert.deepEqual(coerce("pollen_parent", ""), { ok: true, value: null });
  assert.equal(coerce("seed_parent", "x".repeat(201)).ok, false);
});

test("planPaste into a parent column: one edit per cross, typed text is unlinked, unchanged names are left alone", () => {
  const withRef = rows().map((x) => ({ ...x, cross: { ...x.cross, seed_parent_ref: "alpha-id" } }));
  const r = sortRows(withRef);                                  // s2, s10 (cross c1), s1 (cross c2)
  let p = planPaste([["Gamma"], ["Delta"], ["Epsilon"]], r, ["seed_parent"]);
  assert.equal(p.edits.length, 2, "two crosses, not three rows");
  const c1 = p.edits.find((e) => e.id === "c1");
  assert.equal(c1.table, "crosses");
  assert.deepEqual(c1.patch, { seed_parent_name: "Delta", seed_parent_ref: null }, "the last pasted value for the cross wins and the link is dropped");
  assert.deepEqual(c1.before, { seed_parent_name: "Alpha", seed_parent_ref: "alpha-id" }, "undo restores the first original, link included");
  p = planPaste([["Alpha"], ["Alpha"], ["Alpha"]], r, ["seed_parent"]);
  assert.equal(p.edits.length, 0, "the same name keeps its link");
  p = planPaste([["X", "Rain", "growing"]], r, ["seed_parent", "pollen_parent", "status"]);
  assert.deepEqual(p.edits.map((e) => e.table).sort(), ["crosses", "seedlings"]);
  assert.ok(p.edits.find((e) => e.table === "crosses").patch.pollen_parent_name === "Rain");
});

test("range copy: toTsv quotes tabs, line breaks and quotes and parseTsv reads it back exactly", () => {
  const m = [["a", "b\tc", 'say "hi"'], ["line1\nline2", "", "z"]];
  const text = toTsv(m);
  assert.equal(text.split("\n").length, 3, "the quoted line break stays inside its cell");
  assert.deepEqual(parseTsv(text), m);
  const r = sortRows(rows());
  assert.deepEqual(rangeMatrix(r.slice(0, 2), ["label", "status", "photo"]), [["2", "Flowering", "2"], ["10", "Growing", ""]], "read-only columns are copied too");
});

test("fill: one copied value fills the whole range; a block is pasted as it is", () => {
  assert.deepEqual(fillMatrix([["x"]], 2, 3), [["x", "x", "x"], ["x", "x", "x"]]);
  assert.deepEqual(fillMatrix([["x"]], 1, 1), [["x"]]);
  assert.deepEqual(fillMatrix([["a", "b"]], 3, 3), [["a", "b"]]);
  const r = sortRows(rows());
  const p = planPaste(fillMatrix([["Keeping"]], 3, 1), r, ["status"]);
  assert.ok(p.edits.every((e) => e.patch.status === "keeping"));
  assert.equal(p.edits.length, 3, "all three rows changed (none was keeping yet)");
});

test("clear a range: empties what can be emptied, leaves the number and status alone and says so; parents clear the cross", () => {
  const r = sortRows(rows());                                   // s2 (c1, notes), s10 (c1), s1 (c2, description, name)
  let p = planClear(r, ["label", "status", "description", "notes", "promoted_name"]);
  assert.deepEqual(p.skipped, ["No.", "Status"], "the number and the status cannot be emptied: they are reported, not cleared");
  assert.ok(p.edits.length >= 2);
  assert.ok(p.edits.every((e) => Object.values(e.patch).every((v) => v === null)), "everything written is empty");
  assert.ok(p.edits.every((e) => !("label" in e.patch) && !("status" in e.patch)));
  assert.deepEqual(p.edits.find((e) => e.id === "s2").patch, { notes: null });
  assert.deepEqual(p.edits.find((e) => e.id === "s2").before, { notes: "deep purple" });
  p = planClear(r, ["seed_parent"]);
  assert.deepEqual(p.edits.map((e) => e.table + ":" + e.id).sort(), ["crosses:c1", "crosses:c2"], "one edit per cross");
  assert.deepEqual(planClear(r, ["cross", "photo"]).edits, [], "read-only columns change nothing");
  assert.deepEqual(planClear(r, ["status"]).skipped, ["Status"], "a lone status column is reported as skipped");
  assert.deepEqual(planClear(r, ["description"]).edits.map((e) => e.id), ["s1"], "cells that are already empty make no edit");
});

test("traits panel: what saving changes (add, rename, new value, remove), refusals, untouched rows", () => {
  const ex = [{ id: "t1", trait: "bloom size", value: "large" }, { id: "t2", trait: "variegated", value: null }, { id: "t3", trait: "scent", value: "none" }];
  const row = (id, name, value, removed = false) => ({ id, name, value, removed });
  let p = planTraitChanges(ex, [row("t1", "bloom size", "large"), row("t2", "variegated", ""), row("t3", "scent", "none"), row(null, "", "")]);
  assert.deepEqual([p.creates, p.updates, p.deletes, p.errors], [[], [], [], []], "nothing changed, nothing planned");
  p = planTraitChanges(ex, [row("t1", "  bloom size ", "  extra large "), row("t2", "variegated", "Girl"), row("t3", "scent", "none", true), row(null, "  fringed ", "")]);
  assert.deepEqual(p.updates, [{ id: "t1", patch: { value: "extra large" }, before: { value: "large" } }, { id: "t2", patch: { value: "Girl" }, before: { value: null } }], "names are trimmed; only changed fields; the old value is kept for undo");
  assert.deepEqual(p.deletes, ["t3"]);
  assert.deepEqual(p.creates, [{ trait: "fringed", value: null }], "an empty value is stored as nothing");
  p = planTraitChanges(ex, [row("t1", "small", "x"), row("t2", "variegated", "")]);
  assert.deepEqual(p.updates.map((u) => u.patch), [{ trait: "small", value: "x" }], "rename and re-value in one edit");
  p = planTraitChanges(ex, [row("t1", "", "large"), row(null, "", "orphan value"), row(null, "n".repeat(101), ""), row(null, "ok", "v".repeat(501))]);
  assert.equal(p.errors.length, 4, "an emptied name, a value without a name, a long name and a long value are all refused");
  assert.ok(p.errors[0].startsWith("Trait 1:") && p.errors[0].includes("Remove"));
  assert.deepEqual(planTraitChanges(ex, [row("t1", "", "", true)]).deletes, ["t1"], "a removed row needs no valid name");
  assert.deepEqual(planTraitChanges(ex, [row("gone", "x", "y")]).creates, [], "a trait deleted meanwhile is ignored");
  assert.equal(opensEditor(colById("traits")), true); assert.equal(opensEditor(colById("photo")), false); assert.equal(opensEditor(colById("status")), true);
});

test("family column: Gen. shows the generation, sorts as a number, is read only and is not a normal column choice", () => {
  const r = rows().map((x, i) => ({ ...x, gen: [10, 2, 0][i] }));
  assert.deepEqual(r.map((x) => cellText(x, "generation")), ["10", "2", "0"]);
  assert.deepEqual(sortRows(r, { sort: "generation" }).map((x) => x.gen), [0, 2, 10], "numeric order, not 0, 10, 2");
  assert.deepEqual(sortRows(r, { sort: "generation", dir: "desc" }).map((x) => x.gen), [10, 2, 0]);
  assert.equal(cellText(rows()[0], "generation"), "", "outside Family mode a row has no generation");
  assert.equal(opensEditor(colById("generation")), false);
  assert.equal(coerce("generation", "3").ok, false);
  assert.ok(!COLUMNS.filter((c) => !c.familyOnly).some((c) => c.id === "generation") && COLUMNS.some((c) => c.id === "generation" && c.familyOnly));
});

test("undo stack: last in, first out, bounded", () => {
  const u = new UndoStack(2); u.push(1); u.push(2); u.push(3);
  assert.equal(u.size, 2); assert.equal(u.pop(), 3); assert.equal(u.pop(), 2); assert.equal(u.pop(), null);
});
