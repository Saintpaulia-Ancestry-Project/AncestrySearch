import { spawn } from "node:child_process"; import { readFileSync } from "node:fs"; import { createRequire } from "node:module"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const port = "9394", base = "http://127.0.0.1:8765/Hybridizer/index.html?db=snapshots";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-s-"));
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

// a real cultivar from the committed database (read here in Node, so the page has not loaded the database yet)
const SQL = await createRequire(import.meta.url)("../../vendor/sql-wasm.js")({ locateFile: (f) => new URL("../../vendor/" + f, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
const dbn = new SQL.Database(readFileSync(new URL("../../avancestry.sqlite", import.meta.url)));
const st = dbn.prepare("SELECT l.id, l.name FROM cultivars_fts JOIN cultivar_list l ON l.rid = cultivars_fts.docid WHERE cultivars_fts MATCH 'name:baby* name:pink*' AND l.kind != 'seedling' ORDER BY l.name LIMIT 1"); st.step(); const real = st.getAsObject(); st.free();
const homeText = () => ev("document.getElementById('main').innerText");
const crossRow = () => ev(`(async()=>{const c=(await window.__hyb.repo.list('crosses'))[0]; return {name:c.seed_parent_name, ref:c.seed_parent_ref}})()`);
const buttonByText = (t) => ev(`(()=>{const b=[...document.querySelectorAll('#main button')].find(x=>x.textContent.trim()===${JSON.stringify(t)}); if(!b) return false; b.click(); return true})()`);

await send("Page.navigate", { url: base });
await send("Page.navigate", { url: base });
await until("document.querySelector('h1')?.textContent==='Home'");
check("a real official cultivar to build on", !!real.id && !!real.name, JSON.stringify(real));
// the person chose this parent long ago, when it was spelled differently and an older database was online
await ev(`(async()=>{const r=window.__hyb.repo; await r.create('crosses',{code:'S-1',hybridizer:'me',seed_parent_name:'Stale Name',seed_parent_ref:${JSON.stringify(real.id)},pollen_parent_name:'Typed only'});
  await r.rememberOfficial({id:${JSON.stringify(real.id)},name:'Stale Name',built_at:'2020-01-01 00:00:00'}); await r.setSetting('official_version','old-version'); return 1})()`);

await send("Page.navigate", { url: base + "&x=1" });
await until("document.querySelector('h1')?.textContent==='Home'");
check("Home offers the update (nothing is downloaded yet) and says how big it is", await until("document.getElementById('main').innerText.includes('A newer official database is online')"), await homeText());
check("the notice mentions the size and has an Update button", (await homeText()).includes("about 11 MB") && (await ev("[...document.querySelectorAll('#main button')].some(b=>b.textContent.trim()==='Update saved parents')")));
check("no name notice yet: the cross and the saved copy still agree", !(await homeText()).includes("Official names have changed"));
await shot("50-snapshot-offer");
await buttonByText("Update saved parents");
check("after the download the saved parent is refreshed and Home lists the changed official name", await until("document.getElementById('main').innerText.includes('Official names have changed')", 40000), await homeText());
check("the notice shows the old and the new name", (await homeText()).includes("Stale Name") && (await homeText()).includes(real.name), await homeText());
check("the update notice is gone and the file version is remembered", !(await homeText()).includes("A newer official database is online") && (await ev("(async()=>(await window.__hyb.repo.getSettings()).official_version)()")) !== "old-version" && !!(await ev("(async()=>(await window.__hyb.repo.getSettings()).official_version)()")));
check("the saved copy carries the new name and the build it came from", await ev(`(async()=>{const o=await window.__hyb.repo.getOfficial(${JSON.stringify(real.id)}); return o.name===${JSON.stringify(real.name)} && !!o.built_at && o.missing===false})()`));
check("the cross itself is NOT changed by the refresh", JSON.stringify(await crossRow()) === JSON.stringify({ name: "Stale Name", ref: real.id }), JSON.stringify(await crossRow()));
await shot("51-snapshot-names");
await buttonByText("Use the new names");
check("Use the new names writes the official name onto the cross and keeps the link", await until(`(async()=>{const c=(await window.__hyb.repo.list('crosses'))[0]; return c.seed_parent_name===${JSON.stringify(real.name)} && c.seed_parent_ref===${JSON.stringify(real.id)} && c.pollen_parent_name==='Typed only'})()`), JSON.stringify(await crossRow()));
check("the notice disappears", await until("!document.getElementById('main').innerText.includes('Official names have changed')"));

// a later visit: the version matches, so nothing is offered and nothing is downloaded
await send("Page.navigate", { url: base + "&x=2" });
await until("document.querySelector('h1')?.textContent==='Home'"); await sleep(1500);
check("a later visit with an up-to-date copy shows no notices", !(await homeText()).includes("newer official database") && !(await homeText()).includes("Official names have changed"), await homeText());

// offline: the question cannot be asked, Home still works and says nothing
await ev("(async()=>{await window.__hyb.repo.setSetting('official_version','old-version'); return 1})()");
await send("Network.setBlockedURLs", { urls: ["*avancestry.sqlite*"] });
await send("Page.navigate", { url: base + "&x=3" });
await until("document.querySelector('h1')?.textContent==='Home'"); await sleep(1500);
check("offline: no notice and no error", !(await homeText()).includes("newer official database") && (await ev("!!document.querySelector('.home, #main h1')")));
await send("Network.setBlockedURLs", { urls: [] });

const real2 = problems.filter((p) => !/favicon|avancestry\.sqlite|ERR_BLOCKED|Failed to load resource/.test(p));
check("no console errors or policy violations", real2.length === 0, real2.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); process.exit(0);
