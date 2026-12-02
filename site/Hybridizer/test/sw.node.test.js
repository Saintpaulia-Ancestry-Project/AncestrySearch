// The service worker's request rules, the precache list and the manifest. (The worker itself runs in a browser: tools/offline-e2e.mjs tests it there.)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";
import "../js/app/sw-rules.js";

const R = globalThis.SWRules;
const APP = "https://example.org/AncestrySearch/Hybridizer/", SITE = "https://example.org/AncestrySearch/";
const kind = (u, m = "GET") => R.classify(u, m, APP, SITE);
const here = (p) => fileURLToPath(new URL("../" + p, import.meta.url));

test("classify: the app and its libraries are 'shell', the two database files are 'official-db', everything else is left alone", () => {
  assert.equal(kind(APP), "shell");
  assert.equal(kind(APP + "index.html?db=x"), "shell");
  assert.equal(kind(APP + "js/app/main.js"), "shell");
  assert.equal(kind(SITE + "vendor/sql-wasm.wasm"), "shell");
  assert.equal(kind(SITE + "avancestry.sqlite"), "official-db");
  assert.equal(kind(SITE + "avancestry-old.sqlite?v=2026-11-23%2015%3A49%3A50"), "official-db");
  assert.equal(kind(SITE), "pass", "the main site's own pages are not ours");
  assert.equal(kind(SITE + "app.js"), "pass");
  assert.equal(kind(SITE + "downloads/AfricanVioletAncestry.xlsx"), "pass");
  assert.equal(kind("https://cdn.jsdelivr.net/gh/Saintpaulia-Ancestry-Project/AncestrySearch-images@main/thumbs/x.webp"), "pass", "other origins are never touched");
});

test("classify: only GET is handled, and test pages and scripts are never stored", () => {
  for (const m of ["POST", "HEAD", "PUT", "DELETE"]) assert.equal(kind(APP + "index.html", m), "pass");
  assert.equal(kind(SITE + "avancestry.sqlite", "HEAD"), "pass", "the cheap version check must reach the server");
  for (const p of ["tools/app-e2e.mjs", "test/suite.js", "sync-test.html", "package.json"]) assert.equal(kind(APP + p), "pass", p);
  assert.equal(kind("not a url"), "pass");
});

test("the cache names are versioned and the marker lives in the data cache's own name space", () => {
  assert.match(R.SHELL_CACHE, /^hybridizer-shell-v\d+$/); assert.match(R.DATA_CACHE, /^hybridizer-data-v\d+$/);
  assert.ok(R.MARKER_NAME.startsWith("__hybridizer__/"));
});

test("precache.json lists every file the app needs, and nothing that does not exist (run: python scripts/make_precache.py)", () => {
  const list = JSON.parse(readFileSync(here("precache.json"), "utf8")).files;
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const app = (x) => x.split(sep).join("/");
  const mustHave = [...walk(here("js")), ...walk(here("css")), ...walk(here("icons")), here("index.html"), here("manifest.webmanifest"), here("favicon.ico")].map((p) => app(relative(here("."), p)));
  const missing = mustHave.filter((f) => !list.includes(f));
  assert.deepEqual(missing, [], "files missing from precache.json: run python scripts/make_precache.py");
  const gone = list.filter((f) => { try { statSync(join(here("."), f)); return false; } catch { return true; } });
  assert.deepEqual(gone, [], "precache.json lists files that do not exist: run python scripts/make_precache.py");
  assert.ok(list.some((f) => f.endsWith("sql-wasm.wasm")) && list.includes("index.html"));
  assert.ok(!list.some((f) => /^(tools|test)\//.test(f) || f === "sw.js" || f === "sync-test.html"), "test pages, tools and the worker itself are not listed");
});

test("the manifest is installable: name, start address, standalone display, 192 and 512 icons that exist", () => {
  const m = JSON.parse(readFileSync(here("manifest.webmanifest"), "utf8"));
  assert.equal(m.name, "Saintpaulia Hybridizer"); assert.equal(m.display, "standalone"); assert.equal(m.start_url, "./"); assert.equal(m.scope, "./");
  assert.deepEqual(m.icons.map((i) => i.sizes).sort(), ["192x192", "512x512"]);
  for (const i of m.icons) assert.ok(statSync(here(i.src)).size > 1000, i.src);
  assert.ok(readFileSync(here("index.html"), "utf8").includes('rel="manifest"'));
});

test("share target: the manifest posts a multipart file (zip, or text because the app's own Share button sends .zip.txt) to an address inside the worker's scope", () => {
  const m = JSON.parse(readFileSync(here("manifest.webmanifest"), "utf8")), st = m.share_target;
  assert.equal(st.method, "POST"); assert.equal(st.enctype, "multipart/form-data");
  assert.equal(new URL(st.action, "https://example.org/AncestrySearch/Hybridizer/").href, "https://example.org/AncestrySearch/Hybridizer/" + R.SHARE_PATH, "the manifest and the worker agree on the address");
  const accept = st.params.files[0].accept; assert.equal(st.params.files[0].name, "file");
  for (const a of ["application/zip", "text/plain", ".zip"]) assert.ok(accept.includes(a), a);
  assert.match(R.SHARE_CACHE, /^hybridizer-share-v\d+$/, "named hybridizer-*, so the Clear button removes it too");
  assert.equal(kind("https://example.org/AncestrySearch/Hybridizer/" + R.SHARE_PATH, "POST"), "pass", "the share is answered by its own handler, not the file rules");
});
