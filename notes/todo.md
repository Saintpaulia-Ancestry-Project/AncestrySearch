# To Do

One list of what is still open. Built 2026-12-01 from `CLAUDE.md` (To Do, Next steps, Licensing, ANZ, Hector archive) and the
plan notes. Details stay in the files named in each line; tick an item here and add a date when it is done. When something new
comes up, add it here and keep `CLAUDE.md` for decisions and how things work.

## Waiting for other people
- [ ] **Gesneriad Reference Web: ask the Site Editors** to let us HOST resized copies of the species photos. Draft message in
  `notes/gesneriads-species-photos-plan.md`. Until they answer in writing we link only. Record their answer in that plan and in `CLAUDE.md`.
- [ ] **Australian/NZ catalogue** (`source/AV-Australian catalogue.csv`, 520 names not in the database): waiting for permission from the
  Gesneriad Council of Australia and New Zealand. Do NOT import or publish before it is recorded. Plan: `notes/anz-catalogue-plan.md`
  ("Not done yet": only the profile exists, in the private repo).
- [ ] **Hector Wong archive photos:** confirm per-contributor permission before any photo is published (`notes/` and private repo
  `AVAncestry-private`; "used with permission" is not enough on its own). Never publish the CONFIDENTIAL registration applications.

## Licensing (decided 2026-11-23, CC BY-NC-SA 4.0 for data and photos, MIT for code)
- [ ] Tell earlier contributors about the license change (they agreed to CC BY 4.0).
- [ ] Record Hector's group agreement in `notes/`.
- [ ] Name CC BY-NC-SA in the ANZ permission request and in photo permissions.

## Lineage diagram traits (plan: `notes/lineage-diagram-plan.md`)
- [x] Color stripe (24 swatches, bottom band), size code, Show toggles, tooltip, Key drop-down, outline dot/size (built 2026-12-01, uncommitted).
- [ ] User to review the look on real lineages (light and dark), then commit with both sqlite files + xlsx (deploy rule).
- [ ] User to place orchid / fuchsia / lavender (and mauve, lilac) in `data/color_words.csv`; 14 color texts get no stripe (Multicolor, Gray, ...).
- [x] Trait highlighting built 2026-12-01 (Highlight drop-down: 13 color hues + 9 sizes; graph and outline; 41 checks in tests/lineage-traits-test.html).
- [x] Repeated-ancestor badge built 2026-12-01 (×N, graph + outline + Highlight option + Key text; 52 checks in tests/lineage-traits-test.html).
- [x] Species drawn as hexagons 2026-12-01 (+ Key line; 56 checks).
- Not planned: leaf type (decided). The camera marker and the Hybridizer version are listed under the Hybridizer app below.

## Hybridizer app (`site/Hybridizer/`)
- [ ] **NEXT: phone checks of the Hybridizer, installed from the NEW address** (`/Hybridizer/`; pushed 2026-12-02, nothing is held back any more).
  Done so far (user, 2026-12-02): the direct link with a QR code WORKED (scanning included); the shared folder WORKED on an iPad and a Samsung
  Android phone; sharing a file to WhatsApp WORKED; on the PC the new address and a freshly installed app work, the installed app and the browser
  tab are alike, and it opens offline (a first "Loading..." was old cached files mixed with new ones; a hard refresh fixed it and a start-up notice now
  covers it). STILL TO CONFIRM on the phone (Android Chrome, installed app): Install app; the app opens offline; the storage-persistence request;
  the Share menu entry (Web Share Target) opens the Sync page with the preview and imports nothing by itself; a large file through the Share menu;
  the folder permission kept after closing the phone's browser; a Wi-Fi with client isolation (the link should fail with a clear message);
  iPhone "Add to Home Screen" and its storage rules; the lineage view of a seedling with a species parent (hexagon, "(species)") and "(parent only)"
  in the picker on a phone. Details: end of the "Service worker", "Web Share Target" and "Shared folder and direct link" sections of
  `notes/my-crosses-plan.md`. Record each result here and in the memory note `hybridizer-unpushed-phone-test`.
- [ ] **Send a named new hybrid from the Hybridizer to the Saintpaulia Ancestry input system** (added 2026-12-02; NOT designed yet, nothing decided).
  When a seedling gets its name, the person should be able to submit it as a new cultivar with its parentage, without retyping. Ideas to weigh:
  reuse the existing review path (`#/submit` and `#/quick` -> Apps Script receiver -> private Sheet -> `scripts/import_submissions.py`) and its row
  format (parents of official cultivars as `id:<slug>`, hybridizer, description, size, photos, the CC BY-NC-SA permission box); the Hybridizer page's
  security policy allows connections only to its own site (`connect-src 'self'`), so either that is widened for the receiver address or the app hands
  over a file/prefilled form on the Ancestry site instead; decide what is sent (the cross's seed and pollen parents, hybridizer name, date, traits,
  photos), that nothing is sent without a click and a clear preview, and what happens when the name already exists. Check `notes/submission-form-plan.md`
  and `notes/quick-add-plan.md` first.
- [ ] **Remove the forwarding stub `site/mycrosses/`** (index.html, redirect.js, sw.js) once the testers have moved to /Hybridizer/ (renamed 2026-12-02). Until then keep it: old installs and bookmarks use it.
- [ ] **Camera marker on the lineage diagram:** a small camera mark after the name (label suffix, not an image) for cultivars with a hosted
  photo or an AVSA gallery link (tables `images` and `external_photos`); add to the graph, the outline, the Highlight drop-down ("Has a photo") and the Key.
- [ ] **Same lineage treatment in the Hybridizer app lineage view** (graph and outline on the seedling and cross pages, `js/app/lineage.js`,
  `views/lineage.js`): color band (24 swatches, `color_swatch`/`color_swatch2`), size code, Show toggles, tooltip, Key drop-down, Highlight, `×N`
  repeated badge, species hexagon. Reuse `site/lineage-swatches.js` and the same official-database columns; your own crosses have no
  parsed traits unless their color and size are parsed the same way (`scripts/traits_lib.py` has a Python version only: a JS port or
  stored fields are needed). Plan in `notes/lineage-diagram-plan.md`. If the camera marker is built first, include it.
- [x] **Check the app for species wording:** DONE 2026-12-02 (species nodes and hexagons in the lineage, "(parent only)" in the picker; see `site/Hybridizer/CLAUDE.md`). Offline, a species that is a DIRECT parent still reads "official cultivar" (the saved snapshot has no kind).
- [ ] Possible polish (not planned): cut (Ctrl+X) and column/row heading selection in the spreadsheet; an "has this cultivar as an
  ancestor" filter; a legend inside the graph canvas. See "Still to do" in `notes/my-crosses-plan.md`.

## Data
- [ ] **Species:** fill in "Described by" for the 54 species with none, where the describer is known
  (`reports/species_described_by_review.csv`; then load it through `master_edit.py`). Add more species x species crosses as they come up.
- [ ] **Species photos:** more hosted photos of your own species (`scripts/add_images.py`, credit required). The Species page shows the
  first one by sort order. Possible: a camera marker on the Species list for records with photos.
- [ ] **AVML supplements and magazine reports:** 732 cultivars registered 2003-2022 exist only through the supplements and magazine
  reports; only 306 of 1,584 AVML rows match the old sqlite (`reports/inventory_2004_2022_sources.md`).
- [ ] **Registered numbers with no date:** 52 entries from the 1984-85 lists need dates (worksheet
  `AVAncestry-private/AVM/MVL_extracts/missing_reg_search/found_without_date_54.xlsx`; 229 numbers are still missing in total).
- [ ] **Hector Wong archive:** write the index of what is there, then match photos to cultivars (private repo only for the index).
- [ ] New rows can still appear in `reports/outstanding_checks.csv` (empty since 2026-11-16); decide them with
  `apply_check_decisions.py --write`.
- [ ] Re-check the Gesneriad Reference Web image links now and then with a HEAD request (they may move).

## Housekeeping
- [ ] `scripts/test_master_edit.py` fails at "failed merge must restore everything" (a merge that would make a cycle leaves the
  merge half-done; the backup copy was removed from `merge()` to save memory). Fails with and without the 2026-12-01 changes.
  Decide whether to fix `merge()` or relax the test.
- [ ] `reports/submission_import.md` has an old uncommitted change (it is not part of any feature commit).
- [ ] Delete the 468 MB scratch HTML in the 2026-11-15 session's scratchpad (not needed any more).
- [ ] Possible later: `sql.js-httpvfs` if the database grows (now 11 MB + 12 MB).

## Done recently (for context)
- 2026-12-01: species have no hybridizer or ancestry; "Described by", heritage and progeny display, "Hybrid of two species" panel,
  Species page photo and title (`notes/species-plan.md`).
- 2026-11-24: Hybridizer spreadsheet, lineage graph and Family view, stale-snapshot refresh, service worker, Share Target, shared folder, QR link.

## Quick add with many lines and crosses (built 2026-12-01, uncommitted)
- [ ] Live Send of a few lines with `Cross:` and `Sport of:` from `#/quick`, then `check_submissions.py` / `import_submissions.py ingest` on the export (parent flags).
- [ ] Rebuild both sqlite files and the xlsx before the next push (pages quick.md and contribute.md changed).
- [ ] Decide whether a photo-by-filename step is wanted for big lists (not planned). Plan and decisions: `notes/quick-add-batch-plan.md`.
- [ ] Photos page (`#/photos`) and the Quick add photo step: live Send of a few photos, then `import_submissions.py ingest` + `apply --photos-dir` + `add_images.py` on them (notes/photos-plan.md). Rebuild the sqlite files (pages photos.md, quick.md, contribute.md).
- [ ] **Process the first real live submission** (email "New cultivar submission from Graham Goode (1)", 2026-12-01; the live Send works). Follow `notes/admin-submissions-guide.md`:
  download the Inbox CSV to `submissions/inbox/` (git-ignored, has contact details), `check_submissions.py`, decide each row in the Sheet, download the reviewed CSV,
  then `import_submissions.py ingest` and `apply` (add `--photos-dir` and `add_images.py` if it has photos), `build_db.py` (must end "All checks passed."), `export_ancestry_xlsx.py`,
  commit `data/submissions/<id>.csv` plus both sqlite files and the xlsx. Check what it shows about the parent flags and the photo path, and note anything in the guide that was unclear.

