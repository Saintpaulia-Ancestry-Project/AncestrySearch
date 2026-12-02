# Saintpaulia Hybridizer (site/Hybridizer/)

A separate PWA inside the same repo and the same Pages deploy: records of the user's own crosses and seedlings (IndexedDB), joined
to the official ancestry (in-memory sql.js on the official database). No server, no accounts. Live at https://saintpaulia-ancestry-project.github.io/AncestrySearch/Hybridizer/ (the folder name is case sensitive on Pages).
Renamed from /mycrosses/ on 2026-12-02: `site/mycrosses/` now holds ONLY a forwarding stub (index.html + redirect.js keep the query and #/route; sw.js retires the old service worker and its stored files, never the records, which live in IndexedDB for the whole site). Installed copies must be installed again from the new address. Delete the stub folder once the testers have moved. Language rules, US English
and the licensing decisions in the root CLAUDE.md apply. The Hybridizer's users' own data stays theirs.

## Boundary with the Search app
- The ONLY interface is the official database: `docs/official-db-contract.md`, checked by `scripts/hybridizer_contract.py` (run by `build_db.py`).
  Keep it in step when the Hybridizer reads something new.
- It imports no JS from `site/` outside this folder. `../vendor/` (sql.js, Cytoscape, dagre, qrcode, jsQR) is shared; paths are listed in `precache.json`.
- Do not edit the Search app's files (`site/app.js` etc.) for Hybridizer work, nor these files for Search work, unless the contract says so.

## Commands (Node is at C:\Program Files\nodejs, not on the shell PATH)
- Unit tests: `node --test site/Hybridizer/test/` (123). Browser checks (headless Edge, with `python scripts/serve.py --port 8765 --no-browser` running;
  `offline`, `share` and `sync-routes` start what they need): `node site/Hybridizer/tools/<name>-e2e.mjs <screenshot folder>`.
- Browser checks showing ERR_CONNECTION_REFUSED on module loads mean TWO servers were bound to the same port (Windows allowed that until `scripts/serve.py` was fixed 2026-12-02;
  it now refuses to start twice, and serves each connection in its own thread). Stop the old `serve.py` processes, then retry.
- When a file is added to or removed from this folder: `python scripts/make_precache.py` (the offline list; a test and the Pages workflow check it).
- Icons: `scripts/make_hybridizer_icons.py`.
- Start-up safety net: `js/app/boot-watchdog.js` (a plain script, because the security policy allows no inline scripts and modules may be what failed). If the first screen is
  not drawn after 8 s it adds a notice INSIDE `<main>` (the app wipes it when it draws) with two repairs: re-fetch every file in precache.json uncached then reload, or remove the
  service worker and `hybridizer-*` caches then reload (records in IndexedDB are never touched). Reason: after an update the browser may mix old cached files (the server's
  max-age is 10 minutes) with new ones. Test: `node site/Hybridizer/tools/watchdog-e2e.mjs <screenshot folder>` (blocks main.js to simulate the failure).

## Where things are
- `js/core` (records, ids, adapters), `js/sync` (zip sync file, merge, folder/link transfer, pairing), `js/app` (views, official DB, lineage, offline).
- Decisions and history: `notes/my-crosses-plan.md` (open ideas at the end of each section; 'Home page and live deploy' if a deploy fails),
  `docs/hybridizer-data-model.md`, `docs/sync-format.md`.

## Status (2026-11-24: the planned list is COMPLETE)
Data layer, sync file, Home, crosses, seedlings, parent picker, editable spreadsheet (range selection, trait editing, Family view), lineage graph and
outline, stale-snapshot refresh (renamed parents via `id_redirects`), service worker/offline copy/install, Web Share Target, shared folder (Route A) and
direct link with QR code (Route B). 8-digit pairing is DROPPED (needs a server).
Species wording CHECKED 2026-12-02 against the root CLAUDE.md 'Species records': the picker never shows a hybridizer for a species; an official species
parent is a `species` node in the lineage (outline note "(species)", hexagon in the graph, legend line), never "official cultivar"; a parent-only name
shows "(parent only)" in the picker, not "(stub)" (`kindLabel` in official.js). Unit-tested and looked at in headless Edge (lineage-e2e, picker-e2e pass; the
species graph draws hexagons, screenshot checked). Offline, a species that is a DIRECT parent still reads "official cultivar" (the saved snapshot has no kind).
Local commits are held until the user has tested on a phone (see the memory notes).
