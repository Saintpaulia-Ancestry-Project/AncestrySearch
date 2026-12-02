import { h, daysAgo } from "../dom.js";
import { crossTitle, statusChip, STATUSES } from "./common.js";
import { loadOfficial, checkOfficialVersion } from "../official.js";
import { nameChanges, applyNameChanges } from "../snapshots.js";

let versionChecked = false;                    // the "is there a newer database?" question is asked once per visit to the app, not at every Home view

export async function home(app) {
  const { repo } = app;
  const [crosses, seedlings, counts, log, lc, dc] = await Promise.all([repo.list("crosses"), repo.list("seedlings"), repo.counts(), repo.syncLog(), repo.labelCollisions(), repo.duplicateCrossCodes()]);
  const by = Object.fromEntries(STATUSES.map((s) => [s, 0])); for (const s of seedlings) by[s.status]++;
  const withSeedlings = new Set(seedlings.map((s) => s.cross_id));
  const sownNoSeedlings = crosses.filter((c) => c.seeds_sown > 0 && !withSeedlings.has(c.id));
  const flowering = seedlings.filter((s) => s.status === "flowering");
  const lastFile = log.filter((e) => e.direction === "export").map((e) => e.at).sort().pop() || null;
  const age = lastFile ? daysAgo(lastFile) : null;
  const p = app.persistence;
  const name = ((await repo.getSettings()).hybridizer_name || "").trim();

  const root = h("div", {}, h("div", { class: "homehead" }, h("img", { src: "icons/logo.png", width: "64", height: "64", alt: "" }), h("div", {}, h("h1", {}, "Home"), h("p", { class: "muted" }, name ? `Saintpaulia Hybridizer for ${name}` : "Saintpaulia Hybridizer"))));
  const empty = !crosses.length;
  if (empty) root.append(h("div", { class: "panel" }, h("p", {}, "Nothing here yet. Start by recording a cross: the two parents and the date. Then add the seedlings that grow from it."), h("a", { class: "btn", href: "#/cross/new" }, "Record your first cross")));
  else root.append(h("div", { class: "homebtns" }, h("a", { class: "btn", href: "#/cross/new" }, "New cross"), h("a", { class: "btn secondary", href: "#/crosses" }, name ? "All your crosses" : "All crosses")));

  root.append(h("div", { class: "stats" }, h("a", { class: "stat", href: "#/crosses" }, h("b", {}, counts.crosses), h("span", { class: "linktext" }, "crosses")), h("div", { class: "stat" }, h("b", {}, counts.seedlings), "seedlings"), h("div", { class: "stat" }, h("b", {}, counts.photos), "photos")));
  if (seedlings.length) root.append(h("p", {}, ...STATUSES.flatMap((s) => [statusChip(s), ` ${by[s]}  `])));

  // backup reminder: always visible, because the browser may clear its storage
  const backupText = age === null ? "No sync or backup file has been made on this device yet." : age === 0 ? "A sync or backup file was made today." : `The last sync or backup file was made ${age} day${age === 1 ? "" : "s"} ago.`;
  const stale = age === null ? !empty : age > 14;
  root.append(h("div", { class: stale ? "warn" : "panel" }, h("b", {}, "Backup: "), backupText, " ", h("a", { href: "#/sync" }, "Make a file"),
    p && !p.persisted ? h("div", { class: "muted" }, "This browser has not promised to keep your data, so a backup file matters.") : null));

  const notices = h("div", {}); root.append(notices);
  officialNotices(app, notices, crosses);

  if (flowering.length) root.append(h("h2", {}, "Flowering: waiting for a decision"), h("p", {}, `${flowering.length} seedling${flowering.length === 1 ? "" : "s"} in bloom. `, h("a", { href: "#/crosses?status=flowering" }, "Show the crosses")));
  if (sownNoSeedlings.length) root.append(h("h2", {}, "Seeds sown, no seedlings entered"), h("ul", {}, ...sownNoSeedlings.map((c) => h("li", {}, h("a", { href: "#/cross/" + c.id }, c.code || crossTitle(c)), ` (${c.seeds_sown} seeds sown)`))));
  if (lc.length || dc.length) root.append(h("h2", {}, "To tidy up"), h("div", { class: "warn" },
    dc.length ? h("p", {}, `${dc.length} cross code${dc.length === 1 ? " is" : "s are"} used twice (made on two devices): `, ...dc.flatMap((d) => d.ids.map((id, i) => h("a", { href: "#/cross/" + id }, d.code + (i ? " (second)" : " ") + " ")))) : null,
    lc.length ? h("p", {}, `${lc.length} seedling number${lc.length === 1 ? " is" : "s are"} used twice inside one cross. Open the cross and renumber.`) : null));
  return root;
}

/**
 * Two notices about the official database, filled in after the page has appeared (they need storage and, for the second, the network):
 *  1. a newer database is online: offer to update the saved parents (about 11 MB; nothing is downloaded until the person agrees);
 *  2. the official name of a parent that is linked on a cross has changed: offer to use the new names (the person's wording is never changed by itself).
 */
async function officialNotices(app, mount, crosses) {
  try {
    const { repo } = app;
    const snaps = await repo.listOfficial();
    if (!snaps.length) return;                                              // no official parent has been chosen yet: nothing to keep up to date
    if (!mount.isConnected) return;
    const changes = nameChanges(crosses, snaps);
    if (changes.length) {
      const shown = changes.slice(0, 8), more = changes.length - shown.length;
      mount.append(h("div", { class: "warn", role: "status" },
        h("b", {}, "Official names have changed. "), `The official database now spells ${changes.length === 1 ? "one parent" : changes.length + " parents"} differently from your crosses:`,
        h("ul", {}, ...shown.map((c) => h("li", {}, h("a", { href: "#/cross/" + c.crossId }, c.code || "cross"), ` ${c.role} parent: ${c.from || "(empty)"} \u2192 `, h("b", {}, c.to)))), more > 0 ? h("p", { class: "muted" }, `and ${more} more`) : null,
        h("button", { onclick: async (e) => { e.target.disabled = true; try { const n = await applyNameChanges(repo, changes); app.dirty(); app.toast(`Updated the parent names on ${n} cross${n === 1 ? "" : "es"}.`); app.rerender(true); } catch (ex) { e.target.disabled = false; app.toast(String((ex && ex.message) || ex), true); } } }, "Use the new names"),
        h("span", { class: "muted" }, " The links to the official cultivars stay as they are. To keep your own wording, open the cross and type the name again (that removes the link).")));
    }
    if (versionChecked) return;
    versionChecked = true;
    const [remote, settings] = [await checkOfficialVersion().catch(() => null), await repo.getSettings()];
    if (!remote || remote === settings.official_version || !mount.isConnected) return;
    const status = h("span", { class: "muted", role: "status" });
    const btn = h("button", { onclick: async () => {
      btn.disabled = true; status.textContent = " Downloading the official database\u2026";
      try {
        const db = await loadOfficial((got, total) => { status.textContent = ` Downloading the official database\u2026 ${Math.round((got / total) * 100) || 0}%`; }, { fresh: true });
        app.dirty(); app.toast("Saved parents are up to date."); app.rerender(true);
      } catch (ex) { btn.disabled = false; status.textContent = " Could not download it now (offline?). Try again later."; }
    } }, "Update saved parents");
    mount.prepend(h("div", { class: "panel" }, h("b", {}, "A newer official database is online. "),
      settings.official_version ? "Your saved parents (names, photos) may be out of date. " : "The parents you chose were saved from an earlier version. ", btn, " ", h("span", { class: "muted" }, "(about 11 MB)"), status));
  } catch (_) { /* these notices are a convenience: Home works without them */ }
}
