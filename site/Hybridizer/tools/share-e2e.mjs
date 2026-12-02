// Web Share Target: a file posted to the app's share address is kept by the service worker and offered on the Sync page (never imported by itself).
// The phone's Share menu is simulated by a helper page (outside the app, so the app's own security policy does not apply to it) that posts a real multipart form.
import { spawn } from "node:child_process"; import http from "node:http"; import { createReadStream, statSync, cpSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { extname, resolve, dirname, join } from "node:path"; import { fileURLToPath } from "node:url"; import { tmpdir } from "node:os";
const port = "9396", WEB = 8791, ORIGIN = `http://127.0.0.1:${WEB}`, base = `${ORIGIN}/Hybridizer/index.html`;
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-sh-"));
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

// ---- a Pages-like server on a COPY of the site, plus the helper page that plays the part of the Share menu
const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = mkdtempSync(join(tmpdir(), "site-share-"));
cpSync(join(SITE, "Hybridizer"), join(ROOT, "Hybridizer"), { recursive: true, filter: (p) => !/[\\/](tools|test)([\\/]|$)/.test(p) });
cpSync(join(SITE, "vendor"), join(ROOT, "vendor"), { recursive: true });
for (const f of ["avancestry.sqlite", "avancestry-old.sqlite"]) cpSync(join(SITE, f), join(ROOT, f));
writeFileSync(join(ROOT, "helper.html"), `<!doctype html><meta charset="utf-8"><title>helper</title>
<form id="f" method="post" action="/Hybridizer/share-target" enctype="multipart/form-data"><input type="file" name="file" id="file"></form>
<script>
  const f = document.getElementById("f");
  window.shareWith = (kind) => {
    const input = document.getElementById("file");
    if (kind === "zip") {
      const bin = atob(localStorage.getItem("__zip")), bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const dt = new DataTransfer(); dt.items.add(new File([bytes], localStorage.getItem("__zipname"), { type: "text/plain" })); input.files = dt.files;
    }
    f.submit();
  };
</script>`);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".ico": "image/x-icon", ".wasm": "application/wasm" };
const makeServer = () => http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  const f = join(ROOT, p);
  if (req.method === "POST") { res.writeHead(404); return res.end("the share must be answered by the service worker"); }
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

const home = () => until("document.querySelector('h1')?.textContent==='Home'", 20000);
const text = () => ev("document.getElementById('main')?.innerText || ''");
const crossCodes = () => ev("(async()=>(await window.__hyb.repo.list('crosses')).map(c=>c.code).sort().join(','))()");
const controlled = () => until("(async()=>{await navigator.serviceWorker.ready; return !!navigator.serviceWorker.controller})()", 20000);
const share = async (kind) => { await send("Page.navigate", { url: ORIGIN + "/helper.html" }); await until("typeof window.shareWith === 'function'"); await ev(`setTimeout(() => window.shareWith(${JSON.stringify(kind)}), 50); 1`); };

// ---- the SENDER: another database in the same browser makes a sync file (named like the app's Share button names it: .zip.txt)
await send("Page.navigate", { url: base + "?db=sender" }); await home();
const made = await ev(`(async()=>{const r=window.__hyb.repo; await r.create('crosses',{code:'SHR-1',hybridizer:'me',seed_parent_name:'Typed A',pollen_parent_name:'Typed B'});
  const m=await import('./js/sync/export.js'); const o=await m.exportSync(r,{mode:'full',photos:'none',passphrase:null,peerDeviceId:null});
  const bytes=new Uint8Array(await o.blob.arrayBuffer()); let s=''; for(const b of bytes) s+=String.fromCharCode(b);
  localStorage.setItem('__zip', btoa(s)); localStorage.setItem('__zipname', o.name+'.txt'); return {name:o.name, size:bytes.length}})()`);
check("the sender made a sync file", made.size > 200, JSON.stringify(made));

// ---- the RECEIVER: the app's normal database, installed (worker active and in control)
await send("Page.navigate", { url: base }); await home();
await send("Page.reload"); await home();
check("the worker is active and controls the page (as in an installed app)", await controlled());
check("the manifest declares the share target (POST, multipart, a file; zip and text types)", await ev(`fetch('manifest.webmanifest').then(r=>r.json()).then(m=>m.share_target.method==='POST' && m.share_target.enctype==='multipart/form-data' && m.share_target.params.files[0].accept.includes('text/plain') && m.share_target.params.files[0].accept.includes('application/zip'))`));
check("the receiving device has no crosses yet", (await crossCodes()) === "");

// ---- the Share menu hands the file over
await share("zip");
check("the app opens on the Sync page and says a file was shared, with its name", await until("document.getElementById('main')?.innerText.includes('A file was shared to this app')", 20000), await text());
check("it says nothing has been imported yet", (await text()).includes("Nothing has been imported yet"));
check("the usual preview is shown: one new cross", await until("(()=>{const rows=[...document.querySelectorAll('#main table.t tr')]; const c=rows.find(r=>r.textContent.startsWith('Crosses')); return !!c && c.children[1].textContent==='1'})()"), await text());
check("nothing was imported by itself", (await crossCodes()) === "");
check("the address no longer carries the share marker", (await ev("location.hash")) === "#/sync", await ev("location.hash"));
await shot("70-shared-file");
await ev("[...document.querySelectorAll('#main button')].find(b=>b.textContent.startsWith('Import')).click()");
check("choosing Import brings the cross in", await until("(async()=>(await window.__hyb.repo.list('crosses')).length===1)()") && (await crossCodes()) === "SHR-1" && (await text()).includes("Done:"), await text());
await send("Page.reload"); await home(); await ev("location.hash = '#/sync'"); await sleep(500);
check("a reload does not offer the file again", !(await text()).includes("A file was shared to this app"));

// ---- shared with nothing in it, and shared while offline
await share("empty");
check("a share without a file says so and imports nothing", await until("document.getElementById('main')?.innerText.includes('Nothing usable arrived through Share')", 20000), await text());
await send("Page.navigate", { url: ORIGIN + "/helper.html" }); await until("typeof window.shareWith === 'function'");
await offline();
await ev("setTimeout(() => window.shareWith('zip'), 50); 1");
check("with NO network the worker still receives the file and the app opens from its stored copy", await until("document.getElementById('main')?.innerText.includes('A file was shared to this app')", 25000), await text());
check("offline preview: this device already has everything in it", await until("document.getElementById('main')?.innerText.includes('Nothing to import')"), await text());
await online();

const real = problems.filter((p) => !/favicon|ERR_|Failed to load resource|net::|Failed to fetch|ServiceWorker/.test(p));
check("no console errors or policy violations", real.length === 0, real.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); server && server.close(); process.exit(0);
