// "Shared folder": every device writes its own file into one folder and reads the others'. Nothing is imported without the person's click.
import { h } from "../dom.js";
import { msgOf } from "./common.js";
import { shortId } from "../../core/ids.js";
import { exportSync } from "../../sync/export.js";
import { readSyncFile, planImport, applyImport } from "../../sync/import.js";
import { folderSupported, pickFolder, getFolder, forgetFolder, ensurePermission, fileNameFor, listSyncFiles, writeSyncFile } from "../folder.js";

const changesOf = (plan) => Object.values(plan.tables).reduce((n, t) => n + t.new + t.updated, 0);
const when = (iso) => String(iso || "").replace("T", " ").slice(0, 16) + " UTC";

export function folderSection(app, ctx) {
  const { repo } = app;
  const root = h("div", { class: "panel foldersec" }), body = h("div", {}), err = h("div", { class: "bad", role: "alert" }), out = h("div", { role: "status" });
  const photos = h("select", { "aria-label": "Photos in my file" }, h("option", { value: "none" }, "Data only"), h("option", { value: "thumbs", selected: true }, "Thumbnails (small)"), h("option", { value: "all" }, "All photos (large)"));
  const pass = h("input", { type: "password", autocomplete: "off", "aria-label": "Passphrase for the files in the folder" });
  let handle = null;

  async function render() {
    err.textContent = ""; out.replaceChildren();
    if (!folderSupported()) { body.replaceChildren(h("p", { class: "muted" }, "This browser cannot use a shared folder. It works in Chrome and Edge on a computer and in Chrome on Android. Use Make a file and Read a file instead.")); return; }
    handle = await getFolder().catch(() => null);
    if (!handle) {
      body.replaceChildren(
        h("p", {}, "Keep your devices in step through one folder that all of them can see, for example a Google Drive or OneDrive folder on your computer, or a folder you copy around. Each device writes its own file there and reads the others'. Nothing is imported until you choose it."),
        h("button", { onclick: choose }, "Choose a folder…"));
      return;
    }
    body.replaceChildren(
      h("p", {}, "Folder: ", h("b", {}, handle.name), " ", h("span", { class: "muted" }, `(this device's file is ${fileNameFor(repo.deviceId)})`)),
      h("div", { class: "grid2" }, h("label", { class: "f" }, "Photos in my file", photos), h("label", { class: "f" }, "Passphrase (optional)", pass, h("span", { class: "hint" }, "Protects the files in the folder. Every device needs the same passphrase to read them."))),
      h("div", { class: "row" }, h("button", { onclick: () => check() }, "Sync now"), h("button", { class: "secondary", onclick: choose }, "Use another folder…"), h("button", { class: "secondary", onclick: async () => { await forgetFolder(); render(); } }, "Forget this folder")));
  }
  async function choose() { try { await pickFolder(); await render(); } catch (e) { if (e && e.name === "AbortError") return; err.textContent = msgOf(e); } }

  /** Step 1: read what the other devices left in the folder and show what would change. */
  async function check() {
    err.textContent = ""; out.replaceChildren(h("p", { class: "muted" }, "Reading the folder…"));
    try {
      if (!(await ensurePermission(handle, true))) throw new Error("The browser did not give access to the folder. Press Sync now again and choose Allow.");
      const mine = fileNameFor(repo.deviceId), files = (await listSyncFiles(handle)).filter((f) => f.name !== mine), cards = [];
      for (const f of files) {
        try {
          const parsed = await readSyncFile(f.file, { passphrase: pass.value || null }), plan = await planImport(repo, parsed);
          if (plan.from.device_id === repo.deviceId) continue;                       // a copy of this device's own file under another name
          cards.push({ f, parsed, plan });
        } catch (e) { cards.push({ f, error: msgOf(e) }); }
      }
      show(cards);
    } catch (e) { out.replaceChildren(); err.textContent = msgOf(e); }
  }

  function show(cards) {
    const todo = cards.filter((c) => c.plan && !c.plan.nothing_to_do), n = todo.reduce((s, c) => s + changesOf(c.plan), 0);
    const list = cards.length ? h("ul", {}, ...cards.map((c) => h("li", {}, h("b", {}, c.f.name), c.error ? h("span", { class: "bad" }, " " + c.error) : h("span", {}, ` (device ${shortId(c.plan.from.device_id)}, saved ${when(c.plan.from.exported_at)}): `,
        c.plan.nothing_to_do ? h("span", { class: "ok" }, "already up to date") : `${changesOf(c.plan)} change${changesOf(c.plan) === 1 ? "" : "s"} to bring in${c.plan.conflicts_total ? `, ${c.plan.conflicts_total} edited on both devices (the later edit is kept)` : ""}`)))) : h("p", { class: "muted" }, "No other device has put a file in this folder yet.");
    out.replaceChildren(h("h3", {}, "Other devices"), list,
      h("button", { onclick: (e) => finish(e.target, todo) }, todo.length ? `Import ${n} change${n === 1 ? "" : "s"} and update my file` : "Update my file"),
      cards.some((c) => c.error) ? h("p", { class: "muted small" }, "Files that could not be read are left alone. If they are protected, type the passphrase above and press Sync now again.") : null);
  }

  /** Step 2: bring the chosen files in, then write this device's file (so it carries the merged records). */
  async function finish(btn, todo) {
    btn.disabled = true; err.textContent = "";
    try {
      let writes = 0, added = 0;
      for (const c of todo) { const r = await applyImport(repo, c.parsed); writes += r.writes; added += r.photos_added; }
      if (todo.length) app.dirty();
      const o = await exportSync(repo, { mode: "full", photos: photos.value, passphrase: pass.value || null });
      await writeSyncFile(handle, fileNameFor(repo.deviceId), o.blob);
      out.replaceChildren(h("p", { class: "ok" }, `Done. ${todo.length ? `${writes} record${writes === 1 ? "" : "s"} brought in${added ? `, ${added} photo file${added === 1 ? "" : "s"} added` : ""}. ` : ""}Your file was updated (${(o.blob.size / 1048576).toFixed(2)} MB: ${o.counts.crosses} crosses, ${o.counts.seedlings} seedlings, ${o.counts.photos} photos).`));
    } catch (e) { btn.disabled = false; err.textContent = msgOf(e); }
  }

  root.append(h("h2", {}, "Shared folder"), body, out, err);
  render();
  return root;
}
