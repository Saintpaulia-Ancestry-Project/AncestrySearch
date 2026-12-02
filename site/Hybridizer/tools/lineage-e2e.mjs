import { spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const port = "9392", base = "http://127.0.0.1:8765/Hybridizer/index.html?db=lineage";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-l-"));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, "--no-first-run", "--remote-allow-origins=*", "--window-size=1200,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) { try { await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(200); } }
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const w = new Map(); const problems = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && w.has(d.id)) { w.get(d.id)(d); w.delete(d.id); }
  if (d.method === "Log.entryAdded" && d.params.entry.level === "error") problems.push("LOG " + d.params.entry.text + " " + (d.params.entry.url || ""));
  if (d.method === "Runtime.exceptionThrown") problems.push("EXC " + JSON.stringify(d.params.exceptionDetails).slice(0, 400));
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") problems.push("console.error " + d.params.args.map((a) => a.value || a.description).join(" ").slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; w.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result?.value; };
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(process.argv[2], name + ".png"), Buffer.from(r.result.data, "base64")); };
await send("Browser.setDownloadBehavior", { behavior: "deny" });   // tests must never write into the real Downloads folder
await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
let fails = 0; const check = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " " + extra)); if (!ok) fails++; };
const until = async (expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(150); } return false; };
const go = async (hash) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await sleep(600); };
const btn = (txt) => ev(`(()=>{const b=[...document.querySelectorAll('.lineage button')].find(x=>x.textContent.trim()===${JSON.stringify(txt)}); if(!b) return false; b.click(); return true})()`);
const lin = () => ev("document.querySelector('.lineage')?.innerText || ''");
const setSel = (label, v) => ev(`(()=>{const s=document.querySelector('.lineage select[aria-label=${JSON.stringify(label)}]'); s.value=${JSON.stringify(String(v))}; s.dispatchEvent(new Event('change',{bubbles:true})); return true})()`);

await send("Page.navigate", { url: base });
await send("Page.navigate", { url: base });
await until("document.querySelector('h1')?.textContent==='Home'");
// an official cultivar that has ancestors of its own, found in the real database
const off = await ev(`(async()=>{const m=await import('./js/app/official.js'); const db=await m.loadOfficial(); const row=db._all(db.main,"SELECT child_id FROM edges GROUP BY child_id HAVING count(*) >= 2 LIMIT 1")[0]; const lin=db.lineage(row.child_id,3); const parents=lin.edges.filter(e=>e.depth===1).map(e=>lin.names[e.parent_id].name); return {id:row.child_id, name:lin.names[row.child_id].name, parents, n:Object.keys(lin.names).length}})()`);
check("found an official cultivar with two parents to build on", !!off && off.parents.length >= 2, JSON.stringify(off));
await ev(`(async()=>{const r=window.__hyb.repo; const o=${JSON.stringify(off)};
  const c1=await r.create('crosses',{code:'L-1',hybridizer:'me',seed_parent_name:o.name,seed_parent_ref:o.id,pollen_parent_name:'Typed Pollen'});
  const s1=await r.create('seedlings',{cross_id:c1.id,label:'1',status:'keeping',promoted_name:'Purple Rain'}); await r.create('seedlings',{cross_id:c1.id,label:'2'});
  const c2=await r.create('crosses',{code:'L-2',hybridizer:'me',seed_parent_name:'Purple Rain',seed_parent_ref:s1.id,pollen_parent_name:'Other Typed'});
  const a=await r.create('seedlings',{cross_id:c2.id,label:'1',status:'flowering'}); await r.create('seedlings',{cross_id:c2.id,label:'2'}); await r.create('seedlings',{cross_id:c2.id,label:'3'});
  window.__s1=s1.id; window.__c2=c2.id; window.__a=a.id; return 1})()`);

const s1 = await ev("window.__s1"), c2 = await ev("window.__c2");        // kept here: a real page reload loses page variables
// ---- the seedling page, outline view
await ev("localStorage.setItem('hybridizer-lineage-view','outline')");
await go("#/seedling/" + s1); await until("!!document.querySelector('.lineage')");
check("the seedling page has a Lineage section with generations, view buttons and a legend", (await lin()).includes("Lineage") && (await lin()).includes("Generations up") && (await lin()).includes("Outline") && (await lin()).includes("Solid line"));
check("outline: Ancestors lists the official parent and the typed pollen parent right away", await until(`document.querySelector('.lineage').innerText.includes(${JSON.stringify(off.name)}) && document.querySelector('.lineage').innerText.includes('Typed Pollen')`), await lin());
check("outline: the official database adds the official parent's own parents", await until(`(()=>{const t=document.querySelector('.lineage').innerText; return ${JSON.stringify(off.parents)}.every(p=>t.includes(p))})()`), await lin());
check("outline: Descendants shows the later cross's seedling and the others counted", (await lin()).includes("L-2 #1") && (await lin()).includes("other seedlings of L-2"), await lin());
check("outline: seed and pollen roles are named", (await lin()).includes("Seed parent") && (await lin()).includes("Pollen parent"));
await setSel("Generations up", 1);
check("one generation up: the official parent's parents disappear", await until(`(()=>{const t=document.querySelector('.lineage').innerText; return t.includes(${JSON.stringify(off.name)}) && !${JSON.stringify(off.parents)}.some(p=>p!==${JSON.stringify(off.name)} && t.includes(p))})()`), await lin());
await setSel("down", 0);
check("down 0 hides the descendants", await until("!document.querySelector('.lineage').innerText.includes('Descendants')"));
await setSel("Generations up", 3); await setSel("down", 2);
await ev("document.querySelector('.lineage').scrollIntoView()"); await sleep(300); await shot("30-lineage-outline");

// ---- graph view (Cytoscape is fetched only now)
await btn("Graph");
check("graph: a canvas is drawn and the libraries were loaded on demand", await until("!!document.querySelector('.lineage-graph canvas') && typeof window.cytoscape==='function'") && (await ev("document.querySelector('.lineage-graph').getBoundingClientRect().height")) > 200);
check("graph: it is announced to screen readers with the outline as the text alternative", (await ev("document.querySelector('.lineage-graph').getAttribute('aria-label')")).includes("Outline view"));
await sleep(500); await ev("document.querySelector('.lineage').scrollIntoView()"); await sleep(300); await shot("31-lineage-graph");
check("the view choice is remembered on this device", (await ev("localStorage.getItem('hybridizer-lineage-view')")) === "graph");

// ---- the cross page
await go("#/cross/" + c2); await until("!!document.querySelector('.lineage')");
await btn("Outline");
check("the cross page shows the cross, its parents (your seedling Purple Rain first) and the parents' parents", await until("document.querySelector('.lineage').innerText.includes('Purple Rain') && document.querySelector('.lineage').innerText.includes('Other Typed') && document.querySelector('.lineage').innerText.includes('Typed Pollen')"), await lin());

// ---- offline: the official database cannot be loaded
await send("Network.setBlockedURLs", { urls: ["*avancestry.sqlite*"] });
await send("Page.navigate", { url: base + "&x=offline#/seedling/" + s1 }); await sleep(800);
await until("!!document.querySelector('.lineage')");
check("offline: the page still works, says the official database is not available, and keeps the official parent's name", await until(`document.querySelector('.lineage [role=status]')?.textContent.includes('not available') && document.querySelector('.lineage').innerText.includes(${JSON.stringify(off.name)})`, 20000), await lin());
await send("Network.setBlockedURLs", { urls: [] });

// ---- a phone: the outline is the default
await ev("localStorage.removeItem('hybridizer-lineage-view')");
await send("Emulation.setDeviceMetricsOverride", { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });
await send("Page.navigate", { url: base + "&x=phone#/seedling/" + s1 }); await sleep(800);
await until("!!document.querySelector('.lineage')");
check("phone: the Outline view is the default and nothing scrolls sideways", await until("!!document.querySelector('.lineage .olist')") && (await ev("document.documentElement.scrollWidth <= innerWidth + 1")), await ev("document.documentElement.scrollWidth + ' ' + innerWidth"));
await ev("document.querySelector('.lineage').scrollIntoView()"); await sleep(300); await shot("32-lineage-phone");
await send("Emulation.clearDeviceMetricsOverride");

const real = problems.filter((p) => !/favicon|avancestry\.sqlite|ERR_BLOCKED|Failed to load resource/.test(p));
check("no console errors or policy violations", real.length === 0, real.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); process.exit(0);
