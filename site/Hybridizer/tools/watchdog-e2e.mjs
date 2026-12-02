import { spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const port = "9398", base = "http://127.0.0.1:8765/Hybridizer/index.html?db=watchdog";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-w-"));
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
const text = () => ev("(document.getElementById('main')||document.body).innerText");
const block = (on) => send("Network.setBlockedURLs", { urls: on ? ["*js/app/main.js*"] : [] });
const clickBtn = (label) => ev(`(()=>{const b=[...document.querySelectorAll('#boot-watchdog button')].find(x=>x.textContent.startsWith(${JSON.stringify(label)})); if(!b) return false; b.click(); return true})()`);

// 1. a normal start never shows the notice, not even after the delay
await send("Page.navigate", { url: base });
check("a normal start reaches Home", await until("document.querySelector('h1')?.textContent==='Home'"));
await sleep(9500);
check("a normal start never shows the 'has not started' notice", !(await ev("!!document.getElementById('boot-watchdog')")), await text());

// 2. the app's startup file cannot be loaded: after the delay the notice and both buttons appear, with the technical reason
await block(true);
await send("Page.navigate", { url: base + "&x=2" });
await sleep(2000);
check("before the delay the page just says Loading", (await text()).includes("Loading") && !(await ev("!!document.getElementById('boot-watchdog')")));
check("after the delay the notice appears (it did not start)", await until("!!document.getElementById('boot-watchdog')", 12000), await text());
const body = await text();
check("it explains, names both ways out and says the records are safe", body.includes("The app has not started") && body.includes("Fetch fresh files and reload") && body.includes("Remove the saved copy of the app and reload") && body.includes("not touched") && body.includes("Ctrl+Shift+R"), body);
check("it shows the technical reason (the file that did not load)", body.includes("Technical detail") && body.includes("main.js"), body);
await shot("90-watchdog-notice");

// 3. the fix works: with the file reachable again, 'Fetch fresh files and reload' brings the app up and the notice is gone
await block(false);
check("the fresh-files button is there and clicks", await clickBtn("Fetch fresh files"));
check("then the app starts", await until("document.querySelector('h1')?.textContent==='Home'", 20000), await text());
check("and the notice is gone", !(await ev("!!document.getElementById('boot-watchdog')")));

// 4. the second way out: remove the saved copy (no app code needed), then the app starts
await block(true);
await send("Page.navigate", { url: base + "&x=3" });
await until("!!document.getElementById('boot-watchdog')", 12000);
await block(false);
check("the remove-copy button clicks", await clickBtn("Remove the saved copy"));
check("then the app starts again", await until("document.querySelector('h1')?.textContent==='Home'", 20000), await text());

console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); process.exit(0);
