// Keeping the small offline copies of official cultivars (the "snapshots" saved when a parent is picked) in step with the official database.
// No DOM: Node tests run it on the real database files.
//
// Rules (decided so nothing the person wrote is changed behind their back):
//  - A snapshot is only a COPY: refreshing it is automatic, whenever the official database has been loaded.
//  - The parent NAME written on a cross is the person's record. If the official name has changed, the app says so and offers to use the new name; it never
//    rewrites the name by itself. The saved link (ref) is never changed: an id that was merged or renamed still reaches the right cultivar through id_redirects.
import { snapshotOf } from "./official.js";
import { refKind } from "../core/ids.js";

const FACTS = ["name", "hybridizer", "size_class", "description", "registration_no", "photo"];

/**
 * Bring every saved snapshot up to date with a loaded OfficialDb. Returns
 * { checked, updated (snapshots whose facts changed), renamed: [{ id, from, to }], moved: [{ id, to }] (id now redirects to another), missing: [id] (no longer in the database) }.
 * A snapshot of the same build is skipped. A cultivar that has disappeared keeps its old facts and is marked missing, so the person can still see what it was.
 */
export async function refreshSnapshots(repo, db) {
  const out = { checked: 0, updated: 0, renamed: [], moved: [], missing: [] };
  for (const row of await repo.listOfficial()) {
    if (row.built_at && row.built_at === db.builtAt && !row.missing) continue;
    out.checked++;
    const rec = db.get(row.id);
    if (!rec) {
      out.missing.push(row.id);
      if (!row.missing || row.built_at !== db.builtAt) await repo.rememberOfficial({ ...row, missing: true, built_at: db.builtAt });
      continue;
    }
    const snap = { ...snapshotOf(rec, db.imageBase, db.builtAt), id: row.id, current_id: rec.redirected ? rec.id : null };     // keeps the id the person's records use
    const fresh = await repo.rememberOfficial(snap);
    if (FACTS.some((k) => (row[k] ?? null) !== (fresh[k] ?? null))) out.updated++;
    if (row.name && fresh.name && row.name !== fresh.name) out.renamed.push({ id: row.id, from: row.name, to: fresh.name });
    if (rec.redirected) out.moved.push({ id: row.id, to: rec.id });
  }
  return out;
}

/**
 * Crosses whose parent name differs from the official name now saved for the linked parent: [{ crossId, code, role, field, ref, from, to }].
 * Only parents with an official link are considered; a typed name, a parent that is one of your seedlings, and a cultivar that vanished are left alone.
 */
export function nameChanges(crosses, snapshots) {
  const by = new Map(snapshots.map((s) => [s.id, s])), out = [];
  for (const c of crosses) {
    for (const role of ["seed", "pollen"]) {
      const ref = c[role + "_parent_ref"], field = role + "_parent_name";
      if (refKind(ref) !== "official") continue;
      const snap = by.get(ref);
      if (!snap || snap.missing || !snap.name) continue;
      if (String(c[field] ?? "").trim() !== snap.name) out.push({ crossId: c.id, code: c.code || null, role, field, ref, from: c[field] ?? "", to: snap.name });
    }
  }
  return out;
}

/** Write the new official names onto the crosses (one edit per cross, the links stay). Returns the number of crosses changed. */
export async function applyNameChanges(repo, changes) {
  const byCross = new Map();
  for (const ch of changes) { if (!byCross.has(ch.crossId)) byCross.set(ch.crossId, {}); byCross.get(ch.crossId)[ch.field] = ch.to; }
  let n = 0;
  for (const [id, patch] of byCross) { await repo.update("crosses", id, patch); n++; }
  return n;
}
