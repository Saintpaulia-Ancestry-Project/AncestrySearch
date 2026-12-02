# Saintpaulia Ancestry

A searchable database of African violet (*Saintpaulia*) cultivars: heritage search with lineage
graphs, plus cultivar descriptions and AVSA registration details.

**Live site:** https://saintpaulia-ancestry-project.github.io/AncestrySearch/

The site is a static web page. The database (SQLite) runs in the browser with
[sql.js](https://github.com/sql-js/sql.js), so there is no server. Lineage graphs use
[Cytoscape.js](https://js.cytoscape.org/). All libraries are included in `site/vendor/`, so the site
also works offline.

## Saintpaulia Hybridizer (a separate app for your own crosses)

`site/Hybridizer/` is a second app in the same site, for hybridizers: record your own crosses and seedlings (parents, dates, photos, traits,
status), see them in an editable spreadsheet and a lineage graph joined to the official ancestry, and keep several devices in step. Your records
stay on your device (in the browser's storage); the app has no accounts and talks to no server. It works offline and can be installed from the
browser. Devices exchange a plain zip file by saving or sharing it, through the phone's Share menu, through a shared folder, or over a direct
link between two devices on the same Wi-Fi (scan a QR code). Details: `docs/hybridizer-data-model.md`, `docs/sync-format.md` and the working
notes in `notes/my-crosses-plan.md`.

Tests (Node 20 or newer; no packages): `node --test site/Hybridizer/test/`, and the browser checks with headless Edge:
`node site/Hybridizer/tools/<name>-e2e.mjs <folder for screenshots>` (with `python scripts/serve.py --port 8765 --no-browser` running; `offline`,
`share` and `sync-routes` start what they need). When a file is added to or removed from `site/Hybridizer/`, run `python scripts/make_precache.py`
(the list of files the app stores for offline use).

## Run it on your own computer

You need Python 3 (no extra packages).

```
python scripts/serve.py
```

This serves the `site/` folder and opens it in your browser. (Opening `site/index.html` directly will
not work, because browsers block loading the database from a plain file.)

## How the data is built

```
data/    (the master CSV files: cultivars, parentage, people, ...; hand-maintained, edited only through scripts/master_edit.py,
          scripts/apply_check_decisions.py and scripts/import_submissions.py)
   |  scripts/build_db.py           standard library only
   v
site/avancestry.sqlite
```

The master data was made once from the original sources (spreadsheet, SQLite, supplement workbooks, the 1963 Master List); those
sources are historical and the scripts that read them are archived in `scripts/archive/` (see its README). The routine run is:

```
pip install -r requirements.txt
python scripts/apply_check_decisions.py --write   # only when decisions were typed in reports/outstanding_checks.csv
python scripts/import_submissions.py apply        # contributor submissions in data/submissions/
python scripts/build_db.py                        # data/ -> site/avancestry.sqlite
python scripts/export_ancestry_xlsx.py            # site/downloads/AfricanVioletAncestry.xlsx (needs openpyxl); commit it with the data
```

What still needs a person's decision is in `reports/outstanding_checks.csv`; decided work is the historical record in
`reports/decision_history/`. `data/pages/*.md` holds the site's text pages.
`CLAUDE.md` records the design decisions in detail.

## Adding photos

Photo files live in a separate repository, [AncestrySearch-images](https://github.com/Saintpaulia-Ancestry-Project/AncestrySearch-images),
and are served through the jsDelivr CDN. This repository keeps only the list of photos and their credits
(`data/images.csv`). Every photo must have a photographer credit.

1. Clone the images repository next to this folder (or set the `AV_IMAGES_REPO` environment variable).
2. Name each photo after its cultivar, for example `Rob's Lucky Penny.jpg`. A second photo of the same
   cultivar ends in a number: `Rob's Lucky Penny 2.jpg`. Put them in one folder.
3. `pip install pillow`, then run
   `python scripts/add_images.py "path/to/folder" --credit "Photographer name"`.
   Photos are resized, location data is removed, and anything that does not match a cultivar exactly is
   listed (with the closest names) and left out. For different credits or captions per photo, put a
   `credits.csv` in the folder (`file,credit,caption,source_url`).
4. Commit and push the images repository, then run `python scripts/build_db.py` here and commit
   `data/images.csv` and the rebuilt database.

## Deployment

Every push to `main` rebuilds and validates the database, then publishes `site/` to GitHub Pages
(`.github/workflows/pages.yml`: a build job, then a deploy job). Before pushing, see "Before every push to main" in `CLAUDE.md`.

## Sources and credits

- The Saintpaulia Ancestry Project, a volunteer-built spreadsheet of African violet parentage
  started by Hector Wong.
- African Violet Society of America ([AVSA](https://www.avsa.org)) registration data and Master List
  supplements, 2010 to 2019.
- Site icon: illustration by brgfx (Magnific free vectors).
- Libraries in `site/vendor/`: sql.js, Cytoscape.js with dagre, qrcode-generator (MIT) and jsQR (Apache-2.0) for the Hybridizer's pairing code.

## License

The code (scripts, site program files) is released under the MIT License (see `LICENSE`). The data,
descriptions, photos hosted by the project and the files in `site/downloads/` are released under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). See the Downloads page of the site
(`data/pages/downloads.md`) for what NonCommercial means here and for the sources.
