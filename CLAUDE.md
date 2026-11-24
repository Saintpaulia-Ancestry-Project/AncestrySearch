# Saintpaulia Ancestry

## Goal
Turn an Excel spreadsheet and a SQLite database of African violet (Saintpaulia)
cultivars into a searchable online database. Others must be able to download the
database and front end, run it locally, and add their own hybridizing projects
and data. The site has two purposes:
1. Heritage search: African violet ancestry, lineage graphs, sports families.
2. Cultivar description list: browse/search cultivars by description,
   registration data, photos.
The core data point is the **cultivar name**.

## Language
- US English everywhere (schema, UI, descriptions): color, hybridizer, etc.
  The AVSA (African Violet Society of America) is the international registry.
- Source data uses UK spellings in places (SQLite columns `Hybridiser`, `Colour`);
  map them to US names on import. Never alter source text values.
- Terminology: **cultivar**, not "plant".

## Architecture decisions
- SQLite file is the single source of truth, built from Git-tracked CSVs in data/.
- Online: static site on GitHub Pages, SQLite in the browser (sql.js, or
  sql.js-httpvfs if the DB grows). Read-only. Images served via jsDelivr.
- Search: SQLite FTS4 (NOT FTS5: no sql.js build includes FTS5) over name, hybridizer,
  descriptions; no bm25, so the UI ranks name matches first; plus filterable
  columns (size class, registration year, sport or not, hybridizer).
  Lineage: recursive CTEs. Graph drawing: Cytoscape.js or D3.
- Front end has two entry points (cultivar browser/search, lineage view) that
  link to one shared cultivar page (description, registration, images,
  ancestry, sports family).
- Local: same front end plus a small launcher. User data lives in a separate
  mydata.sqlite, ATTACHed to the main DB; views union the two. IDs are slugs/UUIDs
  so user records never collide with official ones.
- Contributions: users export CSV and submit by pull request or form. A
  contributed cultivar may have a description with no ancestry, or vice versa.
- Keep it lightweight; no server-side write infrastructure for the hosted site.

## Source data (in source/, read-only, never edit)
**HISTORICAL SOURCES (decided with the user):** source/AfricanVioletAncestry.sqlite and source/AfricanVioletAncestry.xlsx are
historical records that will never change. Whatever is decided and imported from them is not imported again (see
notes/freeze-plan.md, phase 2); only work still to be decided goes to reports/outstanding_checks.csv.
### AfricanVioletAncestry.xlsx
- 6 sheets. Verified: `Name`, `Hybridizer`, `Seed Parent`, `Pollen Parent` hold
  identical records (3,025 rows each, only sort order/formatting differ). Import
  only `Name` (columns: Timestamp [hidden], Plant Name, Seed Parent,
  Pollen Parent, Hybridizer, Notes). Timestamps exist on only 67 rows.
- `about Saintpaulia Ancestry Proj`: project history prose; used as the site's
  project-history page.
- `Sports`: OUT OF SCOPE (superseded by the SQLite below).
### AfricanVioletAncestry.sqlite
- `Varieties` (1,298 rows; `SportsVarieties` is a copy): Name, Sport Parent,
  Hybridiser, Variety (size class), Colour, Bloom, Foliage, AVSA Registration,
  Date registered (m/d/yyyy text). Seed/Pollen Parent, Notes, Country,
  Available in are empty. `AVMVarieties`, `cultivar_main` are empty (ignore).
- Source for sports links, registration, size class and descriptions.
- Only ~269 names overlap with the xlsx `Name` sheet: records may have ancestry
  only, description only, or both.

### AV-MasterLIstSupplements/ (added after the above; scope under discussion)
- 2010-2019/: per year a PDF, per-page .txt, and AVML<year>.xlsx with the SAME 14
  columns as SQLite `Varieties`. 1,584 rows, 1,470 distinct names; no seed/pollen
  parents or sport parents. Notes column = provenance ("From the YYYY supplement",
  prefixes like "(Russ/Ukr)", "(DAVS 2010)", "(ANZ 659, 2009)").
- MasterListBook/: 180 OCR .txt pages of the 1963 AVSA "Master List of African
  Violets, 1935 to 1963" (Rector/Wright). Unstructured OCR text: NAME (Hybridizer)
  REG. - description. Needs parsing; not yet decided whether to import.

## Review decisions (reports/review/*.csv, filled in by the user; import must read these)
- sqlite_duplicates.csv: keep NameID 2156, 1732, 1804, 1419, 1518; drop 2157, 2375,
  2477, 1557, 2712. Where sources disagree on sport parent the SQLite wins
  (more recent); keep the xlsx value as a note.
- hybridizer_mapping.csv: `decision` column overrides `proposed_person(s)`.
  Organizations (e.g. Guelph University, Dibleys Nurseries) are people rows with
  the same registration rights as persons. "Species" stays as is (species get their
  own classification system later).

## Schema (starting point)
- people (id, name, country, aliases)
- cultivars (id slug, name, kind, sport_of_id, size_class, color, bloom_description,
  foliage_description, registration_no [unique when not null], registered_date
  [ISO], description, notes, source [xlsx|sqlite|both], source_row, added_at,
  authority [species only: who described it, "Described by"; see 'Species records'])
  - kind: cultivar | stub | seedling | species | unknown. The cultivar list
    shows kind=cultivar by default; the lineage graph shows all kinds.
  - color/bloom/foliage stay free text for now (structured fields later).
  - Names are not unique; slug gets a disambiguator when needed.
- cultivar_hybridizers (cultivar_id, person_id): many-to-many for co-hybridizers.
- parentage (child_id, parent_id, role seed|pollen|unordered, certainty
  known|assumed|unsure, raw_text). Placeholders produce no row; the original
  cell text is kept in raw_text.
- cultivar_links (cultivar_id, url, kind) for photo folders and web pages.
- images (cultivar_id, file, caption, credit NOT NULL, sort_order, width, height, source_url, added_at):
  metadata only. The files live in a separate repository (see Photos below).
- Parents with no row of their own become stub cultivars.
- Sports use `sport_of_id` (single parent, no seed/pollen split).

## Import rules
- Trim and normalise names (whitespace, NBSP, curly vs straight apostrophes,
  case); flag near-duplicates for human approval (never auto-merge fuzzy matches).
- Treat blank, "?", "—", "unknown", "(unreadable)", "(not listed)",
  "? (lost info)" as no parent, not as a cultivar.
- Numbered/named seedlings ("Seedling 136B") are kept as kind=seedling records.
- Short code names used as plant names in the Name sheet (2F, 3A, 69K, EW-7, FP8Y8, MB5) stay
  kind=cultivar (user decision); only n-nn-n codes and names starting "Seedling" become seedlings.
- Chiffon Prince and Chiffon Princess are separate cultivars (user decision).
- "Species" hybridizer stays as a people row for now (user will edit later).
- The 10 exact-duplicate xlsx records collapse to one each. Names that repeat
  with differing content are flagged for review.
- Pollen cell "sport of" and "X Sport" parents -> sport_of_id; cross-check
  against the SQLite Sport Parent column. (Confirm with user before relying on it.)
- Flag hybridizer spelling variants (e.g. Lebetskaia/Lebetskaya, Rienhardt forms).
  SQLite uses "Surname, Initial"; xlsx uses "Surname, Given".
- Embedded crosses in parent cells ("[A x B]") are kept as raw_text; decide
  handling after review.
- Keep Notes as free text until patterns deserve their own columns. Links in
  Notes go to cultivar_links.

## Repo layout
data/ (the master CSVs), scripts/ (master_edit.py, apply_check_decisions.py, import_submissions.py, build_db.py, scripts/archive/),
reports/ (generated inspection reports), site/ (front end, built .sqlite,
images/), source/ (originals), notes/, README.md. `.venv/` is local only.

## Status
**PIPELINE NOW (phase 2 done, notes/freeze-plan.md): the master CSVs in data/ are hand-maintained and edited only through
scripts/master_edit.py, scripts/apply_check_decisions.py and scripts/import_submissions.py. Routine run:
`[apply_check_decisions.py --write] -> import_submissions.py apply -> build_db.py (must end "All checks passed.") ->
export_ancestry_xlsx.py`. import_excel.py and the scripts that fed it are ARCHIVED in scripts/archive/ (they would overwrite
the master; see scripts/archive/README.md); every "pipeline order ... import_excel.py ..." and review-file statement below is
HISTORY of how the master was made. The decided review files are in reports/decision_history/; the reports of the one-off sources are
in reports/historical/ (layout: reports/README.md); only outstanding_checks and submission_import.md stay at the top of reports/.**
- scripts/inspect_excel.py, scripts/propose_review.py: done (reports/).
- scripts/import_excel.py: done; writes data/*.csv + reports/import_flags.csv and
  import_summary.md. Reads reviewer decisions from reports/review/ (re-runnable;
  hybridizer_mapping.csv gets a `final_person(s)` column; variant-spelling merges are decided in
  name_corrections.csv, applied on the next run).
- Raw PDFs and OCR page text are git-ignored; cleaned data derived from them is not.
- Site text pages live in data/pages/<slug>.md (first line `# Title`, then paragraphs, `## ` headings,
  `- ` lists, **bold**, `code`, [links](url)); build_db.py loads them into the `pages` table. The
  Project history page (about.md) was rewritten by hand; it is NOT generated from the source xlsx.
- Site icon: cropped from source/lf3h_chlv_161216.jpg, a free-to-use illustration by brgfx from
  Magnific free vectors (https://www.magnific.com/free-vector). No attribution required (per user).
  Regenerate with scripts/make_icons.py (needs Pillow).
- Photos (decided with the user): files are hosted in a SEPARATE public repo
  Saintpaulia-Ancestry-Project/AncestrySearch-images, served through the jsDelivr CDN (base URL stored
  in the DB as meta.image_base_url; override with build_db.py --image-base-url). Layout there:
  photos/<cultivar-id>-<n>.webp (longest side 1600) and thumbs/<same name> (longest side 400).
  Metadata is data/images.csv (single source of truth; credit is REQUIRED on every photo).
  scripts/add_images.py FOLDER --credit NAME matches filenames to cultivars (exact name after
  normalising; never guesses), resizes, strips EXIF/GPS, skips duplicates, writes images.csv.
  Sources expected: user's own collection, contributors, hybridizers' Drive folders (19 cultivars
  currently link to Drive photo albums; they stay plain links until imported). First batch < 500.
  The images repo does not exist yet: the user creates it; clone it next to this folder (or set
  AV_IMAGES_REPO). jsDelivr caches @main for hours: purge via cdn.jsdelivr.net/gh/... if needed.
  Front end: gallery + enlarge viewer on the cultivar page, thumbnails and a Has photo filter in search.
- 1963 Master List (decided with the user). TWO independent OCRs: OCR 1 = HathiTrust page text in
  source/AV-MasterLIstSupplements/MasterListBook (raw, git-ignored; parsed by parse_masterlist1963.py, whose
  descriptions are often scrambled); OCR 2 = source/AVML1963_import.csv (re-read from the page images by the user;
  structured, with descriptions, intro year, HathiTrust page links). scripts/merge_masterlist1963.py uses OCR 2 as the
  primary text and OCR 1 as the cross-check, writes data/masterlist1963.csv (name, originator, REG., section, page,
  description, kind, ocr_check) and reports/masterlist1963_ocr_merge.md. A description is published only when the OCRs
  agree (verified / ocr1 incomplete / ocr1 had neighbour text) or a person corrected it in the review file. The
  source CSV's ocr_reviewed flag was set by a Claude session, NOT a person, and earns no shortcut. ~170 'unresolved'
  ones are WITHHELD and listed in reports/review/masterlist_ocr_review.csv with a page-scan link (also name,
  originator and registered-flag disagreements and entries found in only one OCR). Fill corrected_* or use=drop/keep
  there and re-run the merge. Names/descriptions inside the book's series lists and the 'No Description Available'
  lists come from OCR 1 only (names, no description). Scan sequence on HathiTrust = printed page + 2.
  IMAGE CHECK (done by Claude, source/PageImages = 175 page scans, git-ignored, 889 MB): every row of the review
  file was resolved by reading the scan (or by a mechanical rule). reports/review/masterlist_ocr_review.csv now has
  row_id (n<j> = entry j of AVML1963_import.csv, o<i> = OCR 1-only entry), corrected_name / _originator /
  _description / _registered, use, and check_status (claude: image agrees with OCR 1/2 | transcribed from image,
  please check | resolved by rule). Rows whose status says "please check" (36) are listed with scan links in
  reports/masterlist1963_needs_human.md: a person should verify those. Final ocr_check values in
  data/masterlist1963.csv: verified / ocr1 incomplete / ocr1 had neighbour text (OCRs agree), image-checked,
  image-transcribed (please check), series member (name only), ocr2 only, name list.
  HUMAN REVIEW (done by the user in reports/masterlist1963_human-review.md, applied with check_status
  "human: reviewed by the user"): all 36 "please check" rows are resolved. Decisions: (1) the user's wording is used
  AS WRITTEN even where it differs from the printed book (e.g. 'Pink double blossom', 'Girl foliage' for AVON,
  BEHNKE'S DOLLY MADISON, BEHNKE'S MARTHA WASHINGTON, BURGUNDY VELVET, DOLLY VARDEN (Hammond); the printed text is
  shorter, so those descriptions intentionally differ from the scan); (2) the originator is NOT part of the
  description text (BLUE CHARM: 'An improved Blue Delight.', originator Ulery); (3) the 11 LONGIFOLIA series names are
  left out (no description); (4) obvious typos (folliage, Redish) are fixed; (5) REG. printed on the page = registered
  (DOLLY MADISON, MARTHA WASHINGTON, LOLLIPOP).
  Lesson: the new OCR sometimes merged two entries (e.g. GYPSY MAIDEN + GYPSY MISS) and swapped descriptions
  between same-name entries (SNOWFLAKE x6, DOLLY VARDEN x3); same-name entries must be checked individually.
  import_excel.py then adds each plant as its own record: the same name+originator is one plant only when the
  descriptions agree (five different Amour plants), shown with everything else (user choice). A book entry joins an
  existing record automatically only when the originator agrees (28); every other name match is in
  reports/review/masterlist_matches.csv (decision column: `join`; includes the 1963 description). Book originators
  are kept as text (hybridizer_raw), not people. Species (16) become kind=species. Record ids for reused names carry
  the originator (stardust-madison). Columns: registered_1963, masterlist_1963, description.
  ORIGINATORS GIVEN AS TEXT (decided with the user): (1) a parent cell written 'Name (Originator)' (and
  'Sport of 'Name' (Originator)') is read as a name plus an originator: it is the existing record when the
  originators agree, else a separate parent record carrying the originator; a name match with no known hybridizer
  goes to reports/review/parent_originator_matches.csv (decision `join`). (2) The 1963 book's 509 originator strings
  (and bracketed parent originators) become people exactly as printed, so hybridizer pages exist; they are linked to
  an existing person ONLY where reports/decision_history/originator_mapping.csv says so (decision `link`, or type the
  person's name(s) separated by ;), because a 1960s originator and a modern hybridizer can share a surname. The `kind`
  column there (person/organization) is editable. 'A & B' / 'A and B' split into two people; 'A&R' does not.
  Pipeline order: parse (cross-check only) -> merge_masterlist1963.py -> import_excel.py -> build_db.py.
  Search page: the checkbox "Exclude names found only in the 1963 Master List" is ON by default (URL param
  old=1 turns it off). It hides records whose only source is the 1963 list (view column only_1963), not the
  28 that joined other records. A hint offers the hidden matches when a search finds some.

- scripts/build_db.py: done; builds site/avancestry.sqlite from data/*.csv (tables,
  FTS4 `cultivars_fts`, views `edges`/`v_cultivar_list`/`v_parents`/`v_children`),
  validates (FKs, integrity, ancestry cycles, query templates) and writes
  site/queries.sql (search, ancestors, descendants, sport family, cultivar page).
- Pipeline: `import_excel.py` then `build_db.py`. Review inputs live in reports/review/
  (sqlite_duplicates, hybridizer_mapping, data_corrections, parent_corrections, name_corrections).
  name_corrections.csv (cultivar, new_name, reason) corrects a cultivar's SPELLING: the new name is shown, both spellings are
  accepted in every source from then on, the id never changes, and the old spelling stays in the notes (searchable).
  Use it whenever a misspelling is reported (add one row; re-run the pipeline). parent_corrections.csv (cultivar, role seed|pollen, value, reason) overrides one parent cell of the xlsx `Name` sheet
  before the parentage is built (the original cell text is kept in the cultivar's notes). Full pipeline order:
  import_excel.py -> import_submissions.py apply -> build_db.py -> export_ancestry_xlsx.py (running import_excel.py
  alone drops the submitted cultivars from data/).
- data/description_split.csv (ONE-TIME result, reviewed by the user): color / bloom_description / foliage_description
  split out of the 1963 Master List `description` text (description itself unchanged; ~10,600 cultivars). The script
  that made it was deleted, so this file is now hand-maintained data: edit it directly. build_db.py fills those three
  fields from it only where the cultivar's own field is empty (source/contributor values win).
- Parents named "X Sport" are literal parent names; never infer a sport link or a
  sport's name from them (decision by user). Explicit sport markers only.

- site/ front end prototype: index.html, app.js, style.css, vendor/ (sql.js 1.12.0,
  Cytoscape 3.30.2, dagre, cytoscape-dagre, all vendored so it runs offline). Routes:
  #/ search, #/c/<id> cultivar + lineage graph, #/p/<id> hybridizer, #/about.
  Run locally: `python scripts/serve.py` (the DB cannot load from a file:// page).
  Graph caps fan-out at 8 children per parent ("+N more"); full lists are on the page.
  Tested with headless Edge screenshots only (no automated JS tests, no Node here).
  Lineage section (cultivar page): tabs Ancestors | Descendants | Both, a generations selector per direction
  (including All), and an Outline | Graph toggle. Outline = collapsible indented tree (every generation, branches
  drawn lazily, repeated ancestors link back to their first appearance, 'Open all' asks above 250 links); it is the
  default on screens <= 700px wide. The phone graph uses a tall canvas and a minimum readable zoom centered on the
  focus cultivar. Caps (8 children per parent, two-generation fallback) apply to the graph only.

- Lineage diagram traits (notes/lineage-diagram-plan.md; built 2026-12-01): scripts/traits_lib.py parses `color` into up to two of 24
  fixed swatches (data/color_words.csv is the editable word list; no recognized color = no stripe) and `size_class` into M/SM/SS/S/L/MT/SMT/ST/T;
  build_db.py stores them as cultivars.color_swatch, color_swatch2, size_code. site/lineage-swatches.js holds the palette and size key
  (scripts/test_traits.py checks it against the parser). The graph draws a 6 px bottom band + size on a second label line, the outline a dot + chip;
  Show: Color / Size toggles, a tooltip (hover / long-press) and a 'Key to colors and abbreviations' drop-down. NO leaf type (user decision).
  Tests: `python scripts/test_traits.py`, `scripts/run_browser_test.py tests/lineage-traits-test.html`. Highlight drop-down (color hue or size; everything else fades; graph and outline; not remembered). Repeated-ancestor badge: '×N' after the size when a cultivar is reached by N routes in the lineage shown (routeCounts in app.js; also in the outline and as a Highlight option). Species nodes are hexagons. Open: Hybridizer app.

- scripts/export_ancestry_xlsx.py: writes site/downloads/AfricanVioletAncestry.xlsx (COMMITTED so local clones have
  it; the Pages workflow also regenerates it; needs openpyxl. Re-run after every build_db.py that changes data). Sheets: Ancestry (every cultivar with >=1 parentage row; seed/pollen/other
  parent columns, '(unsure)'/'(assumed)' marks uncertain parents), Sports (every sport with its parent), About
  (date, counts, legend, CC BY 4.0). Listed on the #/downloads page (DOWNLOADS array in app.js; intro text in data/pages/downloads.md); the
  button appears only if the file exists.

- AVSA Sports page (source/African Violet Sports - African Violet Society of America.html, the original source of the
  sports data): scripts/import_sports_page.py parses it and writes data/sports_page.csv (description + any bloom/foliage/size
  value where the page disagreed) and the review log reports/historical/sports_page/sports_page_conflicts.csv. build_db.py applies it: THE PAGE
  WINS (decided with the user). Matches by registration number + exact name (hybridizer / equal text to break ties; name
  mismatches fall back to the registration number and are logged). Pipeline order: import_excel.py ->
  import_sports_page.py -> build_db.py. Fill `decision` in the log to record later reviews.

## Before every push to main (deploy rule)
Pushing to main deploys the site. The Pages workflow rebuilds the database and spreadsheet itself, but local
clones use the COMMITTED copies, so whenever data/, scripts/build_db.py or the export changed, before pushing:
1. `python scripts/build_db.py` (must end with "All checks passed.")
2. `python scripts/export_ancestry_xlsx.py`
3. Commit site/avancestry.sqlite and site/downloads/AfricanVioletAncestry.xlsx with the data change.
Claude: remind the user of these steps (and do them, with approval to commit) whenever they ask to deploy or push.
Never push without being asked.

## To Do
**The open-items checklist is notes/todo.md (kept up to date; tick items there). The entries below are the decisions and history behind them.**
- **reports/outstanding_checks.csv: EMPTY (as of 2026-11-16).** The last 41 rows were decided with the user: the 34 `same name, hybridizer
  differs or unknown` rows = `separate`; the 7 `spelling near-miss` rows (Angel Wing, Diedre, Helen, Jeanie, Lorena, Westwinds' Royal Frills,
  Golli G) = `different` (imported under their own spelling). No First Class lookup is needed any more. New checks can still appear
  in that file; decisions go through `apply_check_decisions.py --write` as before.
- **AVSA Photo Gallery link-out: FINISHED 2026-11-17 (decided with the user: the 185 open review rows will NOT be reviewed; we go with what we have).** data/external_photos.csv
  holds the 2,757 AVSA links (auto + the 70 decided rows); cultivars with no link just have none. The review files are history in
  reports/historical/avsa_gallery/ (git-ignored: they hold AVSA captions, never publish), the matching script is scripts/archive/match_avsa_gallery.py (cannot run: the saved
  pages are gone), plan in notes/avsa-gallery-plan.md. The 468 MB scratch HTML in the 2026-11-15 session's scratchpad is not needed any more (delete when convenient).
  We link only: never copy AVSA images or captions. Links use https://africanvioletsocietyofamerica.org/look/photo-gallery/<letter>/[<page>/]#envira-gallery-item-<id>.
- **Search speed/precision + advanced search: DONE 2026-11-17 (not committed yet; user to try it).** Cause of the slowness: counting through the
  view v_cultivar_list took 5-60 s per search; build_db.py now materializes it as table `cultivar_list` (FTS docid = its rowid; the view stays),
  search joins on rowid and counts all hidden groups in ONE query (now ~5 ms in sqlite), stats/sizes are cached. Several words: names containing ALL
  the words are shown (phrase first, other order after, e.g. "Pink Baby"); if there are any, a note offers "Show N more" (`wide=1`: descriptions,
  hybridizer, notes); no name match falls back to the old any-field search. FTS4 column filters must be UNQUOTED (`name:baby*`; `name:"x"` matches
  nothing). Advanced search page `#/advanced` (params nm, hy, co, tx, y1, y2, sd, po, pa, rg, sort) feeds the same results page, with filter chips.
  Tested with headless Edge dump-dom only; the DB grew ~3.4 MB (38 MB). Possible later: sql.js-httpvfs if size matters.
- **Species photo link-outs (Gesneriad Reference Web): LINKS DONE 2026-11-17 (64 links, 34 species records, max 3 each; plan in notes/gesneriads-species-photos-plan.md).**
  Rows are in data/external_photos.csv (source `gesneriads-reference-web`; new columns credit, license, description, page_url, sort_order; credit/license only
  where the taxon page states them). Direct image-file links (they may move: re-check with a HEAD request now and then). Cultivar page shows them under their own
  heading; About page has a "Species photo links" bullet. STILL OPEN: the message to the Site Editors (draft in the plan) asking to HOST resized copies; until they
  answer in writing we link only. Record their answer in the plan and here. Not done: a camera marker on the #/species page.
- **Database load time: DONE 2026-11-18 (uncommitted until the user says so; notes/search-index-size.md).** The search index is contentless and the database is split in
  two files: site/avancestry.sqlite (11 MB, everything except the names hidden by default) and site/avancestry-old.sqlite (the 1963-only and old supplement-only
  names, loaded in the background and ATTACHed). `build_db.py --full` writes one complete file. The page shows a download progress bar. Commit BOTH sqlite files with a data change.
- **AVML 2010-2019 supplements: notes DONE** (decided with the user): every cultivar listed in them has "Listed in the AVSA Master List
  supplement YYYY." (years, comma separated) added to its notes by import_excel.py; the raw codes in source_note (Russ/Ukr, DAVS, ANZ,
  TX Hyb, Western) are left as they are. Still open: only 306 of the 1,584 AVML rows match a record from source/AfricanVioletAncestry.sqlite;
  732 cultivars registered 2003-2022 exist only through the supplements/magazine reports (reports/inventory_2004_2022_sources.md).
- **Hector Wong archive** (source/Hector Wong Archive - SAP Saintpaulia Ancestry Project/, LOCAL ONLY, git-ignored,
  never published): the contents of Hector Wong's Google Drive for this project (~1,200 files, 275 MB: ~1,035 jpg,
  80 pdf, 31 msg, plus doc/docx/xls/xlsx/htm/png/txt). Top-level folders: Start of the project (1990s);
  CONFIDENTIAL AVSA Registration Applications (no. 9068 2001 to no. 10630 2013); Continuation of the project (2013s);
  Hybridizers participating; In the News; Photo contributions (SAP photos used with permission).
  (1) Go through it and write an index of what is there (folder, file, type, what it holds, usefulness).
  (2) Derive images for cultivars where possible: match photos to cultivars, then import with
  scripts/add_images.py (credit is REQUIRED per photo; "used with permission" must be confirmed per contributor
  before anything is published). Never publish or quote the CONFIDENTIAL registration applications.
  PRIVATE REPO (decided with the user): reports, indexes and notes about this archive go in the separate LOCAL-ONLY
  git repo C:\source\AVAncestry-private\ (no remote, never add one; see its README.md; hector-archive/overview.md
  is the first listing). Do NOT write archive reports into this public repo's reports/ or notes/. Only publishable
  results (data/images.csv, resized photos) come here, after per-contributor permission is confirmed.
  The CONFIDENTIAL registration applications folder was empty when downloaded.

## Species records (decided with the user, 2026-12-01)
Species (kind=species, 81 records; notes/species-plan.md) have NO hybridizer and NO ancestry; only progeny (heritage) is recorded. A name that
used to sit in hybridizer_raw is the describer: cultivars.csv column `authority` ("B. Burtt, 1955"; species only, build_db.py fails otherwise),
shown as "Described by" (reviewed in reports/species_described_by_review.csv). Each species, subspecies, variety and clone is its own record
with its own authority (the AVSA enters each separately for shows; no inheritance). build_db.py also fails when a species has a hybridizer,
a sport parent or a non-species parent (only a cross of two species has parents). The cultivar page of a species shows Described by,
a Heritage panel (descendant count, direct progeny), no Sports/Sport family, and opens the lineage on Progeny (2 generations); the Species page
cards show Described by and a descendants badge. Test: `scripts/run_browser_test.py tests/species-page-test.html`. s-shumensis absorbed the
clone entry s-shumensis-b-burtt. One non-species cultivar still has the people row "Species" as hybridizer (left as is).
A species x species cross (e.g. S. 5b. cl. magungensis x S. 5i. cl. velutinus) is the only species record that may have parentage; its panel
is headed "Hybrid of two species" (user: never "natural"; more such crosses will be added) and keeps the lineage tabs. Species page: the intro text
runs full width beside one hosted species photo (the first by sort order, currently the user's own S. 5a. cl. grandifolius No. 237, credit
Graham Goode, added with add_images.py) and the groups sit under the title "Streptocarpus section Saintpaulia". OPEN: site/mycrosses (the Hybridizer app)
was not checked for species wording (Hybridizer / Ancestors labels in its parent picker and lineage view).

## Contributor submissions (decided with the user; full plan in notes/submission-form-plan.md)
Custom form `#/submit` (multi-cultivar batches) -> Google Apps Script receiver -> private Google Sheet as review inbox
(review is done in the Sheet) -> admin downloads CSV -> scripts/import_submissions.py -> data/submissions/<id>.csv
(tracked, no contact details) -> build_db.py. This Apps Script receiver is the one accepted exception to "no
server-side write infrastructure". Pipeline order: import_excel.py -> import_submissions.py -> build_db.py.
Status: scripts/submissions_lib.py, check_submissions.py and import_submissions.py (ingest | apply) are built and
tested with a sample batch. The #/submit form is built (site/submit.js, route in app.js, text in data/pages/contribute.md,
nav link 'Contribute'): multi-cultivar drafts in localStorage, parent autocomplete against the DB (ambiguous names
are written as id:<slug>), existing-name warning with 'add to this one', CSV download and re-open. Tested with a
headless-Edge script (not kept). The Send button (shown when SUBMIT_URL in submit.js is set) resizes photos
in the browser (JPEG, 1600 px, drops EXIF), POSTs text/plain JSON to the Apps Script receiver
(apps_script/Code.gs, setup in apps_script/README.md) and shows the result; tested with a mocked receiver and the
receiver's pure validation code in headless Edge. Deployed: SUBMIT_URL in submit.js is the live /exec URL; a live Send test
(Sheet row, email) passed.

- **Australian/NZ catalogue** (source/AV-Australian catalogue.csv; 725 rows, 520 not in the database): WAITING for permission from the
  Gesneriad Council of Australia and New Zealand. Do NOT import or publish it until permission is recorded. Plan, field mapping and steps:
  notes/anz-catalogue-plan.md.

## African Violet Magazine Registration Reports (decided with the user; licence CC BY-NC-SA 4.0, Biodiversity Heritage Library)
- data/registration_reports.csv (433 rows, the 14 AVML columns; the issue year is the last word of Notes): the "Registration Report"
  columns of the magazine, 2004-2009 (2003-2005 and 2008-2009 registrations; the 2006-2008 issues are not in the folder)
  and 2020-2022 (#11245-#11367). Loaded by load_supplements() in import_excel.py like a supplement year (fills EMPTY fields only;
  sqlite and the 2010-2019 supplements win). A magazine row whose registration number is already in the database must carry the
  database's spelling of the name, otherwise a duplicate record is created (build step replaces it).
- Made LOCALLY from the PDFs in the private repo C:\source\AVAncestry-private\AVM (pdftotext + pymupdf + RapidOCR on 300 dpi page
  images; scripts in AVAncestry-private/AVM/MVL_extracts/: parse_registration_reports*.py, merge_/classify_/finalize_2004_2009.py).
  Entries the automatic reading was unsure of were read by Claude from the page images. 6 unsure rows of 2004-2009 are left out.
- reports/review/registration_changes.csv: every "Registration Change" note 2004-2022 with what the database holds and the decision;
  applied through data_corrections.csv / name_corrections.csv. name_corrections.csv has an optional `id` column: a row with an id
  renames ONLY that record (for a name shared by several plants, e.g. Lavender Lace Romance = lavender-lace-g-gay).
- import_excel.py applies data_corrections.csv a second time after attach_mvl (records that exist only through the MVL supplements).
- data/registration_lists.csv (106 rows, same 14 columns, Notes end with the issue year): registrations of 1969-2002 found by searching the
  magazines (AVAncestry-private/AVM, 1965-2004 volumes) for the numbers missing from source/MVL_missing_reg_numbers.xlsx (trimmed against the
  database; 229 numbers left). Name, number, date (where printed), size and the printed registration code (in Notes; NOT decoded into
  colour/bloom/foliage); the hybridizer is the owner line that follows each group of entries in the list. 52 have no date printed
  (1984-85 lists): AVAncestry-private/AVM/MVL_extracts/missing_reg_search/found_without_date_54.xlsx is where the user collects dates.
  Results of the search (summary.csv, hits.csv) are in the same folder; 2903-2999 (97 numbers) look never issued (1977 index goes 2899 -> 3000).
  When a registered name equals an older plant's name, the older record keeps its data but its id gets an originator suffix (honey-bunch-haga).
- data/submissions/rivermist-baker-2026-04.csv: entries 12 and 66 are action=update (their names now also exist from the magazine).

- **Quick add** (`#/quick`, site/quickadd.js, plans in notes/quick-add-plan.md and quick-add-batch-plan.md): MANY cultivars, one per pasted line in the AVSA First Class
  format ("Name [Alt name] (reg) m/d/yyyy (Hybridizer) description. Size (source) Cross: Seed × Pollen" or "Sport of: Name"; built 2026-12-01, no live Send yet; no photos on this page); same receiver and review as `#/submit`; new
  Sheet column `listing_text` (re-run setupSheet after publishing Code.gs); color/bloom/foliage are split at ingest
  (submissions_lib.split_description). Tests: scripts/test_submissions_quick.py and `scripts/run_browser_test.py tests/quickadd-test.html`
  / `tests/quick-page-test.html` (headless Edge over DevTools; --dump-dom cannot wait for the database).
  PHOTOS (2026-12-01, notes/photos-plan.md): `#/photos` (site/photos.js; shared helpers in site/photokit.js) sends many photos of EXISTING cultivars as `update` rows
  (matched by file name, exact; name required, email optional; one box = CC BY-NC-SA + permission); Quick add has an optional photo step that matches files to its lines.
  Both send at most 12 photos per request (receiver limit 40 / 20 MB) with their own sid per request. Test: `tests/photos-page-test.html`.

## Licensing (decided with the user and Hector, 2026-11-23)
ONE license for all data, descriptions, project-hosted photos, graphs and downloads: CC BY-NC-SA 4.0 (same as the OCRed AVSA/BHL
magazine content and the species sources). Code (scripts/, site program files) stays MIT. Link-outs (AVSA gallery, Gesneriad
Reference Web) are links only and keep their owners' terms. Text lives in data/pages/downloads.md (incl. "What NonCommercial means
here"), the contribute checkbox in site/submit.js, the xlsx About sheet in export_ancestry_xlsx.py, README.md. The site was not yet
announced and had only three testers (decided with the user), so there is no "earlier downloads" notice; earlier contributors
agreed to CC BY 4.0 (`agreed_license=yes` rows before this date).
TO DO: tell earlier contributors of the change; record Hector's group agreement in notes/; name CC BY-NC-SA in the ANZ permission
request and in photo permissions; the Hybridizer app (site/mycrosses) users' own data stays theirs.

- **Quick add live Send: FIXED 2026-11-23** (live Send from `#/quick` returned the thank-you message). Cause was a stale strict `decision`
  dropdown left on Sheet column AE (listing_text) after the column insert; the write failed at the end of the run so Google sent an HTML
  error page (shown in the browser as a CORS error; the row was saved). setupSheet now clears old validation first. If the Inbox columns
  ever move again, run setupSheet after deploying a new version. The send-failure wording says the entry may have arrived.

## Next steps
1. User review of the prototype; decide look/feel and extra filters.
2. Local mode: REPLACED by the separate PWA "Saintpaulia Hybridizer" (site/mycrosses/, IndexedDB + in-memory sql.js, per-field sync zip); planning in
   notes/my-crosses-plan.md; the app is live at /mycrosses/ (data layer, sync file, Home, crosses, seedlings, parent picker, editable spreadsheet, restore from backup;
   docs/hybridizer-data-model.md). Tests: `node --test site/mycrosses/test/` (114) and `node site/mycrosses/tools/<name>-e2e.mjs <screenshot folder>`
   (headless Edge; Node is at C:\Program Files\nodejs, not on the shell PATH). Spreadsheet FINISHED 2026-11-24 (range selection, trait editing, deleting rows, toolbar/large screens). Lineage graph + Family view DONE 2026-11-24 (js/app/lineage.js,
   views/lineage.js, sheet Family mode). Stale-snapshot refresh DONE 2026-11-24 (js/app/snapshots.js; Home
   offers a database update and renamed parents). Service worker/offline copy/install DONE 2026-11-24 (sw.js, offline.js; regenerate site/mycrosses/precache.json with scripts/make_precache.py when a
   file is added or removed). The planned Hybridizer list is COMPLETE: Web Share Target, the shared folder (Route A) and the direct link with a QR code (Route B) are DONE 2026-11-24 (views/sync-folder.js,
   views/sync-link.js, js/sync/transfer.js + pairing.js); 8-digit pairing is DROPPED (it needs a server). Open ideas are listed at the end of each section of notes/my-crosses-plan.md. The official database now ships an `id_redirects` table (old id -> current id) for saved references.
3. Deploy to GitHub Pages: DONE (the workflow has two jobs, build and deploy; if a deploy fails, see 'Home page and live deploy' in notes/my-crosses-plan.md); images via jsDelivr.

## MVL supplements 1964-2002: FROZEN (plan: notes/freeze-plan.md; history: notes/mvl-supplements-plan.md, mvl-supplements-recent-plan.md)
PRINCIPLE (user): once content is imported and decided it is not imported again; the import only looks at the work still to
decide, and decided work becomes the historical record (reports/decision_history/, read by no script). The supplements are a
one-off source (AVM has issued none since 2019).
- Frozen, hand-maintained data: data/mvl_supplements.csv (one row per plant; columns join_to / separate_from = existing-record
  keys decided join / separate, hold_reason = still undecided and NOT imported), data/mvl_description_split.csv,
  data/mvl_crossrefs.csv. import_excel.py attach_mvl() reads only these (joins a plant to an existing record when name AND
  hybridizer/reg number agree, or when join_to says so; fills EMPTY fields only; source token `mvl_supp`; columns registered_mvl +
  mvl_lists). Not-in-MLV names are flagged "spelling not checked"; unregistered supplement-only names are hidden by the
  "Exclude old names" checkbox; 1969-1985 plants have code-decoded descriptions (desc_source `code`), prose beats code.
- Made ONCE by scripts/prep_mvl_supplements.py + split_mvl_descriptions.py (local-only, they read MLV.xls from the private
  Hector archive; now archived in AVAncestry-private/AVM/MVL_extracts/frozen_pipeline_tools/, no longer in this repo) and frozen by
  scripts/freeze_mvl_supplements.py (one-time, kept for reference). source/MVL_Supplements_*.xlsx stay as the original sources.
- EVERYTHING STILL TO CHECK is in ONE file, reports/outstanding_checks.csv (+ outstanding_checks.md summary): MVL spelling
  near-misses, held-back plants, shared registration numbers (tiers), same-name/hybridizer-differs matches, description splits,
  the 1963 book matches and OCR review, and (from reports/inventory_2004_2022_sources.md) 23 AVML 2010-2019 / magazine rows that
  disagree with their record and 25 possible duplicate or misspelled names. Columns `record_id` (the cultivar's id in the master;
  empty for a held plant) and `plant_key` (the frozen MVL plant) identify the row. Type `decision` (vocabulary: header of
  scripts/apply_check_decisions.py), then `python scripts/apply_check_decisions.py --write` (dry run without --write): it changes
  the MASTER data through scripts/master_edit.py (every edit logged in reports/decision_history/master_edits.csv; a held plant is
  imported into the master when its decision is made), appends the applied rows to reports/decision_history/applied_checks.csv and
  removes them from the outstanding file. The private First Class worksheet is a working copy
  (AVAncestry-private/AVM/MVL_extracts/spelling_check/outstanding_checks_worksheet.xlsx; MLV text: never commit).
- Originators printed as text (1963 book, supplements) are checks too (type `originator text vs person`, 1,714 rows): decide `link`, `link:<person>`,
  `people:<A>; <B>` or `kind:organization`; apply_check_decisions.py then moves every cultivar printed with that originator to those people
  (master_edit.relink_originator) and deletes people left with no cultivar. The old mapping file is history: reports/decision_history/originator_mapping.csv.
- PHASE 2 (notes/freeze-plan.md): the master files data/cultivars.csv, parentage.csv, people.csv, cultivar_hybridizers.csv,
  cultivar_links.csv (+ images.csv, name_aliases.csv, id_redirects.csv) are now edited ONLY through master_edit.py /
  apply_check_decisions.py / import_submissions.py; import_excel.py is NOT part of the routine pipeline any more (it would overwrite the
  master from the sources: do not run it; it moves to scripts/archive/ in step 4).
- Shared helpers (names, dates, people, aliases) live in scripts/names_lib.py; submissions code no longer imports import_excel.py.
  data/name_aliases.csv = variant spellings that reach the same record (names_lib.K).
- Pipeline (~15 s): import_submissions.py apply -> build_db.py -> export_ancestry_xlsx.py; add `apply_check_decisions.py --write`
  first when decisions were typed.
- Recent-file plants whose number/date differed from the MLV were all decided `mlv` (the MLV dates); the decisions are in
  reports/decision_history/mvl_recent_conflicts.csv.
