// The "Lineage" section of the seedling page and the cross page: ancestors (your own crosses, then the official ancestry) and descendants, as a
// graph or as an outline. The data comes from ../lineage.js (tested without a browser); this file only draws it.
import { h } from "../dom.js";
import { loadOfficial } from "../official.js";
import { buildLineage, outline, familyOf } from "../lineage.js";

const VIEW_KEY = "hybridizer-lineage-view";
const ROLE_TEXT = { seed: "Seed parent", pollen: "Pollen parent", unordered: "Parent", sport: "Sport of", from: "Seedling" };
const DOWN_TEXT = { seed: "Seed parent of", pollen: "Pollen parent of", unordered: "Parent of", sport: "Sport parent of", from: "Seedling" };
const TYPE_NOTE = { official: "official cultivar", typed: "typed name, not linked", stub: "official, no own record", species: "species", cross: "this cross", more: "", seedling: "your seedling" };
const isNarrow = () => window.matchMedia && window.matchMedia("(max-width: 700px)").matches;

let scriptsReady = null;
function loadScript(src) { return new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("Could not load " + src)); document.head.append(s); }); }
/** Cytoscape and its layout are only fetched when a graph is first drawn (the same vendored files as the main site; same origin, so the security policy allows them). */
function loadGraphLibraries() {
  if (!scriptsReady) {
    // Cytoscape adds one <style> rule ("position: relative" on its container) unless an element with this id already exists. The app's security
    // policy forbids inline styles, so the same rule is in css/app.css (.__________cytoscape_container) and this marker tells Cytoscape it is there.
    if (!document.getElementById("__________cytoscape_stylesheet")) { const m = document.createElement("meta"); m.id = "__________cytoscape_stylesheet"; document.head.append(m); }
    scriptsReady = (async () => {
      if (!window.cytoscape) await loadScript("../vendor/cytoscape.min.js");
      if (!window.dagre) await loadScript("../vendor/dagre.min.js");
      if (!window.cytoscapeDagre) await loadScript("../vendor/cytoscape-dagre.js");
      try { window.cytoscape.use(window.cytoscapeDagre); } catch (_) { /* already registered */ }
    })();
    scriptsReady.catch(() => { scriptsReady = null; });
  }
  return scriptsReady;
}

const openNode = (href) => { if (!href) return; if (href.startsWith("#")) location.hash = href; else window.open(href, "_blank", "noopener,noreferrer"); };

function outlineList(item, dir, depth = 0) {
  const n = item.node, label = n.href ? h("a", { href: n.href, target: n.href.startsWith("#") ? null : "_blank", rel: n.href.startsWith("#") ? null : "noopener noreferrer" }, n.label) : h("span", {}, n.label);
  const bits = [item.role ? h("span", { class: "muted" }, (dir === "down" ? (DOWN_TEXT[item.role] || "Parent of") + ": " : (ROLE_TEXT[item.role] || "Parent") + ": ")) : null, h("b", {}, label)];
  const note = TYPE_NOTE[n.type]; if (note && depth > 0) bits.push(h("span", { class: "muted" }, ` (${note})`));
  if (item.certainty && item.certainty !== "known") bits.push(h("span", { class: "muted" }, ` (${item.certainty})`));
  if (item.repeat) bits.push(h("span", { class: "muted" }, " (shown above)"));
  const li = h("li", {}, ...bits);
  if (item.children.length) li.append(h("ul", { class: "olist" }, ...item.children.map((c) => outlineList(c, dir, depth + 1))));
  return li;
}

function drawGraph(container, graph, state) {
  const css = getComputedStyle(document.documentElement), v = (n, d) => css.getPropertyValue(n).trim() || d;
  const text = v("--text", "#222"), bg = v("--bg", "#fff"), panel = v("--panel", "#eee"), line = v("--line", "#999"), accent = v("--accent", "#7a3ea1"), link = v("--link", "#2a5db0"), muted = v("--muted", "#666");
  const els = [
    ...graph.nodes.map((n) => ({ data: { id: n.id, label: n.label, type: n.type, focus: n.id === graph.focusId ? 1 : 0, href: n.href || "" } })),
    ...graph.edges.map((e) => ({ data: { id: `${e.parent}>${e.child}:${e.role}`, source: e.parent, target: e.child, role: e.role, certainty: e.certainty } })),
  ];
  const narrow = isNarrow();
  const cy = window.cytoscape({
    container, elements: els, wheelSensitivity: 0.3, minZoom: 0.15, maxZoom: 2.5, userZoomingEnabled: true,
    layout: { name: "dagre", rankDir: "TB", nodeSep: narrow ? 10 : 18, rankSep: narrow ? 36 : 48, padding: 20 },
    style: [
      { selector: "node", style: { label: "data(label)", "font-size": 12, color: text, "text-valign": "center", "text-halign": "center", "text-wrap": "wrap", "text-max-width": narrow ? 84 : 120,
          shape: "round-rectangle", width: "label", height: "label", padding: "8px", "background-color": panel, "border-width": 1, "border-color": line } },
      { selector: 'node[type="seedling"]', style: { "background-color": bg, "border-width": 2, "border-color": accent } },
      { selector: 'node[type="typed"]', style: { "border-style": "dashed", "font-style": "italic" } },
      { selector: 'node[type="species"]', style: { shape: "hexagon", padding: "12px" } },
      { selector: 'node[type="stub"]', style: { "font-style": "italic", color: muted } },
      { selector: 'node[type="more"]', style: { "background-opacity": 0, "border-width": 0, color: muted, "font-style": "italic" } },
      { selector: 'node[type="cross"]', style: { shape: "rectangle", "border-width": 2, "border-color": accent, "font-weight": "bold" } },
      { selector: "node[focus = 1]", style: { "border-width": 4, "border-color": accent, "font-weight": "bold" } },
      { selector: "edge", style: { width: 2, "curve-style": "bezier", "target-arrow-shape": "triangle", "arrow-scale": 0.9, "line-color": line, "target-arrow-color": line } },
      { selector: 'edge[role="seed"]', style: { "line-style": "solid", width: 3, "line-color": link, "target-arrow-color": link } },
      { selector: 'edge[role="pollen"]', style: { "line-style": "dashed", width: 3, "line-color": accent, "target-arrow-color": accent } },
      { selector: 'edge[role="sport"]', style: { "line-style": "dotted", width: 3 } },
      { selector: 'edge[role="from"]', style: { "line-style": "dotted", width: 1.5 } },
      { selector: 'edge[certainty != "known"]', style: { opacity: 0.55 } },
    ],
  });
  cy.on("tap", "node", (evt) => { const d = evt.target.data(); if (d.focus !== 1) openNode(d.href); });
  cy.on("mouseover", "node", (evt) => { container.style.cursor = evt.target.data("href") && evt.target.data("focus") !== 1 ? "pointer" : ""; });
  cy.on("mouseout", "node", () => { container.style.cursor = ""; });
  const fit = () => { cy.resize(); cy.fit(undefined, 20); if (narrow && cy.zoom() < 0.5) { cy.zoom(0.7); const f = graph.focusId && cy.getElementById(graph.focusId); if (f && f.length) cy.center(f); } };
  fit(); requestAnimationFrame(() => { if (container.isConnected) fit(); });
  state.cy = cy;
}

/** focus: { type: "seedling" | "cross", id }. Returns the element at once; the official ancestry is added when its database has loaded. */
export function lineageSection(app, focus) {
  const st = { cy: null, up: 3, down: 2, view: (() => { try { const x = localStorage.getItem(VIEW_KEY); if (x === "graph" || x === "outline") return x; } catch (_) { /* default */ } return isNarrow() ? "outline" : "graph"; })(), official: null, offlineTried: false };
  const status = h("div", { class: "muted small", role: "status" });
  const out = h("div", { class: "lineage-out" });
  const sel = (label, key, values, extra) => h("label", { class: "inline" }, label + " ", h("select", { "aria-label": label, onchange: (e) => { st[key] = Number(e.target.value); draw(); } }, ...values.map((n) => h("option", { value: n, selected: n === st[key] }, extra && extra[n] ? extra[n] : String(n)))));
  const viewBtn = (id, text) => h("button", { type: "button", class: "secondary" + (st.view === id ? " on" : ""), "aria-pressed": String(st.view === id), onclick: () => { st.view = id; try { localStorage.setItem(VIEW_KEY, id); } catch (_) { /* not remembered */ } bar.replaceWith((bar = makeBar())); draw(); } }, text);
  const makeBar = () => h("div", { class: "row lineage-bar" }, sel("Generations up", "up", [1, 2, 3, 4, 6, 8]), sel("down", "down", [0, 1, 2, 3, 4]), h("span", { class: "row" }, viewBtn("graph", "Graph"), viewBtn("outline", "Outline")));
  let bar = makeBar();
  const famLink = h("a", { class: "btn secondary", href: "#/sheet?family=" + focus.id, hidden: true }, "Show this seedling's family in the Spreadsheet");
  const root = h("section", { class: "lineage" }, h("h2", {}, "Lineage"), bar, famLink, status, out,
    h("p", { class: "muted small" }, "Solid line: seed parent. Dashed line: pollen parent. Faded: assumed or unsure. A hexagon is a species. Click a cultivar or species to open it (official ones open on the main site). Seedlings that are culled or still growing are counted, not drawn."));

  let data = null, drawn = 0;
  async function load() {
    const { repo } = app;
    const [crosses, seedlings, snaps] = await Promise.all([repo.list("crosses"), repo.list("seedlings"), repo.listOfficial()]);
    const snapshots = Object.fromEntries(snaps.map((s) => [s.id, s]));
    data = { crosses, seedlings, snapshots };
    famLink.hidden = !(focus.type === "seedling" && familyOf(focus.id, crosses, seedlings).size > 1);
  }
  async function draw() {
    if (!root.isConnected && drawn) { if (st.cy) { st.cy.destroy(); st.cy = null; } return; }
    const mine = ++drawn;
    if (!data) await load();
    if (mine !== drawn) return;
    const graph = buildLineage({ focus, ...data, official: st.official, up: st.up, down: st.down });
    status.textContent = graph.notes.join(" ") || (st.official ? "" : (st.offlineTried ? "" : "Loading the official ancestry…"));
    if (st.cy) { st.cy.destroy(); st.cy = null; }
    out.replaceChildren();
    if (!graph.focusId) { out.append(h("p", { class: "muted" }, "Nothing to show.")); return; }
    if (graph.nodes.length === 1) { out.append(h("p", { class: "muted" }, "No parents or descendants are recorded for this " + (focus.type === "cross" ? "cross" : "seedling") + " yet. Add the parents on the cross, or use this seedling as a parent of a later cross.")); return; }
    if (st.view === "outline") {
      const up = outline(graph, graph.focusId, "up"), down = outline(graph, graph.focusId, "down");
      out.append(h("h3", {}, "Ancestors"), up.children.length ? h("ul", { class: "olist" }, outlineList(up, "up")) : h("p", { class: "muted" }, "None recorded."));
      if (st.down > 0) out.append(h("h3", {}, "Descendants"), down.children.length ? h("ul", { class: "olist" }, outlineList(down, "down")) : h("p", { class: "muted" }, "None yet."));
      return;
    }
    const box = h("div", { class: "lineage-graph", role: "img", "aria-label": `Lineage graph of ${graph.nodes.find((n) => n.id === graph.focusId).label}: ${graph.nodes.length} cultivars. The Outline view lists the same thing as text.` });
    out.append(box);
    try { await loadGraphLibraries(); if (mine !== drawn) return; drawGraph(box, graph, st); }
    catch (ex) { out.replaceChildren(h("p", { class: "bad" }, "The graph could not be drawn (" + ex.message + "). The Outline view shows the same information.")); }
  }
  draw();
  // the official ancestry arrives later (about 11 MB the first time, then from the browser's cache); the page is already usable
  loadOfficial().then((db) => { st.official = db; draw(); }).catch(() => { st.offlineTried = true; draw(); });
  return root;
}
