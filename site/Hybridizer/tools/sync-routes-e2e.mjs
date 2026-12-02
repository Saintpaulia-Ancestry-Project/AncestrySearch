// The two new sync routes, with two browser tabs playing two devices (each with its own database):
//  1. the shared folder (the browser's private file system stands in for a Drive folder, because a real folder picker cannot be driven here)
//  2. the direct link with a QR code (a real WebRTC connection between the tabs; the camera is replaced by pasting the code, the share sheet by pasting the answer)
import { spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const port = "9397", base = "http://127.0.0.1:8765/Hybridizer/index.html";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-r-"));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, "--no-first-run", "--remote-allow-origins=*", "--window-size=1100,1000",
  "--disable-features=WebRtcHideLocalIpsWithMdns", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) { try { await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(200); } }
const problems = []; let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " " + extra)); if (!ok) fails++; };

async function openTab(label) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const w = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && w.has(d.id)) { w.get(d.id)(d); w.delete(d.id); }
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error") problems.push(label + " LOG " + d.params.entry.text + " " + (d.params.entry.url || ""));
    if (d.method === "Runtime.exceptionThrown") problems.push(label + " EXC " + JSON.stringify(d.params.exceptionDetails).slice(0, 400));
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") problems.push(label + " console.error " + d.params.args.map((a) => a.value || a.description).join(" ").slice(0, 300)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; w.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (e) => { const r = (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(label + ": " + JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result?.value; };
  const until = async (expr, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(150); } return false; };
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  await send("Browser.setDownloadBehavior", { behavior: "deny" });
  // a headless browser may lack the folder picker: the app only needs the function to exist (the folder itself is put in place by the test)
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "if (!window.showDirectoryPicker) window.showDirectoryPicker = async () => { throw new DOMException('no picker here', 'AbortError'); };" });
  const shot = async (name) => { await send("Page.bringToFront"); /* newer Edge cannot capture a background tab, and this script drives two */ const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(process.argv[2], name + ".png"), Buffer.from(r.result.data, "base64")); };
  const api = { label, send, ev, until, shot,
    async open(db, hash = "") { await send("Page.navigate", { url: `${base}?db=${db}&x=${Date.now()}${hash}` }); await sleep(300); await until("document.querySelector('h1')?.textContent==='Home'", 20000); },
    text: () => ev("document.getElementById('main')?.innerText || ''"),
    codes: () => ev("(async()=>(await window.__hyb.repo.list('crosses')).map(c=>c.code).sort().join(','))()"),
    click: (txt) => ev(`(()=>{const b=[...document.querySelectorAll('#main button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(txt)})&&!x.disabled); if(!b) return false; b.click(); return true})()`),
    setValue: (sel, v) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('input',{bubbles:true})); return true})()`),
    goHash: async (h) => { await ev(`location.hash=${JSON.stringify(h)}`); await sleep(500); } };
  return api;
}
const A = await openTab("A"), B = await openTab("B");
await A.open("syncA"); await B.open("syncB");
await A.ev(`(async()=>{await window.__hyb.repo.create('crosses',{code:'FROM-A',hybridizer:'a',seed_parent_name:'Typed A',pollen_parent_name:'Typed A2'}); return 1})()`);
await B.ev(`(async()=>{await window.__hyb.repo.create('crosses',{code:'FROM-B',hybridizer:'b',seed_parent_name:'Typed B',pollen_parent_name:'Typed B2'}); return 1})()`);

// =====================================================================  1. the shared folder
const putFolder = (T) => T.ev(`(async()=>{const root=await navigator.storage.getDirectory(); const d=await root.getDirectoryHandle('shared-sync',{create:true}); await window.__hyb.folder.saveHandle(d); return d.name})()`);
const listFolder = (T) => T.ev(`(async()=>{const root=await navigator.storage.getDirectory(); const d=await root.getDirectoryHandle('shared-sync',{create:true}); const n=[]; for await (const [name,h] of d.entries()) n.push(name); return n.sort().join(',')})()`);
await A.ev(`(async()=>{const root=await navigator.storage.getDirectory(); await root.removeEntry('shared-sync',{recursive:true}).catch(()=>{}); return 1})()`);
await A.open("syncA", "#/sync"); await B.open("syncB", "#/sync");
for (const T of [A, B]) check(`${T.label}: Sync shows the shared-folder section and asks to choose a folder`, await T.until("document.querySelector('.foldersec')?.innerText.includes('Choose a folder')"), await T.text());
await putFolder(A); await putFolder(B);
await A.open("syncA", "#/sync"); await B.open("syncB", "#/sync");
check("A: the remembered folder is shown after a reload", await A.until("document.querySelector('.foldersec')?.innerText.includes('Folder: shared-sync')"), await A.text());
check("A: the file name is stable per device (my-hybridizer-<8 characters>.zip)", /my-hybridizer-[0-9a-f]{8}\.zip/.test(await A.ev("document.querySelector('.foldersec').innerText")));
await A.click("Sync now");
check("A: with an empty folder it says no other device yet and offers to update its file", await A.until("document.querySelector('.foldersec')?.innerText.includes('No other device has put a file')") && await A.until("[...document.querySelectorAll('.foldersec button')].some(b=>b.textContent==='Update my file')"), await A.text());
await A.ev("[...document.querySelectorAll('.foldersec button')].find(b=>b.textContent==='Update my file').click()");
check("A: its file is written into the folder", await A.until("document.querySelector('.foldersec')?.innerText.includes('Your file was updated')") && /^my-hybridizer-[0-9a-f]{8}\.zip$/.test(await listFolder(A)), await listFolder(A));
await B.click("Sync now");
check("B: sees A's file and says what would change (1 change), nothing imported yet", await B.until("document.querySelector('.foldersec')?.innerText.includes('1 change to bring in')") && (await B.codes()) === "FROM-B", await B.text());
await B.ev("[...document.querySelectorAll('.foldersec button')].find(b=>b.textContent.startsWith('Import 1 change')).click()");
check("B: Import brings A's cross in and writes B's own file", await B.until("document.querySelector('.foldersec')?.innerText.includes('Your file was updated')") && (await B.codes()) === "FROM-A,FROM-B" && (await listFolder(B)).split(",").length === 2, `${await B.codes()} / ${await listFolder(B)}`);
await A.click("Sync now");
check("A: now sees B's file with one change", await A.until("document.querySelector('.foldersec')?.innerText.includes('1 change to bring in')"), await A.text());
await A.ev("[...document.querySelectorAll('.foldersec button')].find(b=>b.textContent.startsWith('Import 1 change')).click()");
check("A: after its import both devices have both crosses", await A.until("document.querySelector('.foldersec')?.innerText.includes('Your file was updated')") && (await A.codes()) === "FROM-A,FROM-B");
await B.click("Sync now");
check("B: a further sync finds everything already up to date", await B.until("document.querySelector('.foldersec')?.innerText.includes('already up to date')"), await B.text());
await A.ev("document.querySelector('.foldersec').scrollIntoView()"); await sleep(300); await A.shot("80-folder-sync");
// a file that is not a sync file, and a file that is damaged, are handled
await A.ev(`(async()=>{const root=await navigator.storage.getDirectory(); const d=await root.getDirectoryHandle('shared-sync'); for (const [n,c] of [['holiday-photo.jpg','x'],['my-hybridizer-deadbeef.zip','not a zip at all']]) { const f=await d.getFileHandle(n,{create:true}); const w=await f.createWritable(); await w.write(c); await w.close(); } return 1})()`);
await A.click("Sync now");
check("a damaged sync file is reported by name and left alone; other files in the folder are ignored", await A.until("document.querySelector('.foldersec')?.innerText.includes('my-hybridizer-deadbeef.zip')") && !(await A.text()).includes("holiday-photo"), await A.text());
await A.click("Forget this folder");
check("Forget this folder returns to the choose-a-folder state", await A.until("document.querySelector('.foldersec')?.innerText.includes('Choose a folder')"));

// =====================================================================  2. the direct link
await A.open("syncA", "#/sync"); await B.open("syncB", "#/sync");
await A.ev(`(async()=>{await window.__hyb.repo.create('crosses',{code:'LINK-A',hybridizer:'a'}); return 1})()`);
await B.ev(`(async()=>{await window.__hyb.repo.create('crosses',{code:'LINK-B',hybridizer:'b'}); return 1})()`);
check("both devices show the link section", await A.until("!!document.querySelector('.linksec')") && await B.until("!!document.querySelector('.linksec')"));
await A.click("Show a pairing code");
check("A shows a QR code and the same code as text", await A.until("!!document.querySelector('.qrcanvas') && document.querySelector('.link-code')?.value.startsWith('HYB1:')", 30000), await A.text());
const code = await A.ev("document.querySelector('.link-code').value");
check("the QR code can be read back and holds exactly that code", (await A.ev("(async()=>{const m=await import('./js/app/qr.js'); return await m.readQrFromCanvas(document.querySelector('.qrcanvas'))})()")) === code, `code ${code.length} chars`);
await A.ev("document.querySelector('.linksec').scrollIntoView()"); await sleep(300); await A.shot("81-link-qr");
await B.click("Scan the other device's code");
check("B asks for the code (camera or paste)", await B.until("!!document.querySelector('.link-paste')"));
await B.setValue(".link-paste", "garbage"); await B.click("Use this code");
check("a wrong code is refused with a message and nothing starts", await B.until("document.querySelector('.linksec .bad')?.textContent.includes('not a pairing code')"), await B.text());
await B.setValue(".link-paste", code); await B.click("Use this code");
check("B makes an answer", await B.until("document.querySelector('.link-answer-out')?.value.startsWith('HYB1:')", 30000), await B.text());
const answer = await B.ev("document.querySelector('.link-answer-out').value");
await A.setValue(".link-answer", "not an answer");
check("A refuses something that is not an answer", await A.until("document.querySelector('#link-state')?.textContent.includes('not a pairing code')"), await A.text());
await A.setValue(".link-answer", code);
check("A refuses its own offer pasted as the answer", await A.until("document.querySelector('#link-state')?.textContent.includes('first device')"), await A.ev("document.querySelector('#link-state')?.textContent"));
await A.setValue(".link-answer", answer);
check("A takes the answer and both devices show Linked with a check number", await A.until("document.querySelector('.checknum')", 40000) && await B.until("document.querySelector('.checknum')", 40000), (await A.text()).slice(-300));
const nA = await A.ev("document.querySelector('.checknum').textContent"), nB = await B.ev("document.querySelector('.checknum').textContent");
check("the check number is the same on both screens (six digits)", nA === nB && /^\d{3} \d{3}$/.test(nA), `${nA} / ${nB}`);
await A.ev("document.querySelector('.linksec').scrollIntoView()"); await sleep(300); await A.shot("82-link-verify");
await A.click("Yes, they match");
check("A waits for B to confirm; nothing has been sent or imported", await A.until("document.getElementById('link-wait')?.textContent.includes('Waiting for the other device to confirm')") && !(await B.text()).includes("A file arrived over the link") && (await B.codes()) === "FROM-A,FROM-B,LINK-B", await A.text());
await B.click("Yes, they match");
check("when both have confirmed, each device receives the other's file and shows the usual preview", await A.until("document.getElementById('main').innerText.includes('A file arrived over the link')", 60000) && await B.until("document.getElementById('main').innerText.includes('A file arrived over the link')", 60000), `${(await A.text()).slice(-400)}`);
check("the preview says one new cross on each side; nothing is imported by itself", await A.until("(()=>{const r=[...document.querySelectorAll('#main table.t tr')].find(x=>x.textContent.startsWith('Crosses')); return !!r && r.children[1].textContent==='1'})()") && await B.until("(()=>{const r=[...document.querySelectorAll('#main table.t tr')].find(x=>x.textContent.startsWith('Crosses')); return !!r && r.children[1].textContent==='1'})()") && (await A.codes()) === "FROM-A,FROM-B,LINK-A" && (await B.codes()) === "FROM-A,FROM-B,LINK-B", `${await A.codes()} | ${await B.codes()}`);
await A.click("Import"); await B.click("Import");
check("after Import both devices hold LINK-A and LINK-B", await A.until("(async()=>(await window.__hyb.repo.list('crosses')).some(c=>c.code==='LINK-B'))()") && await B.until("(async()=>(await window.__hyb.repo.list('crosses')).some(c=>c.code==='LINK-A'))()") && (await A.codes()) === (await B.codes()), `${await A.codes()} | ${await B.codes()}`);
await A.ev("document.querySelector('.linksec').scrollIntoView()"); await sleep(300); await A.shot("83-link-done");

const real = problems.filter((p) => !/favicon/.test(p));
check("no console errors or security-policy violations on either device", real.length === 0, real.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); process.exit(0);
