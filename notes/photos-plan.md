# Send photos (`#/photos`) and photos in Quick add (decided with the user 2026-12-01; BUILT the same day, not committed, no live Send yet)

Why: donors with photos of cultivars already in the database, and Quick-add users whose photos belong to cultivars that are in the list they are sending.

Decisions (user): the contributor's NAME is required (it is the photo credit); email is optional. One checkbox on the Photos page covers permission and the
CC BY-NC-SA 4.0 license (the receiver needs `agreed_license=yes`). A cultivar that is not in the database cannot get a photo on `#/photos`
(use Quick add, whose photos ride on the new cultivar's own row).

## Design
- `site/photokit.js`: file-name matching (`Abbey_Road 2.jpg` -> name `Abbey Road 2`, else `Abbey Road`; exact, case-insensitive, curly = straight quotes, never a guess),
  `pkEncode` (resizeToJpeg, 4 MB check), `pkPost` (friendly errors, "already received" note), `pkFileName` (unique across requests).
- `site/photos.js`: file picker + drop, a card per photo (thumbnail, name box with suggestions, caption, optional different photographer),
  ambiguous names need a pick. One `update` row per cultivar per request: name, existing_id, photo_files/captions/credits (| separated), photo_permission yes.
- Quick add: bulk picker, each photo matched to a line by file name or chosen from a list; the photo columns are added to that line's row.
- Requests: at most 12 photos and 9 MB of base64 each (receiver limits: 40 photos, 4 MB each, 20 MB total, 150 MB/day, 300 rows/day), own sid per request
  (`<sid>`, `<sid>-2`, ...). Photos are shrunk one at a time while sending (memory). Max 10 photos per cultivar per go.
- No change to Code.gs, the Sheet or the import: `import_submissions.py` already stages permitted photos (`apply --photos-dir`), `add_images.py` does the rest.
  Photo file names are `<random>c<request>-<row>-<n>-<name>.jpg`, unique across requests, because `stage_photos` finds files by name in one folder.

## Tests
`site/tests/photos-page-test.html` (22 checks) and the photo checks in `site/tests/quick-page-test.html` (52 in all).
Run with `scripts/run_browser_test.py tests/<page>`. The receiver is stubbed in these tests (no live Send yet).

## Open
- Live test: a few photos from `#/photos` and from `#/quick`, then ingest, `apply --photos-dir`, `add_images.py`.
- The daily limits (150 MB, 300 rows) mean one big donor can use a whole day's budget: the receiver's message says to try tomorrow.
- A photo of a cultivar that is not in the database is refused on `#/photos` with a pointer to Quick add (could later become a photo-only new cultivar row).
