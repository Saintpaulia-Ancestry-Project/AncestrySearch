// Lineage of a seedling or a cross: the user's own crosses joined to the official ancestry of their parents. No DOM, so Node tests can run it.
//
// Nodes: s:<seedling id> (yours), o:<official id>, t:<typed name> (a parent that was typed, not linked), x:<cross id> (the cross itself, when it is
// the focus), m:... ("N other seedlings", so a cross with 400 seedlings stays readable). Edges point from the CHILD to its PARENT
// ({ child, parent, role: seed | pollen | unordered | sport | from }); "from" joins a cross to the seedlings it produced.
import { refKind } from "../core/ids.js";

export const crossLabelOf = (c) => c.code || `${c.seed_parent_name || "unknown"} × ${c.pollen_parent_name || "unknown"}`;
export const seedlingLabel = (s, c) => s.promoted_name || `${c ? crossLabelOf(c) : "?"} #${s.label}`;
const ROLE_ORDER = { seed: 0, pollen: 1, unordered: 2, sport: 3, from: 4 };
const push = (map, key, v) => { if (!map.has(key)) map.set(key, []); map.get(key).push(v); };

/**
 * focus: { type: "seedling" | "cross", id }. crosses, seedlings: the live records. official: null (offline) or an object with lineage(id, depth) =>
 * { edges: [{ child_id, parent_id, role, certainty, depth }], names: { id: { name, kind } } }. snapshots: { officialId: { name } } for offline names.
 * up / down: generations to follow (a parent is one generation up, an official grandparent two). Returns { nodes, edges, notes, focusId }.
 */
export function buildLineage({ focus, crosses, seedlings, official = null, snapshots = {}, up = 3, down = 2 }) {
  const crossBy = new Map(crosses.map((c) => [c.id, c])), seedBy = new Map(seedlings.map((s) => [s.id, s]));
  const kids = new Map(), usedBy = new Map();
  for (const s of seedlings) if (crossBy.has(s.cross_id)) push(kids, s.cross_id, s);
  for (const c of crosses) {
    const refs = [c.seed_parent_ref, c.pollen_parent_ref].filter((r) => refKind(r) === "local");
    for (const r of new Set(refs)) push(usedBy, r, c);
  }
  const nodes = new Map(), edges = new Map(), notes = [], wanted = new Map();
  const addNode = (id, n) => { if (!nodes.has(id)) nodes.set(id, { id, ...n }); return nodes.get(id); };
  const addEdge = (child, parent, role, certainty = "known") => { const k = `${child}|${parent}|${role}`; if (!edges.has(k)) edges.set(k, { child, parent, role, certainty }); };
  const seedNode = (s) => addNode("s:" + s.id, { type: "seedling", label: seedlingLabel(s, crossBy.get(s.cross_id)), href: "#/seedling/" + s.id, status: s.status });
  const interesting = (s) => !!s.promoted_name || ["keeping", "released", "flowering"].includes(s.status) || usedBy.has(s.id);

  // ---- up: the parents of a cross, then theirs
  const seenUp = new Set();
  function parentNode(cross, role, remaining) {
    const name = cross[role + "_parent_name"], ref = cross[role + "_parent_ref"], k = refKind(ref);
    if (k === "local") {
      const ps = seedBy.get(ref);
      if (ps) { const n = seedNode(ps); if (!seenUp.has(ps.id)) { seenUp.add(ps.id); const pc = crossBy.get(ps.cross_id); if (pc) ancestorsOfCross(n.id, pc, remaining - 1); } return n.id; }
      return addNode("t:" + (name || "unknown").toLowerCase(), { type: "typed", label: name || "unknown (seedling no longer available)" }).id;
    }
    if (k === "official") {
      const id = "o:" + ref;
      addNode(id, { type: "official", label: (snapshots[ref] && snapshots[ref].name) || name || ref, officialId: ref, href: "../#/c/" + encodeURIComponent(ref) });
      if (remaining - 1 > 0 && (!wanted.has(ref) || wanted.get(ref) < remaining - 1)) wanted.set(ref, remaining - 1);
      return id;
    }
    return name ? addNode("t:" + name.toLowerCase(), { type: "typed", label: name }).id : null;
  }
  function ancestorsOfCross(childId, cross, remaining) {
    if (remaining <= 0) return;
    for (const role of ["seed", "pollen"]) { const pid = parentNode(cross, role, remaining); if (pid) addEdge(childId, pid, role); }
  }

  // ---- down: seedlings of the crosses that used a seedling as a parent. Only the ones worth a node are drawn; the rest are counted.
  const seenDown = new Set();
  function childrenOfCross(cross, parentId, roles, remaining) {
    const list = kids.get(cross.id) || [], shown = list.filter(interesting), hidden = list.length - shown.length;
    for (const t of shown) {
      const n = seedNode(t);
      for (const role of roles) addEdge(n.id, parentId, role);
      if (!seenDown.has(t.id)) { seenDown.add(t.id); descendants(t, remaining - 1); }
    }
    if (hidden > 0) { const m = addNode(`m:${cross.id}:${parentId}`, { type: "more", label: `${hidden} other seedling${hidden === 1 ? "" : "s"} of ${crossLabelOf(cross)}`, href: "#/cross/" + cross.id }); for (const role of roles) addEdge(m.id, parentId, role); }
  }
  function descendants(seedling, remaining) {
    if (remaining <= 0) return;
    const pid = "s:" + seedling.id;
    for (const c of usedBy.get(seedling.id) || []) {
      const roles = []; if (c.seed_parent_ref === seedling.id) roles.push("seed"); if (c.pollen_parent_ref === seedling.id) roles.push("pollen");
      childrenOfCross(c, pid, roles, remaining);
    }
  }

  let focusId = null;
  if (focus.type === "seedling") {
    const s = seedBy.get(focus.id);
    if (s) {
      const n = seedNode(s); focusId = n.id; seenUp.add(s.id); seenDown.add(s.id);
      const c = crossBy.get(s.cross_id); if (c) ancestorsOfCross(n.id, c, up);
      descendants(s, down);
    }
  } else {
    const c = crossBy.get(focus.id);
    if (c) {
      focusId = "x:" + c.id;
      addNode(focusId, { type: "cross", label: crossLabelOf(c), href: "#/cross/" + c.id });
      ancestorsOfCross(focusId, c, up);
      const list = kids.get(c.id) || [], shown = list.filter(interesting), hidden = list.length - shown.length;
      for (const t of shown) { const n = seedNode(t); addEdge(n.id, focusId, "from"); seenDown.add(t.id); descendants(t, down); }
      if (hidden > 0) { const m = addNode("m:" + c.id, { type: "more", label: `${hidden} other seedling${hidden === 1 ? "" : "s"}`, href: "#/crosses" }); addEdge(m.id, focusId, "from"); }
    }
  }

  // ---- official ancestors of every official parent found above
  if (wanted.size) {
    if (!official) notes.push("The official database is not available (offline?), so official parents are shown without their own ancestors.");
    else for (const [ref, depth] of wanted) {
      let r = null; try { r = official.lineage(ref, depth); } catch (_) { r = null; }
      if (!r) continue;
      for (const [id, info] of Object.entries(r.names || {})) {
        const kindType = info.kind === "stub" || info.kind === "species" ? info.kind : "official";
        const node = addNode("o:" + id, { type: kindType, label: info.name, officialId: id, href: "../#/c/" + encodeURIComponent(id) });
        if (node.type === "official") node.type = kindType;          // a direct parent was added before the database was asked, as plain 'official'
      }
      for (const e of r.edges) if (e.depth <= depth) { if (nodes.has("o:" + e.child_id) && nodes.has("o:" + e.parent_id)) addEdge("o:" + e.child_id, "o:" + e.parent_id, e.role, e.certainty); }
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], notes, focusId };
}

// ---------------------------------------------------------------- the outline (a text tree for phones and screen readers)
const byRole = (a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9);
/** Up (parents) or down (children) from a node as nested items { node, role, certainty, repeat, children }; a node met a second time is marked repeat and not opened again. */
export function outline(graph, id, dir = "up") {
  const nodeBy = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = new Map();
  for (const e of graph.edges) { const from = dir === "up" ? e.child : e.parent, to = dir === "up" ? e.parent : e.child; push(next, from, { to, role: e.role, certainty: e.certainty }); }
  const seen = new Set();
  const walk = (nid, role, certainty) => {
    const node = nodeBy.get(nid), item = { node, role, certainty, repeat: false, children: [] };
    if (seen.has(nid)) { item.repeat = true; return item; }
    seen.add(nid);
    item.children = (next.get(nid) || []).slice().sort(byRole).map((x) => walk(x.to, x.role, x.certainty));
    return item;
  };
  return walk(id, null, "known");
}

// ---------------------------------------------------------------- family: a seedling and every seedling that came from it
/**
 * Generations below a seedling: 0 is the seedling itself, 1 the seedlings of every cross that used it as a parent, 2 the seedlings of crosses that
 * used one of those, and so on. A seedling reached by two paths keeps the smaller number. Returns Map(seedling id -> generation); empty when the id is unknown.
 */
export function familyOf(seedlingId, crosses, seedlings) {
  const out = new Map(); if (!seedlings.some((s) => s.id === seedlingId)) return out;
  const kids = new Map(), usedBy = new Map();
  for (const s of seedlings) push(kids, s.cross_id, s);
  for (const c of crosses) for (const r of new Set([c.seed_parent_ref, c.pollen_parent_ref])) if (refKind(r) === "local") push(usedBy, r, c);
  out.set(seedlingId, 0);
  let level = [seedlingId], gen = 0;
  while (level.length) {
    gen++; const next = [];
    for (const id of level) for (const c of usedBy.get(id) || []) for (const t of kids.get(c.id) || []) if (!out.has(t.id)) { out.set(t.id, gen); next.push(t.id); }
    level = next;
  }
  return out;
}
