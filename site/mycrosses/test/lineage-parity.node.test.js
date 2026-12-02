// OfficialDb.lineage() (js/app/official.js) is a copy of query 2 in site/queries.sql, the one the Search app's lineage graph uses
// (written by scripts/build_db.py). This test runs BOTH on the real committed database and fails when they disagree, so the two
// ancestry views cannot drift apart unnoticed. Known, intended differences: lineage() clamps the depth to 1..12 and sorts its rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { OfficialDb } from "../js/app/official.js";

const site = (p) => fileURLToPath(new URL("../../" + p, import.meta.url));
const require = createRequire(import.meta.url);
const SQL = await require(site("vendor/sql-wasm.js"))({ locateFile: (f) => site("vendor/" + f) });
const db = new OfficialDb(SQL, readFileSync(site("avancestry.sqlite")));

// The ancestors template from the Search app's own query file.
const queriesSql = readFileSync(site("queries.sql"), "utf8");
const start = queriesSql.indexOf("-- 2. Ancestor graph");
const end = queriesSql.indexOf("-- 3.", start);
assert.ok(start >= 0 && end > start, "queries.sql no longer has the '-- 2. Ancestor graph' and '-- 3.' markers; update this test");
const template = queriesSql.slice(start, end).split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n").trim().replace(/;\s*$/, "");

const all = (sql, bind) => db._all(db.main, sql, bind);
const searchAppEdges = (id, depth) => all(template, { ":id": id, ":max_depth": depth });
const key = (e) => JSON.stringify([e.child_id, e.parent_id, e.role, e.certainty, e.depth]);
const sorted = (edges) => edges.map(key).sort();

// A fixed, repeatable set of starting points: the cultivars with the most parent rows, one with a sport edge, one species cross, one with
// no ancestry at all, and every 400th cultivar that has parents (a spread of ordinary cases).
const first = (sql) => (all(sql)[0] || {}).id;
const ids = new Set([
  ...all("SELECT child_id AS id FROM edges GROUP BY child_id ORDER BY count(*) DESC, child_id LIMIT 6").map((r) => r.id),
  first("SELECT child_id AS id FROM edges WHERE role = 'sport' ORDER BY child_id LIMIT 1"),
  first("SELECT c.id FROM cultivars c WHERE c.kind = 'species' AND EXISTS (SELECT 1 FROM edges e WHERE e.child_id = c.id) ORDER BY c.id LIMIT 1"),
  first("SELECT id FROM cultivars WHERE kind = 'cultivar' AND id NOT IN (SELECT child_id FROM edges) ORDER BY id LIMIT 1"),
  ...all("SELECT child_id AS id FROM (SELECT child_id, row_number() OVER (ORDER BY child_id) AS n FROM (SELECT DISTINCT child_id FROM edges)) WHERE n % 400 = 0").map((r) => r.id),
].filter(Boolean));

test("the sample covers enough cases to mean something", () => {
  assert.ok(ids.size >= 12, `only ${ids.size} sample cultivars`);
});

for (const depth of [1, 2, 4, 8, 12]) {
  test(`lineage() returns the same edges as queries.sql 2 at ${depth} generation(s)`, () => {
    let compared = 0;
    for (const id of ids) {
      const mine = db.lineage(id, depth);
      assert.ok(mine, `lineage() did not know ${id}`);
      assert.deepEqual(sorted(mine.edges), sorted(searchAppEdges(id, depth)), `edges differ for ${id} at depth ${depth}`);
      compared += mine.edges.length;
    }
    if (depth >= 4) assert.ok(compared > 50, "the sample produced almost no edges");
  });
}

test("lineage() clamps the depth to 1..12 and names every cultivar it returns", () => {
  const id = [...ids][0];
  assert.deepEqual(sorted(db.lineage(id, 99).edges), sorted(searchAppEdges(id, 12)));
  assert.deepEqual(sorted(db.lineage(id, 0).edges), sorted(searchAppEdges(id, 1)));
  const r = db.lineage(id, 6);
  for (const e of r.edges) assert.ok(r.names[e.child_id] && r.names[e.parent_id], `no name for an end of ${e.child_id} -> ${e.parent_id}`);
  assert.ok(r.names[r.id]);
});
