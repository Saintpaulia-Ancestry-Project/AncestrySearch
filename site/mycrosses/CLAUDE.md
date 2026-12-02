# Saintpaulia Hybridizer (site/mycrosses/)

A separate PWA inside the same repo and the same Pages deploy: records of the user's own crosses and seedlings (IndexedDB), joined
to the official ancestry (in-memory sql.js on the official database). No server, no accounts. Live at /mycrosses/. Language rules, US English
and the licensing decisions in the root CLAUDE.md apply. The Hybridizer's users' own data stays theirs.

## Boundary with the Search app
- The ONLY interface is the official database: `docs/official-db-contract.md`, checked by `scripts/hybridizer_contract.py` (run by `build_db.py`).
  Keep it in step when the Hybridizer reads something new.
- It imports no JS from `site/` outside this folder. `../vendor/` (sql.js, Cytoscape, dagre, qrcode, jsQR) is shared; paths are listed in `precache.json`.
- Do not edit the Search app's files (`site/app.js` etc.) for Hybridizer work, nor these files for Search work, unless the contract says so.

## Commands (Node is at C:\Program Files\nodejs, not on the shell PATH)
- Unit tests: `node --test site/mycrosses/test/` (123). Browser checks (headless Edge, with `python scripts/serve.py --port 8765 --no-browser` running;
  `offline`, `share` and `sync-routes` start what they need): `node site/mycrosses/tools/<name>-e2e.mjs <screenshot folder>`.
- When a file is added to or removed from this folder: `python scripts/make_precache.py` (the offline list; a test and the Pages workflow check it).
- Icons: `scripts/make_hybridizer_icons.py`.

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
shows "(parent only)" in the picker, not "(stub)" (`kindLabel` in official.js). Unit-tested; NOT yet looked at in a browser (the headless-Edge checks
`lineage-e2e` / `picker-e2e` failed to start here with ERR_CONNECTION_REFUSED on module loads, also on the unchanged code: cause not found).
Local commits are held until the user has tested on a phone (see the memory notes).
