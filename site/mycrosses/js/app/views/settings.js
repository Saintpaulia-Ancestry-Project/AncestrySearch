import { h } from "../dom.js";
import { field, msgOf } from "./common.js";
import { describePersistence, requestPersistence } from "../../core/persistence.js";
import { cleanInitials, initialsFromName } from "../../core/codes.js";
import { offlineStatus, enableOfflineData, disableOfflineData, clearOfflineCopy, installState, promptInstall, onInstallChange } from "../offline.js";

const MODE_LABEL = { device: "Match this device", light: "Light", dark: "Dark", "hc-light": "High contrast (black on white)", "hc-dark": "High contrast (white on black)" };
const SCHEME_LABEL = { violet: "Violet", blue: "Blue", green: "Green", red: "Red", brown: "Brown", grey: "Grey" };

export async function settingsPage(app) {
  const { repo } = app, s = await repo.getSettings(), noHybridizer = (await repo.list("crosses")).filter((c) => !c.hybridizer), err = h("div", { class: "bad", role: "alert" });
  const save = (key, parse = (v) => v) => async (e) => {
    err.textContent = "";
    try { await repo.setSetting(key, parse(e.target.type === "checkbox" ? e.target.checked : e.target.value)); await app.reloadSettings(); app.toast("Saved."); }
    catch (ex) { err.textContent = msgOf(ex); }
  };
  const sel = (key, labels, parse) => h("select", { onchange: save(key, parse) }, ...Object.entries(labels).map(([v, l]) => h("option", { value: v, selected: String(s[key]) === v }, l)));
  const persist = h("p", {}, describePersistence(app.persistence));
  const root = h("div", {}, h("h1", {}, "Settings"), h("p", { class: "muted" }, "These apply to this device only; they are not part of sync files."),
    h("h2", {}, "Look"),
    h("div", { class: "grid2" }, field("Mode", sel("mode", MODE_LABEL)), field("Color scheme", sel("scheme", SCHEME_LABEL)),
      field("Text size", sel("text_size", { small: "Small", normal: "Normal", large: "Large" })), field("Density", sel("density", { comfortable: "Comfortable", compact: "Compact" }))),
    h("label", { class: "f" }, h("input", { type: "checkbox", checked: s.reduce_motion, onchange: save("reduce_motion") }), " Reduce motion"),
    h("h2", {}, "You as hybridizer"),
    field("Your name", h("input", { type: "text", value: s.hybridizer_name, maxlength: 200, onchange: async (e) => {
      const name = e.target.value.trim(); e.target.value = name;
      await save("hybridizer_name")(e);
      if (name && !s.initials) { await repo.setSetting("initials", initialsFromName(name)); app.rerender(true); }
    } }), "Filled in as the hybridizer of every new cross (you can change it on a cross, for example for seeds from someone else). Also suggests your initials for cross codes."),
    noHybridizer.length && s.hybridizer_name ? h("div", { class: "panel" }, h("p", {}, `${noHybridizer.length} cross${noHybridizer.length === 1 ? " has" : "es have"} no hybridizer entered.`),
      h("button", { class: "secondary", onclick: async () => {
        if (!confirm(`Set the hybridizer of ${noHybridizer.length} cross${noHybridizer.length === 1 ? "" : "es"} to "${s.hybridizer_name}"? Do this only if you made them all yourself.`)) return;
        for (const c of noHybridizer) await repo.update("crosses", c.id, { hybridizer: s.hybridizer_name });
        app.dirty(); app.toast("Done."); app.rerender(true);
      } }, "Use my name for these crosses")) : null,
    h("h2", {}, "Cross codes"),
    field("Your initials", h("input", { type: "text", value: s.initials, maxlength: 6, onchange: (e) => { e.target.value = cleanInitials(e.target.value); return save("initials")(e); } }), "Used to suggest codes such as GG-26-014."),
    h("h2", {}, "Trash"),
    field("Erase deleted items after", h("select", { onchange: save("trash_days", (v) => (v === "never" ? null : parseInt(v, 10))) }, ...[["7", "7 days"], ["14", "14 days"], ["30", "30 days"], ["60", "60 days"], ["90", "90 days"], ["never", "Never (only when I empty the Trash)"]].map(([v, l]) => h("option", { value: v, selected: (s.trash_days === null ? "never" : String(s.trash_days)) === v }, l)))),
    h("h2", {}, "Working offline and installing"), ...offlineSection(app, s, err),
    h("h2", {}, "Storage"), persist,
    h("button", { class: "secondary", onclick: async () => { app.persistence = await requestPersistence(); persist.textContent = describePersistence(app.persistence); } }, "Ask the browser to keep my data"),
    h("p", { class: "muted" }, app.persistence && app.persistence.quota ? `This browser allows about ${(app.persistence.quota / 1048576).toFixed(0)} MB; this app uses about ${((app.persistence.usage || 0) / 1048576).toFixed(1)} MB (all sites on this address share it).` : ""),
    err,
    h("h2", {}, "Privacy"),
    h("p", {}, "Your crosses, seedlings and photos stay on this device. The app has no accounts, no analytics and cannot contact any other website: its security policy blocks it. Nothing leaves the device unless you save or share a sync file yourself, put one in a folder you chose, or link two of your own devices directly (a connection between the two devices on your Wi-Fi, started by a code you scan, with no service in between)."),
    h("p", { class: "muted" }, "One limit: this app lives at the same web address as the public African violet ancestry site, so both share the browser's storage quota. The two never read each other's data."),
    );
  return root;
}

/** The offline and install section: what is stored on this device, keeping the official database, installing, and the safety valve. */
function offlineSection(app, s, err) {
  const status = h("p", { role: "status" }), dataNote = h("p", { class: "muted", role: "status" }), installNote = h("p", { class: "muted" });
  const installBtn = h("button", { hidden: true, onclick: async () => { const r = await promptInstall(); if (r === "accepted") app.toast("Installed."); } }, "Install this app");
  const sel = h("select", { "aria-label": "Official database on this device", onchange: async (e) => {
    const want = e.target.value; err.textContent = ""; e.target.disabled = true;
    try {
      await app.repo.setSetting("ancestry_level", want);
      if (want === "data") {
        dataNote.textContent = "Downloading the official database\u2026";
        await enableOfflineData((got, total) => { dataNote.textContent = `Downloading the official database\u2026 ${Math.min(99, Math.round((got / total) * 100) || 0)}%`; });
        app.toast("The official database is stored on this device.");
      } else { await disableOfflineData(); app.toast("Saved. The stored copy of the official database was removed."); }
    } catch (ex) { err.textContent = msgOf(ex); try { await app.repo.setSetting("ancestry_level", "online"); } catch (_) { /* leave it */ } e.target.value = "online"; }
    e.target.disabled = false; refresh();
  } }, h("option", { value: "online", selected: s.ancestry_level !== "data" }, "Online only: download it when needed"), h("option", { value: "data", selected: s.ancestry_level === "data" }, "Keep it on this device (about 11 MB): works offline"));
  async function refresh() {
    const st = await offlineStatus(), inst = installState();
    status.textContent = !st.supported ? "This browser cannot keep the app for offline use. Your records are still saved on this device."
      : st.shellFiles > 0 ? "The app is stored on this device, so it opens without a network. Your records are always on this device."
      : "The app is not stored yet. It is saved the first time you open it online (reload the page once if this stays so).";
    if (st.supported) dataNote.textContent = st.dataEnabled ? (st.dataStored ? "The official database is stored on this device." : "Chosen, but not downloaded yet: it is stored the next time it is loaded online.") : "The official database is downloaded when needed (parent picker, lineage). Without a network the app shows the names it saved for your parents.";
    installBtn.hidden = !inst.canPrompt || inst.standalone;
    installNote.textContent = inst.standalone ? "You are using the installed app."
      : inst.canPrompt ? "Install it to open the app from your home screen or desktop, like any other app."
      : inst.ios ? "On iPhone or iPad: tap the Share button, then Add to Home Screen."
      : "To install it, use your browser's menu (Install app, or Add to Home screen).";
  }
  refresh(); onInstallChange(refresh);
  return [status, h("p", {}, installBtn), installNote, field("Official database on this device", sel, "Used for the parent picker and the lineage. Your own records never depend on it."), dataNote,
    h("button", { class: "secondary", onclick: async () => {
      if (!confirm("Remove the stored copy of the app and of the official database from this device? Your crosses, seedlings and photos are NOT touched. The app is stored again the next time you open it online.")) return;
      await clearOfflineCopy();
    } }, "Clear the offline copy and reload"),
    h("p", { class: "muted small" }, "Use this if the app ever looks out of date or behaves strangely. It only removes stored program files, never your records. Opening the app with ?nosw=1 at the end of its address does the same.")];
}
