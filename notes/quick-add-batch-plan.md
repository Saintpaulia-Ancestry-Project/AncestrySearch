# Quick add, many lines with a cross (decided with the user 2026-12-01; BUILT the same day, not committed, no live Send yet)

Replaces the one-entry `#/quick` (notes/quick-add-plan.md has the single-entry grammar and its decisions, which still hold).

## Decisions (user)
1. Source format = what the AVSA First Class database shows for names and descriptions (the user will not get a data export from
   First Class; the format is simply the standard everyone uses). Sample lines are in `site/tests/quickadd-test.html`.
2. The cross is a LABELED part at the END of the line: `... Standard Cross: Seed parent × Pollen parent` (seed = mother first). `x` / `X` / `×`
   with spaces; `?`/unknown = no parent; `(unsure)` / `(assumed)` after a parent sets the certainty of the row. A sport is `Sport of: Name`.
   Reason: a cross before the name cannot be parsed (names contain spaces and commas).
3. `Name [Translation]`: the bracket is the translation/alternate name. The name is the part before it; the bracket goes to notes as
   `Also printed as: <alt>` (notes are in the search index, so it is searchable). No schema column.
4. The batch hybridizer: lines without `(hybridizer)` get the "Hybridizer for every line that has none" box; the table shows the result.
5. Many parents will not be in the database: each parent shows in the database / on another line of the list / new (stub) / several matches (pick).
6. No photos on this page (the full form takes them). `Continue in the full form` carries every line over.

## What was built
- `site/quickadd.js`: `parseQuickCross`, `parseListings` (one entry per line), `parseListing` now also returns `seed, pollen, sport, cert`;
  `quickHybridizers` splits first (`/`, `&`, `and`; `A&R` stays) and then judges each part (person vs organization), so
  `Paul Sorano/Lyndon Lyon Greenhouses` -> `Sorano, Paul; Lyndon Lyon Greenhouses` (a `violets` organization word was added).
  Page: one text box, a card per line with every field editable, parent status per row, a summary of new parents, Send in parts of 100 rows.
- Each part gets its own submission id (`<sid>`, `<sid>-2`, ...) because the receiver numbers rows from 1 in every request and would overwrite.
- No change to Code.gs, the Sheet, check_submissions.py, import_submissions.py or build_db.py: the CSV columns `seed_parent`, `pollen_parent`,
  `sport_of`, `parent_certainty` already existed; a parent that is another row of the same submission is resolved by `check_row(batch_names)`.
- Tests: `site/tests/quickadd-test.html` (parser, 942 checks incl. the five First Class sample lines), `site/tests/quick-page-test.html`
  (page, 41 checks), `scripts/test_submissions_quick.py`. Run: `scripts/run_browser_test.py tests/<page>`.

## Still to do
- A live Send of a few lines with crosses, then `import_submissions.py ingest` / `check_submissions.py` on the export to see the parent flags.
- A line with NO registration number, date or hybridizer has no marker for where the name ends: the page warns and the name is typed by hand.
- Rebuild the sqlite files (pages table: quick.md, contribute.md changed) before the next push (deploy rule).

## Layout (2026-12-01, user chose option 3 of five)
- Short lede (data/pages/quick.md), then a two-column area: 'Your list' (example line, empty paste box with a short placeholder, default hybridizer) and a sticky 'Format cheat sheet' (`quickCheatSheet()` in quickadd.js; CSS `.entry-grid`, `.cheat`, `.tag`, `.sample` in style.css). Below 900px wide the cheat sheet stacks under the box.
- The long explanation moved from quick.md into the cheat sheet (three folded sections). The same layout could be used for #/photos and #/submit later.
