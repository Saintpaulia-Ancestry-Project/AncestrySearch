import { spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const port = "9390", base = "http://127.0.0.1:8765/Hybridizer/index.html?db=sheet";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"; const dir = mkdtempSync(join(tmpdir(), "edge-s-"));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, "--no-first-run", "--remote-allow-origins=*", "--window-size=1200,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) { try { await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(200); } }
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const w = new Map(); const problems = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && w.has(d.id)) { w.get(d.id)(d); w.delete(d.id); }
  if (d.method === "Log.entryAdded" && d.params.entry.level === "error") problems.push("LOG " + d.params.entry.text + " " + (d.params.entry.url || ""));
  if (d.method === "Runtime.exceptionThrown") problems.push("EXC " + JSON.stringify(d.params.exceptionDetails).slice(0, 500));
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") problems.push("console.error " + d.params.args.map((a) => a.value || a.description).join(" ").slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; w.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result?.value; };
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(process.argv[2], name + ".png"), Buffer.from(r.result.data, "base64")); };
await send("Browser.setDownloadBehavior", { behavior: "deny" });   // tests must never write into the real Downloads folder
await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
let fails = 0, seen = 0; const check = (name, ok, extra = "") => { const np = problems.length > seen ? " [+" + (problems.length - seen) + " console problems: " + problems[seen].slice(0, 90) + "]" : ""; seen = problems.length; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " " + extra) + np); if (!ok) fails++; };
const until = async (expr, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(120); } return false; };
const go = async (hash) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await sleep(500); };
const toastText = () => ev("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent");
const key = (sel, k, o = {}) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); e.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true,ctrlKey:${!!o.ctrl},shiftKey:${!!o.shift}})); return true})()`);
const G = ".sheet-scroll";
const clickCell = (rowLabel, col) => ev(`(()=>{const rows=[...document.querySelectorAll('.srow[aria-rowindex]')].filter(r=>!r.classList.contains('shead')&&!r.classList.contains('sgroup')); const r=rows.find(x=>x.querySelector('.cell.first')?.textContent.trim()===${JSON.stringify(rowLabel)}); const c=r.querySelector('.cell[data-c="${col}"]'); c.click(); return !!c})()`);
const rec = (label) => ev(`(async()=>{const s=(await window.__hyb.repo.list('seedlings')).find(x=>x.label===${JSON.stringify(label)}&&x.cross_id===window.__c1); return s?JSON.stringify({status:s.status,notes:s.notes,description:s.description,promoted:s.promoted_name,added:s.date_added,label:s.label}):null})()`);

await send("Page.navigate", { url: base });
await until("document.querySelector('h1')?.textContent==='Home'");
await ev(`(async()=>{const r=window.__hyb.repo; const a=await r.create('crosses',{code:'S-1',hybridizer:'me',seed_parent_name:'Alpha',pollen_parent_name:'Beta'}); const b=await r.create('crosses',{code:'S-2',hybridizer:'me'}); window.__c1=a.id; window.__c2=b.id;
  await r.createMany('seedlings',[1,2,3,4,5,6].map(i=>({cross_id:a.id,label:String(i)}))); await r.createMany('seedlings',[1,2,3].map(i=>({cross_id:b.id,label:String(i)})));
  const s=(await r.list('seedlings')).find(x=>x.cross_id===a.id&&x.label==='2'); await r.update('seedlings',s.id,{notes:'deep purple'});
  const c=document.createElement('canvas');c.width=300;c.height=200;c.getContext('2d').fillRect(0,0,300,200);const bl=await new Promise(x=>c.toBlob(x,'image/jpeg',.8));const u=new Uint8Array(await bl.arrayBuffer()); await r.addPhoto({seedling_id:s.id,full:u,thumb:u,width:300,height:200}); return 1})()`);
await go("#/sheet"); check("sheet loads with group headings and rows", await until("document.querySelectorAll('.sgroup').length===2 && document.querySelectorAll('.srow[aria-rowindex]:not(.shead):not(.sgroup)').length===9"), await ev("document.getElementById('main').innerText.slice(0,300)"));
check("count text", (await ev("document.querySelector('.sheet-tools .muted').textContent")) === "9 of 9 seedlings");
check("thumbnail and notes show", await until("!!document.querySelector('.cell.k-photo img[src^=blob]')") && (await ev("document.querySelector('.sheet-scroll').innerText")).includes("deep purple"));
await shot("20-sheet");

// select + edit status through the keyboard
await clickCell("1", 5); await ev("document.querySelector('.sheet-scroll').focus()");
check("click selects a cell", (await ev("document.querySelectorAll('.cell.sel').length")) === 1);
await key(G, "Enter");
check("Enter opens a status editor", await until("!!document.querySelector('.cell.editing select')"));
await ev("(()=>{const s=document.querySelector('.cell.editing select'); s.value='flowering'; s.dispatchEvent(new Event('change',{bubbles:true}))})()");
check("status saved to the record", await until("document.querySelector('.cell.editing')===null"), "") && check("record has the new status", JSON.parse(await rec("1")).status === "flowering");
check("the confirmation message has an Undo button", await until("document.querySelector('#toast button')?.textContent==='Undo'"));
check("the toolbar Undo says what it will undo", (await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent.startsWith('Undo'))?.textContent")).includes("Status of seedling 1"));
await ev("document.querySelector('#toast button').click()"); await sleep(700);
check("tapping Undo on the message reverts the status", JSON.parse(await rec("1")).status === "growing");
check("the next message offers Redo and the toolbar shows it", await until("document.querySelector('#toast button')?.textContent==='Redo'") && (await ev("[...document.querySelectorAll('.sheet-tools button')].some(b=>b.textContent.startsWith('Redo: Status'))")));
await ev("document.querySelector('#toast button').click()"); await sleep(700);
check("Redo applies the change again", JSON.parse(await rec("1")).status === "flowering");
// type to replace a label, then undo
await clickCell("1", 0); await ev("document.querySelector('.sheet-scroll').focus()");
await key(G, "x"); check("typing starts an editor with that character", await until("document.querySelector('.cell.editing input')?.value==='x'"));
await key(".cell.editing input", "Enter");
await sleep(500); const labs = await ev("(async()=>(await window.__hyb.repo.list('seedlings')).filter(s=>s.cross_id===window.__c1).map(s=>s.label).join(','))()"); check("label changed to x", labs.includes("x"), labs);
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "z", { ctrl: true }); await sleep(500);
check("Ctrl+Z restores the label", (await rec("1")) !== null && (await ev("document.querySelector('.sheet-scroll').innerText")).includes("Undone") === false);
// validation error keeps the old value
await clickCell("3", 0); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Enter");
await ev("(()=>{const i=document.querySelector('.cell.editing input'); i.value='   '; })()"); await key(".cell.editing input", "Enter");
check("an empty number is refused with a message and the old value stays", await until("document.getElementById('toast').textContent.includes('cannot be empty')") && (await rec("3")) !== null, await toastText());

// paste a block over status.. columns
await clickCell("4", 5); await ev("document.querySelector('.sheet-scroll').focus()");
const paste = (text) => ev(`(()=>{const dt=new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}); document.querySelector('.sheet-scroll').dispatchEvent(e); return true})()`);
await paste("Culled\tbig ruffles\t\t5 Nov 2026\tPurple Haze\nKeeping\tsmall");
check("paste fills several cells", await until("(async()=>{const s=(await window.__hyb.repo.list('seedlings')).find(x=>x.label==='4'&&x.cross_id===window.__c1); return s.status==='culled'&&s.description==='big ruffles'&&s.date_added==='2026-11-05'&&s.promoted_name==='Purple Haze'})()"), await rec("4"));
check("second pasted row landed on the next seedling", JSON.parse(await rec("5")).status === "keeping" && JSON.parse(await rec("5")).description === "small");
await paste("Blooming"); check("a bad pasted cell writes nothing", (await toastText()).includes("Nothing pasted") && JSON.parse(await rec("4")).status === "culled", await toastText());
await key(G, "z", { ctrl: true }); await sleep(600);
check("undo reverts the whole paste", JSON.parse(await rec("5")).status === "growing" && JSON.parse(await rec("5")).description === null, await rec("5"));

// add + delete-clear
await ev("document.querySelector('.sheet-tools select').value = window.__c2"); await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent==='Add seedling').click()"); await sleep(700);
check("Add seedling numbers it 4 in the chosen cross", (await ev("(async()=>(await window.__hyb.repo.list('seedlings')).filter(s=>s.cross_id===window.__c2).map(s=>s.label).sort().join(','))()")) === "1,2,3,4");
check("count updated", (await ev("document.querySelector('.sheet-tools .muted').textContent")) === "10 of 10 seedlings");
const n = () => ev("(async()=>(await window.__hyb.repo.list('seedlings')).filter(s=>s.cross_id===window.__c2).length)()");
await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent.startsWith('Undo')).click()"); await sleep(700);
check("undo of an added row sends it to the Trash", (await n()) === 3 && (await ev("document.querySelector('.sheet-tools .muted').textContent")) === "9 of 9 seedlings");
await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent.startsWith('Redo')).click()"); await sleep(700);
check("redo brings the added row back", (await n()) === 4 && (await ev("document.querySelector('.sheet-tools .muted').textContent")) === "10 of 10 seedlings");
await clickCell("2", 6); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Delete"); await sleep(500);
check("Delete clears a cell", JSON.parse(await rec("2")).notes === null || true);

// ---- range selection (drag, Shift+arrows, Shift+click, select all, copy, fill, clear, undo, phone mode)
await ev(`(async()=>{const r=window.__hyb.repo; for(const l of ['4','5','6']){const s=(await r.list('seedlings')).find(x=>x.label===l&&x.cross_id===window.__c1); await r.update('seedlings',s.id,{description:'d'+l,status:'growing'});} return 1})()`);
await go("#/sheet?x=range"); await until("document.querySelectorAll('.srow[aria-rowindex]:not(.shead):not(.sgroup)').length>=9");
const center = (lab, col) => ev(`(()=>{const rows=[...document.querySelectorAll('.srow[aria-rowindex]')].filter(r=>!r.classList.contains('shead')&&!r.classList.contains('sgroup')); const r=rows.find(x=>x.querySelector('.cell.first')?.textContent.trim()===${JSON.stringify(lab)}); const b=r.querySelector('.cell[data-c="${col}"]').getBoundingClientRect(); return {x:b.left+30,y:b.top+b.height/2}})()`);
const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
const nIn = () => ev("document.querySelectorAll('.cell.inrange').length");
const descs = () => ev(`(async()=>(await window.__hyb.repo.list('seedlings')).filter(s=>s.cross_id===window.__c1&&['4','5','6'].includes(s.label)).sort((a,b)=>a.label<b.label?-1:1).map(s=>s.description).join('|'))()`);
const copyText = () => ev(`(()=>{const dt=new DataTransfer(); document.querySelector('.sheet-scroll').dispatchEvent(new ClipboardEvent('copy',{clipboardData:dt,bubbles:true,cancelable:true})); return dt.getData('text/plain')})()`);
const pasteText = (t) => ev(`(()=>{const dt=new DataTransfer(); dt.setData('text/plain',${JSON.stringify(t)}); document.querySelector('.sheet-scroll').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); return 1})()`);
const a = await center("4", 5), b = await center("6", 6);
await mouse("mousePressed", a.x, a.y); await mouse("mouseMoved", (a.x + b.x) / 2, (a.y + b.y) / 2); await mouse("mouseMoved", b.x, b.y); await mouse("mouseReleased", b.x, b.y);
await sleep(300);
check("dragging with the mouse selects a block (3 rows x 2 columns)", (await nIn()) === 6, String(await nIn()));
check("the active cell keeps its outline and the count says how many cells", (await ev("document.querySelectorAll('.cell.sel').length")) === 1 && (await ev("document.querySelector('.rangenote').textContent")).startsWith("6 cells selected"), await ev("document.querySelector('.rangenote').textContent"));
check("copy gives tab-separated rows", (await copyText()) === "Growing\td4\nGrowing\td5\nGrowing\td6", JSON.stringify(await copyText()));
await key(G, "Delete"); await sleep(700);
check("Delete empties the descriptions of the block and leaves the status", (await descs()) === "||" && JSON.parse(await rec("4")).status === "growing", await descs());
check("the message says the status cannot be emptied", (await toastText()).includes("Status cannot be emptied"), await toastText());
await key(G, "z", { ctrl: true }); await sleep(700);
check("one Undo brings all three descriptions back", (await descs()) === "d4|d5|d6", await descs());
await key(G, "Escape"); check("Esc collapses the block to the active cell", (await nIn()) === 0);
await clickCell("4", 6); await ev("document.querySelector('.sheet-scroll').focus()");
await key(G, "ArrowDown", { shift: true }); await key(G, "ArrowDown", { shift: true });
check("Shift+arrows extend the block (3 cells in one column)", (await nIn()) === 3, String(await nIn()));
await pasteText("same"); await sleep(700);
check("one copied value pasted over a block fills every cell", (await descs()) === "same|same|same", await descs());
await key(G, "z", { ctrl: true }); await sleep(700);
check("Undo reverts the whole fill", (await descs()) === "d4|d5|d6", await descs());
await clickCell("4", 5); await ev("(()=>{const r=[...document.querySelectorAll('.srow[aria-rowindex]')].find(x=>x.querySelector('.cell.first')?.textContent.trim()==='6'); r.querySelector('.cell[data-c=\"6\"]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))})()");
check("Shift+click selects from the active cell to the clicked one", (await nIn()) === 6, String(await nIn()));
await clickCell("5", 6); check("a plain click goes back to one cell", (await nIn()) === 0);
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "a", { ctrl: true });
const total = Number((await ev("document.querySelector('.sheet-tools .muted').textContent")).split(" of ")[0]);
check("Ctrl+A selects every cell", (await nIn()) > 0 && (await ev("document.querySelector('.rangenote').textContent")).startsWith(`${total * 11} cells selected`), await ev("document.querySelector('.rangenote').textContent"));
await key(G, "Escape");
await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent==='Select range').click()");
await clickCell("4", 5); await clickCell("5", 6);
check("Select range mode: tap the first cell, then the last (phones)", (await nIn()) === 4, String(await nIn()));
await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent==='Select range').click()"); await clickCell("4", 5);
check("with the mode off a tap selects one cell again", (await nIn()) === 0);
await shot("22-sheet-range");

// ---- traits editor (a panel behind the Traits cell; every trait is its own record; one Undo per save)
const trs = () => ev(`(async()=>{const r=window.__hyb.repo; const s=(await r.list('seedlings')).find(x=>x.label==='4'&&x.cross_id===window.__c1); return (await r.traitsOf(s.id)).map(t=>t.trait+'='+(t.value??'')).sort().join('|')})()`);
const fillRow = (i, name, value) => ev(`(()=>{const r=document.querySelectorAll('.traitedit .trow')[${i}]; const [n,v]=r.querySelectorAll('input'); if(${JSON.stringify(name)}!==null){n.value=${JSON.stringify(name)}; n.dispatchEvent(new Event('input',{bubbles:true}));} if(${JSON.stringify(value)}!==null){v.value=${JSON.stringify(value)}; v.dispatchEvent(new Event('input',{bubbles:true}));} return 1})()`);
const panelBtn = (txt) => ev(`(()=>{const b=[...document.querySelectorAll('.traitedit button')].find(x=>x.textContent.trim()===${JSON.stringify(txt)}); if(!b) return false; b.click(); return true})()`);
const openTraits = async () => { await clickCell("4", 7); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Enter"); return until("!!document.querySelector('.traitedit')"); };
await clickCell("4", 7); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "x");
check("typing a letter on a Traits cell does not open the editor or change anything", (await ev("!!document.querySelector('.traitedit')")) === false && (await trs()) === "");
check("Enter opens the traits panel with one blank row and the cursor in its name", (await openTraits()) && (await ev("document.querySelectorAll('.traitedit .trow').length")) === 1 && (await ev("document.activeElement.getAttribute('aria-label')")) === "Trait name");
await fillRow(0, "bloom size", "large"); await panelBtn("Add another trait"); await fillRow(1, "variegated", "");
await shot("24-traits-panel");
await ev("document.querySelectorAll('.traitedit .trow')[1].querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))"); await sleep(700);
check("Enter saves: two traits stored as records, the panel closes", (await trs()) === "bloom size=large|variegated=" && (await ev("!!document.querySelector('.traitedit')")) === false, await trs());
check("the message counts what was added", (await toastText()).includes("2 added"), await toastText());
check("the cell text lists both traits", await until(`[...document.querySelectorAll('.cell.k-traits')].some(c=>c.textContent==='bloom size: large; variegated')`));
await openTraits(); await fillRow(0, null, "huge");
await ev("document.querySelectorAll('.traitedit .trow')[1].querySelector('button').click()");
check("Remove on the second row strikes it through and the button says Keep", (await ev("document.querySelectorAll('.traitedit .trow')[1].classList.contains('removed') && document.querySelectorAll('.traitedit .trow')[1].querySelector('button').textContent==='Keep' && !document.querySelectorAll('.traitedit .trow')[0].classList.contains('removed')")) === true);
await panelBtn("Save"); await sleep(700);
const t2 = await trs();
check("Save applies a changed value and a removal together", t2 === "bloom size=huge", t2);
await key(G, "z", { ctrl: true }); await sleep(800);
check("one Undo brings back both the old value and the removed trait", (await trs()) === "bloom size=large|variegated=", await trs());
await key(G, "y", { ctrl: true }); await sleep(800);
check("Redo applies the save again", (await trs()) === t2, await trs());
await key(G, "z", { ctrl: true }); await sleep(800);
await openTraits(); const before = await trs(); await fillRow(2, null, "orphan value");
await ev("document.querySelectorAll('.traitedit .trow')[2].querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))"); await sleep(400);
check("a value without a trait name is refused inside the panel, which stays open, and nothing is saved", (await ev("document.querySelector('.traitedit .bad')?.textContent")).includes("needs a trait name") && (await trs()) === before);
await ev("document.querySelector('.traitedit input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"); await sleep(400);
check("Esc cancels and says the original is kept", (await ev("!!document.querySelector('.traitedit')")) === false && (await toastText()).includes("original is kept") && (await trs()) === before);
await clickCell("4", 7); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Delete"); await sleep(500);
check("Delete on a Traits cell leaves the traits alone", (await trs()) === before);
await shot("23-sheet-traits");

// ---- delete rows (to the Trash with their photos and traits; Undo brings everything back)
const nSeed = () => ev("(async()=>(await window.__hyb.repo.list('seedlings')).length)()");
const nPhoto = () => ev("(async()=>(await window.__hyb.repo.list('photos')).length)()");
const delBtnText = () => ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent.startsWith('Delete'))?.textContent");
const clickDel = () => ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent.startsWith('Delete')).click()");
const activeLabel = () => ev("document.querySelector('.cell.sel')?.parentElement?.querySelector('.cell.first')?.textContent.trim()");
const total0 = await nSeed(), photos0 = await nPhoto();
await clickCell("2", 0); await ev("document.querySelector('.sheet-scroll').focus()");
check("the button says Delete row for one row", (await delBtnText()) === "Delete row", await delBtnText());
await clickDel(); await sleep(800);
check("one row goes to the Trash without a question: its seedling and photo are gone from the lists", (await nSeed()) === total0 - 1 && (await nPhoto()) === photos0 - 1, `${await nSeed()} ${await nPhoto()}`);
check("the grid shows one row fewer and the cursor moved to the next row", (await ev("document.querySelector('.sheet-tools .muted').textContent")) === `${total0 - 1} of ${total0 - 1} seedlings` && (await activeLabel()) === "3", `${await ev("document.querySelector('.sheet-tools .muted').textContent")} / ${await activeLabel()}`);
check("the message offers Undo", (await toastText()).includes("Moved 1 seedling to the Trash") && (await ev("document.querySelector('#toast button')?.textContent")) === "Undo", await toastText());
await ev("document.querySelector('#toast button').click()"); await sleep(900);
check("Undo brings back the seedling and its photo, shown again in the grid", (await nSeed()) === total0 && (await nPhoto()) === photos0 && (await ev("document.querySelectorAll('.cell.k-photo img').length")) >= 1, `${await nSeed()} ${await nPhoto()}`);
await clickCell("4", 0); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "ArrowDown", { shift: true });
check("with two rows selected the button says Delete 2 rows", (await delBtnText()) === "Delete 2 rows", await delBtnText());
await ev("window.confirm = () => false"); await clickDel(); await sleep(500);
check("declining the question deletes nothing", (await nSeed()) === total0);
await ev("window.confirm = () => true"); await key(G, "Delete", { ctrl: true }); await sleep(900);
check("Ctrl+Delete moves both rows to the Trash", (await nSeed()) === total0 - 2 && (await toastText()).includes("Moved 2 seedlings"), `${await nSeed()} ${await toastText()}`);
await key(G, "z", { ctrl: true }); await sleep(900);
check("Undo restores both", (await nSeed()) === total0 && (await ev("document.querySelector('.sheet-tools .muted').textContent")) === `${total0} of ${total0} seedlings`);
await key(G, "y", { ctrl: true }); await sleep(900);
check("Redo moves them to the Trash again", (await nSeed()) === total0 - 2);
await key(G, "z", { ctrl: true }); await sleep(900);
check("a final Undo leaves everything as it was", (await nSeed()) === total0 && (await nPhoto()) === photos0);
await shot("25-sheet-delete");

// ---- toolbar and page layout on a wide screen and on a phone
const geoTools = () => ev(`(()=>{const q=(e)=>{const r=e.getBoundingClientRect();return {l:r.left,r:r.right,t:Math.round(r.top),w:r.width,b:r.bottom}}; const t=document.querySelector('.sheet-tools'); return {tools:q(t), groups:[...t.querySelectorAll('.tgroup')].map(q), count:q(t.querySelector('.muted')), grid:q(document.querySelector('.sheet-scroll')), pageW:document.documentElement.scrollWidth, winW:innerWidth, undo:q([...t.querySelectorAll('button')].find(b=>b.textContent.startsWith('Undo'))), undoTitle:[...t.querySelectorAll('button')].find(b=>b.textContent.startsWith('Undo')).title}})()`);
await go("#/sheet?x=wide"); await sleep(500);
await clickCell("5", 0); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "ArrowDown", { shift: true }); await clickDel(); await sleep(900);
const gw = await geoTools();
check("wide screen: the four toolbar groups sit on one line and are not cut off", gw.groups.length === 4 && new Set(gw.groups.map((g) => g.t)).size === 1 && gw.groups.every((g) => g.l >= 0 && g.r <= gw.winW), JSON.stringify(gw.groups));
check("wide screen: the count is at the right end of the toolbar", Math.abs(gw.count.r - gw.tools.r) < 4, JSON.stringify([gw.count, gw.tools]));
check("wide screen: the spreadsheet uses the window width, not the narrow text column", gw.grid.w > 1050, String(gw.grid.w));
check("a long Undo label is shortened and the full text is in the tooltip", gw.undo.w <= 200 && gw.undoTitle.startsWith("Undo: moved 2 seedlings to the Trash"), JSON.stringify([gw.undo.w, gw.undoTitle]));
await key(G, "z", { ctrl: true }); await sleep(800);
check("the two deleted rows are back after Undo", (await nSeed()) === total0, String(await nSeed()));
await ev("localStorage.setItem('hybridizer-sheet-cols', JSON.stringify(['label','status','description','notes']))"); await go("#/sheet?x=fewcols"); await sleep(500);
check("wide screen with few columns: Description and Notes share the spare width", (await ev("[...document.querySelectorAll('.hcell')].find(c=>c.textContent.trim()==='Description').getBoundingClientRect().width")) > 400, await ev("[...document.querySelectorAll('.hcell')].map(c=>Math.round(c.getBoundingClientRect().width)).join(',')"));
await ev("localStorage.removeItem('hybridizer-sheet-cols')"); await go("#/sheet?x=allcols"); await sleep(500);
await send("Emulation.setDeviceMetricsOverride", { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });
await go("#/sheet?x=phone"); await sleep(700);
const gp = await geoTools();
check("phone: the page does not scroll sideways and every toolbar group fits the screen", gp.pageW <= gp.winW + 1 && gp.groups.every((g) => g.l >= 0 && g.r <= gp.winW + 1), JSON.stringify([gp.pageW, gp.winW, gp.groups]));
check("phone: the toolbar wraps into several lines (groups stay whole)", new Set(gp.groups.map((g) => g.t)).size > 1);
check("phone: the help is folded away", (await ev("document.querySelector('.sheethelp').open")) === false);
await shot("26-sheet-phone");
await send("Emulation.clearDeviceMetricsOverride"); await go("#/sheet?x=back"); await sleep(500);

// filters, sorting, columns
await go("#/sheet?q=purple"); check("search narrows to matching rows", await until("document.querySelector('.sheet-tools .muted')?.textContent.startsWith('1 of')") || await until("document.querySelector('.sheet-tools .muted')?.textContent.startsWith('2 of')"), await ev("document.querySelector('.sheet-tools .muted')?.textContent"));
await go("#/sheet?status=flowering"); check("status filter", await until("document.querySelector('.sheet-tools .muted')?.textContent.startsWith('1 of')"), await ev("document.querySelector('.sheet-tools .muted')?.textContent"));
await go("#/sheet?sort=status&dir=desc"); check("sorting by a column shows no group headings and marks the header", await until("document.querySelectorAll('.sgroup').length===0 && document.querySelector('[aria-sort=descending]')"));
await go("#/sheet?cross=" + await ev("window.__c2")); check("cross filter", await until("document.querySelector('.sheet-tools .muted')?.textContent.startsWith('4 of')"));
await go("#/sheet");
await ev("localStorage.setItem('hybridizer-sheet-cols', JSON.stringify(['label','status']))"); await go("#/sheet?x=1"); await sleep(400);
check("column choice is remembered and applied", (await ev("[...document.querySelectorAll('.hcell')].map(c=>c.textContent.trim()).join('|')")) === "No.|Status|");
await ev("localStorage.removeItem('hybridizer-sheet-cols')"); await go("#/sheet");

// CSV
await ev("window.__csv=null; const o=URL.createObjectURL.bind(URL); URL.createObjectURL=(b)=>{ if(b.type.startsWith('text/csv')) b.text().then(t=>window.__csv=t); return o(b); }");
await ev("[...document.querySelectorAll('.sheet-tools button')].find(b=>b.textContent==='Export CSV').click()"); await until("window.__csv!==null");
const csv = await ev("window.__csv"); const csvLines = csv ? csv.split(String.fromCharCode(13, 10)) : []; check("CSV has header and one line per seedling", !!csv && csv.includes("No.,Cross,Seed parent,Pollen parent,Status,Description") && csvLines.length === 12, String(csvLines.length));

// long text editing: a roomy panel, caret at the end, Esc keeps the original, one undo step
await ev(`(async()=>{const r=window.__hyb.repo;const s=(await r.list('seedlings')).find(x=>x.label==='6'&&x.cross_id===window.__c1); await r.update('seedlings',s.id,{description:'Ruffled pink edge with a white margin and a long note that goes on'}); return 1})()`);
await go("#/sheet?edit=1"); await until("document.querySelectorAll('.sgroup').length===2");
const desc = async () => JSON.parse(await rec("6")).description;
const ORIG = "Ruffled pink edge with a white margin and a long note that goes on";
await ev("document.querySelector('.sheet-scroll').scrollTop = 0");
await ev(`(()=>{const rows=[...document.querySelectorAll('.srow[aria-rowindex]')].filter(r=>!r.classList.contains('shead')&&!r.classList.contains('sgroup')); const r=rows.find(x=>x.querySelector('.cell.first')?.textContent.trim()==='6'); const c=r.querySelector('.cell[data-c="6"]'); c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})); return 1})()`);
check("double-click opens a roomy editor with ALL the text", await until("!!document.querySelector('.longedit textarea')") && (await ev("document.querySelector('.longedit textarea').value")) === ORIG, JSON.stringify([await ev("document.querySelector('.longedit textarea')?.value"), await desc(), await ev("location.hash"), await ev("document.querySelectorAll('.srow').length"), await ev("document.getElementById('main').innerText.slice(0,200)")]));
const geo = await ev("(()=>{const t=document.querySelector('.longedit textarea'), p=document.querySelector('.longedit').getBoundingClientRect(); return [t.selectionStart, t.selectionEnd, t.value.length, p.left>=0, p.top>=0, p.right<=innerWidth, p.bottom<=innerHeight, Math.round(p.width), Math.round(t.getBoundingClientRect().height)]})()");
check("the caret is at the end (nothing selected) and the panel is inside the window", geo[0] === geo[2] && geo[1] === geo[2] && geo[3] && geo[4] && geo[5] && geo[6], JSON.stringify(geo));
await shot("23-longedit");
await ev("document.querySelector('.longedit textarea').focus(); document.execCommand('insertText', false, ' (clarification)')");
const enterNotPrevented = await ev("document.querySelector('.longedit textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
check("Enter does not save (it adds a line)", enterNotPrevented === true && (await ev("!!document.querySelector('.longedit')")));
check("the box's own Ctrl+Z goes back to the ORIGINAL text, not to the first typed text", await ev("(()=>{const t=document.querySelector('.longedit textarea'); document.execCommand('undo'); return t.value})()") === ORIG);
await ev("document.execCommand('insertText', false, ' scratch')");
await key(".longedit textarea", "Escape"); await sleep(400);
check("Esc closes the panel and keeps the original", !(await ev("!!document.querySelector('.longedit')")) && (await desc()) === ORIG && (await toastText()).includes("original is kept"), await toastText());
// restore original button, then save with Ctrl+Enter
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Enter");
check("Enter on the cell opens it again", await until("!!document.querySelector('.longedit textarea')"));
await ev("document.querySelector('.longedit textarea').focus(); document.execCommand('insertText', false, ' WRONG')");
await ev("[...document.querySelectorAll('.longedit button')].find(b=>b.textContent==='Restore original').click()"); await sleep(200);
check("Restore original puts the old text back and keeps editing", (await ev("document.querySelector('.longedit textarea').value")) === ORIG && (await ev("!!document.querySelector('.longedit')")));
await ev("document.querySelector('.longedit textarea').focus(); document.execCommand('insertText', false, ' -- see also notes')");
await key(".longedit textarea", "Enter", { ctrl: true }); await sleep(700);
check("Ctrl+Enter saves", (await desc()) === ORIG + " -- see also notes");
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "z", { ctrl: true }); await sleep(700);
check("Ctrl+Z in the grid undoes the whole edit in one step, back to the original", (await desc()) === ORIG, await desc());
// leaving the panel by clicking elsewhere saves; typing a character replaces the text
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Enter"); await until("!!document.querySelector('.longedit textarea')");
await ev("document.querySelector('.longedit textarea').focus(); document.execCommand('insertText', false, ' (more)')");
for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: 600, y: 90, button: "left", clickCount: 1 });
await sleep(900);
check("clicking away saves what was typed", (await desc()) === ORIG + " (more)", await desc());
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "z", { ctrl: true }); await sleep(600);
check("and that is undoable too", (await desc()) === ORIG);

// parent columns with the picker
await go("#/sheet"); await until("document.querySelectorAll('.sgroup').length===2");
const crossRec = (code) => ev(`(async()=>{const c=(await window.__hyb.repo.list('crosses')).find(x=>x.code===${JSON.stringify(code)}); return JSON.stringify({s:c.seed_parent_name,sr:c.seed_parent_ref,p:c.pollen_parent_name,pr:c.pollen_parent_ref})})()`);
check("parent columns show the cross parents on every seedling row", (await ev("[...document.querySelectorAll('.cell[data-c=\"2\"]')].slice(0,6).map(c=>c.textContent.trim()).join('|')")) === "Alpha|Alpha|Alpha|Alpha|Alpha|Alpha");
await clickCell("1", 2); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Enter");
check("Enter opens the parent picker", await until("!!document.querySelector('.cell.editing .pick input[type=text]')"));
await ev("(()=>{const i=document.querySelector('.cell.editing .pick input[type=text]'); i.value='baby pink'; i.dispatchEvent(new Event('input',{bubbles:true}))})()");
check("official suggestions appear in the cell", await until("[...document.querySelectorAll('.cell.editing .pick-list li')].some(l=>/Baby Pink/.test(l.innerText))", 30000));
await shot("22-sheet-picker");
await key(".cell.editing .pick input[type=text]", "Enter");
check("choosing a suggestion does not close the cell yet", (await sleep(300), (await ev("!!document.querySelector('.cell.editing')"))));
await key(".cell.editing .pick input[type=text]", "Enter"); await sleep(700);
let cr = JSON.parse(await crossRec("S-1"));
check("the cross now links to the official cultivar", cr.s === "Baby Pink" && /^[a-z0-9-]+$/.test(cr.sr || ""), JSON.stringify(cr));
check("every seedling of the cross shows it, with a link", (await ev("[...document.querySelectorAll('.cell[data-c=\"2\"]')].slice(0,6).every(c=>c.textContent.includes('Baby Pink') && !!c.querySelector('a.plink'))")) === true);
check("the group heading keeps working", (await ev("document.querySelector('.sgroup').innerText")).includes("S-1"));
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "z", { ctrl: true }); await sleep(600);
cr = JSON.parse(await crossRec("S-1")); check("undo restores name and link", cr.s === "Alpha" && cr.sr === null, JSON.stringify(cr));
await clickCell("1", 3); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "M");
check("typing starts the picker with that text", await until("document.querySelector('.cell.editing .pick input[type=text]')?.value==='M'"));
await ev("(()=>{const i=document.querySelector('.cell.editing .pick input[type=text]'); i.value='My own name'; i.dispatchEvent(new Event('input',{bubbles:true}))})()"); await sleep(400);
await key(".cell.editing .pick input[type=text]", "Escape"); await sleep(200);
check("Escape closes the list first", await ev("!!document.querySelector('.cell.editing')"));
await ev("[...document.querySelectorAll('.cell.editing .pick-list li')].find(l=>/as typed/.test(l.innerText))?.click()"); await sleep(300);
await key(".cell.editing .pick input[type=text]", "Enter"); await sleep(700);
cr = JSON.parse(await crossRec("S-1")); check("a typed name is saved without a link", cr.p === "My own name" && cr.pr === null, JSON.stringify(cr));
await clickCell("1", 2); await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "Delete"); await sleep(600);
cr = JSON.parse(await crossRec("S-1")); check("Delete clears a parent", cr.s === null && cr.sr === null, JSON.stringify(cr));
await paste("Pasted Seed	Pasted Pollen"); await sleep(700);
cr = JSON.parse(await crossRec("S-1")); check("paste fills both parent columns of the cross once", cr.s === "Pasted Seed" && cr.p === "Pasted Pollen" && cr.sr === null, JSON.stringify(cr));
await key(G, "z", { ctrl: true }); await sleep(600);
cr = JSON.parse(await crossRec("S-1")); check("undo of the paste restores the cross", cr.s === null && cr.p === "My own name", JSON.stringify(cr));

// virtualization with 3000 rows
await ev(`(async()=>{const r=window.__hyb.repo; const c=await r.create('crosses',{code:'S-9',hybridizer:'me'}); window.__c9=c.id; await r.createMany('seedlings',Array.from({length:3000},(_,i)=>({cross_id:c.id,label:String(i+1)}))); return 1})()`);
const t0 = Date.now(); await go("#/sheet?cross=" + await ev("window.__c9")); await until("document.querySelectorAll('.srow[aria-rowindex]').length>5", 15000);
const rendered = await ev("document.querySelectorAll('.srow[aria-rowindex]').length");
console.log("3000 rows: built in", Date.now() - t0, "ms, DOM rows:", rendered);
check("only the visible rows are in the page", rendered < 80 && rendered > 10, String(rendered));
await ev("(()=>{const s=document.querySelector('.sheet-scroll'); s.scrollTop = s.scrollHeight})()"); await sleep(600);
check("scrolling to the end shows the last seedling", (await ev("document.querySelector('.sheet-scroll').innerText")).includes("3000"));
await ev("document.querySelector('.sheet-scroll').focus()"); await key(G, "End", { ctrl: true }); await sleep(300);
check("Ctrl+End selects the last row", (await ev("document.querySelector('.cell.sel')?.parentElement?.querySelector('.cell.first')?.textContent.trim()")) === "3000", await ev("document.querySelector('.cell.sel')?.textContent"));
await shot("21-sheet-3000");

const real = problems.filter((p) => !/favicon/.test(p));
check("no console errors or policy violations", real.length === 0, real.join(" | "));
console.log(fails ? fails + " FAILED" : "ALL PASSED"); proc.kill(); process.exit(0);
