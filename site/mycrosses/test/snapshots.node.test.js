// Refreshing the saved snapshots of official cultivars, run on the real committed database with the real repository (in memory).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { OfficialDb, snapshotOf, versionOf } from "../js/app/official.js";
import { refreshSnapshots, nameChanges, applyNameChanges } from "../js/app/snapshots.js";
import { Repo } from "../js/core/repo.js";
import { MemoryAdapter } from "../js/core/adapters/memory.js";

const site = (p) => fileURLToPath(new URL("../../" + p, import.meta.url));
const require = createRequire(import.meta.url);
const SQL = await require(site("vendor/sql-wasm.js"))({ locateFile: (f) => site("vendor/" + f) });
const db = new OfficialDb(SQL, readFileSync(site("avancestry.sqlite")));
const newRepo = () => Repo.open({ adapter: new MemoryAdapter(), now: () => Date.UTC(2026, 10, 24, 12) });
const real = db.search("baby pink")[0], realRec = db.get(real.id);
const redirect = db._all(db.main, "SELECT old_id, new_id FROM id_redirects LIMIT 1")[0];

test("a snapshot saved from an older build is brought up to date: new facts, new build stamp, a rename is reported", async () => {
  const repo = await newRepo();
  await repo.rememberOfficial({ id: real.id, name: "Old Spelling", hybridizer: "Nobody", size_class: null, description: "old text", registration_no: null, built_at: "2020-01-01 00:00:00" });
  const r = await refreshSnapshots(repo, db);
  assert.equal(r.checked, 1); assert.equal(r.updated, 1);
  assert.deepEqual(r.renamed, [{ id: real.id, from: "Old Spelling", to: realRec.name }]);
  const row = await repo.getOfficial(real.id);
  assert.equal(row.name, realRec.name); assert.equal(row.built_at, db.builtAt); assert.equal(row.current_id, null); assert.equal(row.missing, false);
  const again = await refreshSnapshots(repo, db);
  assert.deepEqual([again.checked, again.updated, again.renamed.length], [0, 0, 0], "a snapshot of this build is not touched again");
});

test("a snapshot saved before builds were recorded is checked once; its facts count as updated only when they really differ", async () => {
  const repo = await newRepo();
  await repo.rememberOfficial(snapshotOf(realRec, db.imageBase));               // same facts, but built_at is missing
  const r = await refreshSnapshots(repo, db);
  assert.deepEqual([r.checked, r.updated, r.renamed.length], [1, 0, 0]);
  assert.equal((await repo.getOfficial(real.id)).built_at, db.builtAt);
});

test("an id that now redirects keeps its place in the person's records and points at the current cultivar", async () => {
  assert.ok(redirect, "the database has a redirect to test with");
  const repo = await newRepo();
  await repo.rememberOfficial({ id: redirect.old_id, name: "Whatever it was called", built_at: "2020-01-01 00:00:00" });
  const r = await refreshSnapshots(repo, db);
  assert.deepEqual(r.moved, [{ id: redirect.old_id, to: redirect.new_id }]);
  const row = await repo.getOfficial(redirect.old_id);
  assert.equal(row.current_id, redirect.new_id);
  assert.equal(row.name, db.get(redirect.new_id).name, "the facts are the current cultivar's");
  assert.equal(await repo.getOfficial(redirect.new_id), undefined, "no second snapshot appears under the new id");
});

test("a cultivar that is gone is marked missing and keeps what was saved", async () => {
  const repo = await newRepo();
  await repo.rememberOfficial({ id: "no-such-cultivar-xyz", name: "Vanished", hybridizer: "Someone", built_at: "2020-01-01 00:00:00" });
  const r = await refreshSnapshots(repo, db);
  assert.deepEqual(r.missing, ["no-such-cultivar-xyz"]);
  const row = await repo.getOfficial("no-such-cultivar-xyz");
  assert.equal(row.missing, true); assert.equal(row.name, "Vanished"); assert.equal(row.hybridizer, "Someone");
  assert.deepEqual(nameChanges([{ id: "c", seed_parent_name: "Other", seed_parent_ref: "no-such-cultivar-xyz" }], [row]), [], "a vanished cultivar never proposes a rename");
});

test("name changes: only linked official parents whose written name differs from the official one; applying keeps the links", async () => {
  const repo = await newRepo();
  const L = "11111111-1111-4111-8111-000000000001";
  const cross = await repo.create("crosses", { code: "N-1", hybridizer: "me", seed_parent_name: "Old Spelling", seed_parent_ref: real.id, pollen_parent_name: "Typed only" });
  const own = await repo.create("crosses", { code: "N-2", hybridizer: "me", seed_parent_name: realRec.name, seed_parent_ref: real.id, pollen_parent_name: "Mine", pollen_parent_ref: L });
  await repo.rememberOfficial(snapshotOf(realRec, db.imageBase, db.builtAt));
  const snaps = await repo.listOfficial();
  const ch = nameChanges(await repo.list("crosses"), snaps);
  assert.equal(ch.length, 1, "the typed parent, the seedling parent and the already-correct name are left alone");
  assert.deepEqual([ch[0].crossId, ch[0].role, ch[0].field, ch[0].from, ch[0].to], [cross.id, "seed", "seed_parent_name", "Old Spelling", realRec.name]);
  assert.equal(await applyNameChanges(repo, ch), 1);
  const after = await repo.get("crosses", cross.id);
  assert.equal(after.seed_parent_name, realRec.name); assert.equal(after.seed_parent_ref, real.id, "the link stays");
  assert.equal(after.pollen_parent_name, "Typed only");
  assert.deepEqual(nameChanges(await repo.list("crosses"), snaps), [], "nothing left to change");
  assert.equal((await repo.get("crosses", own.id)).seed_parent_name, realRec.name);
});

test("the stored database version is a plain device setting (text or nothing); the version token is the ETag, else the date", async () => {
  const repo = await newRepo();
  assert.equal((await repo.getSettings()).official_version, null);
  await repo.setSetting("official_version", '"abc123"'); assert.equal((await repo.getSettings()).official_version, '"abc123"');
  await assert.rejects(() => repo.setSetting("official_version", 5));
  const hdr = (o) => ({ headers: { get: (k) => o[k.toLowerCase()] ?? null } });
  assert.equal(versionOf(hdr({ etag: '"e1"', "last-modified": "Mon, 23 Nov 2026" })), '"e1"');
  assert.equal(versionOf(hdr({ "last-modified": "Mon, 23 Nov 2026" })), "Mon, 23 Nov 2026");
  assert.equal(versionOf(hdr({})), null);
});
