# What the Saintpaulia Hybridizer reads from the official database

The Search app (`site/`, built by `scripts/build_db.py`) and the Hybridizer (`site/Hybridizer/`) share ONE interface: the two SQLite
files `site/avancestry.sqlite` and `site/avancestry-old.sqlite`. Nothing else is shared except the vendored libraries (below).
The Search app may change anything that is not listed here without touching the Hybridizer.

`scripts/hybridizer_contract.py` holds this list as code. `build_db.py` runs it on the finished files and fails the build
("All checks passed." is not printed) when something below is missing. `python scripts/hybridizer_contract.py` checks the files in `site/`.

## Main file (`avancestry.sqlite`, loaded first)
| Name | Columns the Hybridizer reads | Used for |
|---|---|---|
| `cultivars` | id, name, kind, description | cultivar lookup, parent names |
| `cultivar_list` | rid, id, name, kind, size_class, registration_no, registered_year, hybridizers, has_ancestry, has_descendants, photo | the parent picker and its cards |
| `cultivars_fts` | (FTS4, joined on `docid = cultivar_list.rid`) | parent picker search |
| `edges` (view) | child_id, parent_id, role, certainty | lineage (the same recursive query as `queries.sql` 2, copied into `js/app/official.js`; `site/Hybridizer/test/lineage-parity.node.test.js` runs both on the real database and fails if they differ) |
| `id_redirects` | old_id, new_id | a saved reference to a renamed or merged cultivar (one hop) |
| `meta` | `built_at`, `image_base_url`, `part` | version check, photo URLs |

Also required: every cultivar an edge names is in the MAIN file (lineage never loads the old file), and every `id_redirects.new_id` is in one of the files.

## Old-names file (`avancestry-old.sqlite`, loaded in the background, ATTACHed)
`cultivars` and `cultivar_list` (same columns as above), the search index, and `meta` with `part = 'old'` and the same `built_at` as the main file.

## Not part of the contract (the Hybridizer's own)
The file sizes in `official.js` (`11300000`, `11500000`) are only download-progress guesses; update them now and then, nothing breaks if they are off.

## Shared files that are not the database
- `site/vendor/`: sql.js (both apps; one version, since both open the same DB), Cytoscape + dagre + cytoscape-dagre (both), qrcode + jsQR (Hybridizer only).
  The Hybridizer lists them in `precache.json` (`python scripts/make_precache.py`).
- Deployment: one Pages artifact (`site/`), so the apps always ship together; `.github/workflows/pages.yml`.
- `scripts/serve.py` serves both apps locally.

## When you change one side
- **Search app / `build_db.py`:** rename or drop nothing listed above without changing `js/app/official.js`, `snapshots.js`, `offline.js`,
  `hybridizer_contract.py` and this file in the same commit. Adding columns or tables is always safe.
- **Hybridizer:** when it starts to read something new, add it to `hybridizer_contract.py` and to this file.
