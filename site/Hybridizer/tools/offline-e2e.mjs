// The service worker and the offline copy, in headless Edge against a small web server of our own (so the network can really be switched off).
import { spawn } from "node:child_process"; import http from "node:http"; import { createReadStream, statSync, cpSync, existsSync, appendFileSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { extname, resolve, dirname, join } from "node:path"; import { fileURLToPath } from "node:url"; import { tmpdir } from "node:os";
const port = "9395", WEB = 8790, base = `http://127.0.0.1:${WEB}/Hybridizer/index.html`;
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-o-"));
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
await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable"); await send("Network.enable");
let fails = 0; const check = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " " + extra)); if (!ok) fails++; };
const until = async (expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(150); } return false; };
const goHash = async (h) => { await ev(`location.hash = ${JSON.stringify(h)}`); await sleep(500); };

// ---- a small web server that behaves like GitHub Pages (10 minute cache headers, ETags), serving a COPY of the site so a file can be changed during the test
const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = mkdtempSync(join(tmpdir(), "site-copy-"));
cpSync(join(SITE, "Hybridizer"), join(ROOT, "Hybridizer"), { recursive: true, filter: (p) => !/[\\/](tools|test)([\\/]|$)/.test(p) });
cpSync(join(SITE, "vendor"), join(ROOT, "vendor"), { recursive: true });
for (const f of ["avancestry.sqlite", "avancestry-old.sqlite"]) cpSync(join(SITE, f), join(ROOT, f));
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".ico": "image/x-icon", ".wasm": "application/wasm" };
const makeServer = () => http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  const f = join(ROOT, p);
  if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const st = statSync(f), etag = `"${st.size}-${Math.floor(st.mtimeMs)}"`;
  const hd = { "Content-Type": MIME[extname(f)] || "application/octet-stream", "Cache-Control": "public, max-age=600", ETag: etag, "Last-Modified": st.mtime.toUTCString() };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, hd); return res.end(); }
  res.writeHead(200, { ...hd, "Content-Length": st.size }); if (req.method === "HEAD") return res.end(); createReadStream(f).pipe(res);
});
let server = null;
const online = () => new Promise((r) => { server = makeServer(); server.listen(WEB, "127.0.0.1", r); });
const offline = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
await online();

const EXPECTED = JSON.parse(readFileSync(join(SITE, "Hybridizer/precache.json"), "utf8")).files.length;          // everything the worker is meant to store
const shellKeys = () => ev("(async()=>(await (await caches.open('hybridizer-shell-v1')).keys()).map(r=>new URL(r.url).pathname))()");
const swInfo = () => ev("(async()=>{const r=await navigator.serviceWorker.getRegistrations(); return {regs:r.length, controlled:!!navigator.serviceWorker.controller}})()");
const home = () => until("document.querySelector('h1')?.textContent==='Home'", 20000);
const reload = async () => { await ev("window.__oldDocument = 1"); await send("Page.reload", { ignoreCache: false }); await until("window.__oldDocument === undefined", 20000); };       // wait for the NEW document
const text = () => ev("document.getElementById('main').innerText");
const DBSEL = "select[aria-label=\"Official database on this device\"]";

await send("Page.navigate", { url: base });
check("the app opens online", await home());
check("the worker registers and, once active, stores the whole app (the precache list)", await until(`(async()=>{const k=await caches.keys(); if(!k.includes('hybridizer-shell-v1')) return false; return (await (await caches.open('hybridizer-shell-v1')).keys()).length>=${EXPECTED}})()`, 30000), String((await shellKeys()).length));
const keys = await shellKeys();
check("it stored index.html, the code, the styles, the manifest, sql.js and its wasm, and the graph libraries", ["/Hybridizer/index.html", "/Hybridizer/js/app/main.js", "/Hybridizer/css/app.css", "/Hybridizer/manifest.webmanifest", "/vendor/sql-wasm.js", "/vendor/sql-wasm.wasm", "/vendor/cytoscape.min.js"].every((p) => keys.includes(p)), JSON.stringify(keys.slice(0, 5)));
check("test pages, tools and the worker itself are not stored", !keys.some((p) => /\/(tools|test)\//.test(p) || p.endsWith("/sw.js")));
await ev("navigator.serviceWorker.ready.then(() => 1)");          // the worker must be ACTIVE before a reload can be under its control
await reload(); await home();
check("after a reload the worker answers for the page", (await swInfo()).controlled === true, JSON.stringify(await swInfo()));

// ---- network first: while online a changed file wins at once (the server allows caching for 10 minutes, a plain cache would keep the old one)
appendFileSync(join(ROOT, "Hybridizer/css/app.css"), "\nbody { --sw-test-marker: 42; }\n");
await reload(); await home();
check("a changed file is picked up on the next load even though the server allows caching for 10 minutes", (await ev("getComputedStyle(document.body).getPropertyValue('--sw-test-marker').trim()")) === "42");

// ---- offline for real: the server stops
await ev(`(async()=>{const r=window.__hyb.repo; await r.create('crosses',{code:'OFF-1',hybridizer:'me',seed_parent_name:'Typed A',pollen_parent_name:'Typed B'}); return 1})()`);
await offline();
await reload();
check("with no network the app still opens (from the stored copy) and shows the latest styles", (await home()) && (await ev("getComputedStyle(document.body).getPropertyValue('--sw-test-marker').trim()")) === "42");
check("the records are all there and new ones can be made offline", (await ev("(async()=>{const r=window.__hyb.repo; await r.create('crosses',{code:'OFF-2',hybridizer:'me'}); return (await r.list('crosses')).map(c=>c.code).sort().join(',')})()")) === "OFF-1,OFF-2");
await goHash("#/sheet"); check("the spreadsheet opens offline", await until("document.querySelector('.sheet-scroll') !== null || document.getElementById('main').innerText.includes('Spreadsheet')"));
await goHash("#/settings"); check("Settings says the app is stored on this device", await until("document.getElementById('main').innerText.includes('The app is stored on this device')"), (await text()).slice(0, 600));
await goHash("#/"); await shot("60-offline-home");
await online();

// ---- keeping the official database on the device
await goHash("#/settings"); await until(`!!document.querySelector('${DBSEL}')`);
check("without the choice, no database copy is kept", (await ev("caches.has('hybridizer-data-v1')")) === false);
await ev(`(()=>{const s=document.querySelector('${DBSEL}'); s.value='data'; s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
check("choosing 'Keep it on this device' downloads it and says it is stored", await until("document.getElementById('main').innerText.includes('The official database is stored on this device.')", 60000), (await text()).slice(0, 900));
check("the data cache holds the marker and the database file", await ev("(async()=>{const c=await caches.open('hybridizer-data-v1'); const k=(await c.keys()).map(r=>new URL(r.url).pathname); return k.includes('/avancestry.sqlite') && k.some(p=>p.endsWith('offline-data-enabled'))})()"));
check("the choice is a saved device setting", (await ev("(async()=>(await window.__hyb.repo.getSettings()).ancestry_level)()")) === "data");
await ev("[...document.querySelectorAll('h2')].find(h=>h.textContent.includes('offline')).scrollIntoView()"); await sleep(300); await shot("61-offline-settings");
await offline();
await reload(); await home();
const found = await ev("(async()=>{const m=await import('./js/app/official.js'); const db=await m.loadOfficial(); return {n:db.search('baby pink').length, v:db.version}})()");
check("with no network the official database loads from the device and can be searched", found.n > 0 && !!found.v, JSON.stringify(found));
check("Home shows no error without a network", !(await text()).includes("Something went wrong"));
await online();

// ---- the safety valve and the kill switch
await goHash("#/settings"); await until("[...document.querySelectorAll('#main button')].some(b=>b.textContent.includes('Clear the offline copy'))");
await ev("(async()=>{await caches.open('hybridizer-shell-v0-old'); const c=await caches.open('hybridizer-shell-v1'); await c.put('/Hybridizer/__stale__', new Response('stale')); return 1})()");
await ev("window.confirm = () => true; [...document.querySelectorAll('#main button')].find(b=>b.textContent.includes('Clear the offline copy')).click()"); await sleep(1500);
await home();
check("Clear the offline copy removes the old stored files and starts afresh; the records stay", await until("(async()=>{const k=await caches.keys(); const c=await caches.open('hybridizer-shell-v1'); const stale=await c.match('/Hybridizer/__stale__'); return !stale && !k.includes('hybridizer-shell-v0-old')})()", 20000) && (await ev("(async()=>(await window.__hyb.repo.list('crosses')).length)()")) === 2);
await send("Page.navigate", { url: base + "?nosw=1" }); await home(); await sleep(1500);
check("?nosw=1 removes the worker and every stored copy, and the app still works", (await swInfo()).regs === 0 && (await ev("(async()=>(await caches.keys()).filter(k=>k.startsWith('hybridizer-')).length)()")) === 0, JSON.stringify(await swInfo()));
check("without the worker the records are still there", (await ev("(async()=>(await window.__hyb.repo.list('crosses')).length)()")) === 2);
await send("Page.navigate", { url: base }); await home();
check("opening the app normally registers the worker again", await until("(async()=>(await navigator.serviceWorker.getRegistrations()).length===1)()", 15000));

const real = problems.filter((p) => !/favicon|ERR_|Failed to load resource|net::|Failed to fetch|ServiceWorker/.test(p));
check("no console errors or policy violations", real.length === 0, real.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); server && server.close(); process.exit(0);
