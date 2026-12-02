// The lineage of a seedling or a cross: your own records joined to the official ancestry (a stand-in official database here, so the tests are exact).
import test from "node:test";
import assert from "node:assert/strict";
import { buildLineage, outline, seedlingLabel, crossLabelOf, familyOf } from "../js/app/lineage.js";

const L = (n) => "11111111-1111-4111-8111-" + String(n).padStart(12, "0");        // a seedling id: looks like a UUID (that is how the app tells yours from official ones)
const cross = (id, code, seed, pollen, extra = {}) => ({ id, code, seed_parent_name: seed?.name ?? null, seed_parent_ref: seed?.ref ?? null, pollen_parent_name: pollen?.name ?? null, pollen_parent_ref: pollen?.ref ?? null, ...extra });
const seed = (id, cross_id, label, extra = {}) => ({ id, cross_id, label, status: "growing", promoted_name: null, ...extra });

// official: baby-pink (seed parent: rob-s, pollen parent: ice-queen); rob-s has a parent 'old-one' (a stub)
const OFF = {
  edges: { "baby-pink": [{ child_id: "baby-pink", parent_id: "rob-s", role: "seed", certainty: "known", depth: 1 }, { child_id: "baby-pink", parent_id: "ice-queen", role: "pollen", certainty: "assumed", depth: 1 },
    { child_id: "rob-s", parent_id: "old-one", role: "seed", certainty: "known", depth: 2 }] },
  names: { "baby-pink": { name: "Baby Pink", kind: "cultivar" }, "rob-s": { name: "Rob's Pink", kind: "cultivar" }, "ice-queen": { name: "Ice Queen", kind: "cultivar" }, "old-one": { name: "Old One", kind: "stub" } },
  calls: [],
  lineage(id, depth) { this.calls.push([id, depth]); const e = this.edges[id]; return e ? { id, edges: e.filter((x) => x.depth <= depth), names: this.names } : null; },
};

const C1 = cross("c1", "GG-26-001", { name: "Baby Pink", ref: "baby-pink" }, { name: "Rob typed" });          // official seed parent, typed pollen parent
const S1 = seed(L(1), "c1", "1", { status: "keeping", promoted_name: "Purple Rain" });
const S2 = seed(L(2), "c1", "2"), S3 = seed(L(3), "c1", "3", { status: "culled" });
const C2 = cross("c2", "GG-26-002", { name: "Purple Rain", ref: L(1) }, { name: "Ice Queen", ref: "ice-queen" });   // Purple Rain (your seedling) x an official cultivar
const S4 = seed(L(4), "c2", "1", { status: "flowering" }), S5 = seed(L(5), "c2", "2"), S6 = seed(L(6), "c2", "3");
const ALL = { crosses: [C1, C2], seedlings: [S1, S2, S3, S4, S5, S6] };
const ids = (g) => g.nodes.map((n) => n.id).sort();
const edge = (g, child, parent) => g.edges.find((e) => e.child === child && e.parent === parent);

test("labels: a promoted name wins, otherwise the cross code and the number", () => {
  assert.equal(seedlingLabel(S1, C1), "Purple Rain");
  assert.equal(seedlingLabel(S2, C1), "GG-26-001 #2");
  assert.equal(crossLabelOf(cross("x", null, { name: "A" }, null)), "A × unknown");
});

test("up: your seedling, its two parents, and the official ancestors of the official parent (seed and pollen roles kept)", () => {
  OFF.calls.length = 0;
  const g = buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, official: OFF, up: 3, down: 0 });
  assert.deepEqual(ids(g), ["o:baby-pink", "o:ice-queen", "o:old-one", "o:rob-s", "s:" + L(1), "t:rob typed"].sort());
  assert.equal(edge(g, "s:" + L(1), "o:baby-pink").role, "seed");
  assert.equal(edge(g, "s:" + L(1), "t:rob typed").role, "pollen");
  assert.equal(edge(g, "o:baby-pink", "o:rob-s").role, "seed");
  assert.equal(edge(g, "o:baby-pink", "o:ice-queen").role, "pollen");
  assert.equal(edge(g, "o:baby-pink", "o:ice-queen").certainty, "assumed", "an uncertain parent keeps its mark");
  assert.deepEqual(OFF.calls, [["baby-pink", 2]], "the official part gets the generations that are left (3 - 1)");
  assert.equal(g.nodes.find((n) => n.id === "o:old-one").type, "stub");
  assert.equal(g.nodes.find((n) => n.id === "t:rob typed").type, "typed");
  assert.equal(g.focusId, "s:" + L(1));
});

test("up through your own seedlings: a seedling whose parent is another of your seedlings continues into that seedling's cross", () => {
  const g = buildLineage({ focus: { type: "seedling", id: L(4) }, ...ALL, official: OFF, up: 4, down: 0 });
  assert.ok(g.nodes.some((n) => n.id === "s:" + L(1)) && edge(g, "s:" + L(4), "s:" + L(1)).role === "seed");
  assert.ok(edge(g, "s:" + L(1), "o:baby-pink"), "and on into the cross of Purple Rain");
  assert.ok(edge(g, "s:" + L(4), "o:ice-queen").role === "pollen");
  assert.ok(edge(g, "o:baby-pink", "o:rob-s"), "and on into the official ancestry");
  const shallow = buildLineage({ focus: { type: "seedling", id: L(4) }, ...ALL, official: OFF, up: 1, down: 0 });
  assert.deepEqual(ids(shallow), ["o:ice-queen", "s:" + L(1), "s:" + L(4)].sort(), "one generation: only the two parents");
});

test("down: seedlings that were used as a parent; the ones not worth a node are counted, not drawn", () => {
  const g = buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, official: OFF, up: 0, down: 2 });
  assert.ok(edge(g, "s:" + L(4), "s:" + L(1)).role === "seed", "the flowering seedling of the later cross is drawn");
  const more = g.nodes.find((n) => n.type === "more");
  assert.equal(more.label, "2 other seedlings of GG-26-002");
  assert.ok(edge(g, more.id, "s:" + L(1)));
  assert.ok(!g.nodes.some((n) => n.id === "s:" + L(5)), "a plain growing seedling is not drawn");
  assert.equal(buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, up: 0, down: 0 }).nodes.length, 1, "down 0 and up 0: only the focus");
});

test("a cross as the focus: its parents above, its worthwhile seedlings below, the rest counted", () => {
  const g = buildLineage({ focus: { type: "cross", id: "c1" }, ...ALL, official: OFF, up: 2, down: 1 });
  assert.equal(g.focusId, "x:c1");
  assert.equal(edge(g, "x:c1", "o:baby-pink").role, "seed");
  assert.equal(edge(g, "s:" + L(1), "x:c1").role, "from");
  assert.ok(g.nodes.some((n) => n.id === "s:" + L(2)) === false, "a growing seedling is hidden...");
  assert.equal(g.nodes.find((n) => n.type === "more" && n.id === "m:c1").label, "2 other seedlings", "...and counted with the culled one");
  assert.ok(edge(g, "s:" + L(4), "s:" + L(1)), "Purple Rain's own descendants follow (down 1)");
});

test("offline: official parents stay, their ancestors are missing, and a note says why", () => {
  const g = buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, official: null, snapshots: { "baby-pink": { name: "Baby Pink (saved)" } }, up: 3, down: 0 });
  assert.deepEqual(ids(g), ["o:baby-pink", "s:" + L(1), "t:rob typed"].sort());
  assert.equal(g.nodes.find((n) => n.id === "o:baby-pink").label, "Baby Pink (saved)", "the saved name is used");
  assert.equal(g.notes.length, 1);
  assert.ok(buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, official: { lineage() { throw new Error("boom"); } }, up: 3, down: 0 }).nodes.some((n) => n.id === "o:baby-pink"), "a failing database does not break the graph");
});

test("safe with bad data: a seedling that is its own ancestor, a parent seedling that is gone, a missing focus", () => {
  const loop = cross("cl", "LOOP", { name: "Me", ref: L(9) }, null), me = seed(L(9), "cl", "1");
  const g = buildLineage({ focus: { type: "seedling", id: L(9) }, crosses: [loop], seedlings: [me], up: 6, down: 6 });
  assert.equal(g.nodes.length, 1 + 0, "the loop is drawn once: the seedling is both focus and its own parent");
  assert.ok(g.edges.length <= 2);
  const gone = cross("cg", "GONE", { name: "Lost one", ref: L(77) }, { name: "Other" });
  const g2 = buildLineage({ focus: { type: "cross", id: "cg" }, crosses: [gone], seedlings: [], up: 2, down: 1 });
  assert.ok(g2.nodes.some((n) => n.type === "typed" && n.label === "Lost one"), "a vanished parent seedling is shown by the name that was typed");
  assert.deepEqual(buildLineage({ focus: { type: "seedling", id: "nope" }, ...ALL }).nodes, []);
});

test("outline: nested parents in seed then pollen order; a repeated ancestor is marked and not opened twice", () => {
  const g = buildLineage({ focus: { type: "seedling", id: L(4) }, ...ALL, official: OFF, up: 4, down: 0 });
  const o = outline(g, g.focusId, "up");
  assert.equal(o.node.label, "GG-26-002 #1");
  assert.deepEqual(o.children.map((c) => c.role), ["seed", "pollen"]);
  assert.equal(o.children[0].node.label, "Purple Rain");
  assert.equal(o.children[0].children[0].node.label, "Baby Pink");
  // Ice Queen is a parent of this seedling AND of Baby Pink (two paths): the second time she is marked as a repeat and not opened again
  const all = []; const walk = (x) => { all.push(x); x.children.forEach(walk); }; walk(o);
  const ice = all.filter((x) => x.node.id === "o:ice-queen");
  assert.equal(ice.length, 2);
  assert.deepEqual(ice.map((x) => x.repeat).sort(), [false, true]);
  assert.ok(ice.filter((x) => x.repeat).every((x) => x.children.length === 0));
  const down = outline(buildLineage({ focus: { type: "seedling", id: L(1) }, ...ALL, up: 0, down: 2 }), "s:" + L(1), "down");
  assert.ok(down.children.some((c) => c.node.label === "GG-26-002 #1" && c.role === "seed"));
});

test("family: the seedling, then every seedling of the crosses that used it, then theirs (every seedling, not only the notable ones)", () => {
  const C3 = cross("c3", "GG-26-003", { name: "x" }, { name: "Purple Rain 2", ref: L(4) });          // uses S4 (a seedling of C2) as pollen parent
  const S7 = seed(L(7), "c3", "1"), S8 = seed(L(8), "c3", "2", { status: "culled" });
  const f = familyOf(L(1), [C1, C2, C3], [S1, S2, S3, S4, S5, S6, S7, S8]);
  assert.equal(f.get(L(1)), 0);
  assert.deepEqual([L(4), L(5), L(6)].map((i) => f.get(i)), [1, 1, 1], "all three seedlings of the later cross, even the plain ones");
  assert.deepEqual([L(7), L(8)].map((i) => f.get(i)), [2, 2]);
  assert.equal(f.has(L(2)), false, "a sibling is not a descendant");
  assert.equal(f.size, 6);
  assert.equal(familyOf("nope", [C1], [S1]).size, 0);
  const loop = cross("cl", "LOOP", { name: "Me", ref: L(9) }, null), me = seed(L(9), "cl", "1");
  assert.equal(familyOf(L(9), [loop], [me]).size, 1, "a seedling that is its own parent does not loop");
});

test("species: an official species parent is a 'species' node (not a cultivar); a parent-only name stays a 'stub'", () => {
  const OFF2 = {
    names: { "s-a": { name: "S. 5a. subspecies grandifolius", kind: "species" }, "s-b": { name: "S. 5b. cl. magungensis", kind: "species" }, "x-cross": { name: "A species cross", kind: "species" },
             "old-one": { name: "Old One", kind: "stub" }, "plain": { name: "Plain", kind: "cultivar" } },
    lineage(id) { return id === "x-cross" ? { id, edges: [{ child_id: "x-cross", parent_id: "s-a", role: "seed", certainty: "known", depth: 1 }, { child_id: "x-cross", parent_id: "s-b", role: "pollen", certainty: "known", depth: 1 }, { child_id: "plain", parent_id: "old-one", role: "seed", certainty: "known", depth: 1 }], names: this.names } : null; },
  };
  const c = cross("c9", "GG-26-009", { name: "A species cross", ref: "x-cross" }, null);
  const g = buildLineage({ focus: { type: "cross", id: "c9" }, crosses: [c], seedlings: [], official: OFF2, up: 3, down: 0 });
  const type = (id) => g.nodes.find((n) => n.id === id).type;
  assert.equal(type("o:x-cross"), "species", "the direct parent too (it is created before the official database is asked)");
  assert.equal(type("o:s-a"), "species");
  assert.equal(type("o:s-b"), "species");
  assert.equal(type("o:old-one"), "stub");
  assert.equal(type("o:plain"), "official");
});
