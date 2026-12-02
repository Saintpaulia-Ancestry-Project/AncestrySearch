"""Build site/avancestry.sqlite from the cleaned CSVs in data/.

The SQLite file is a derived artifact: delete and rebuild at any time.
Usage:  .venv\\Scripts\\python scripts\\build_db.py [--out PATH]

Creates tables (people, cultivars, cultivar_hybridizers, parentage, cultivar_links, images, meta),
an FTS4 index (cultivars_fts), convenience views, and writes site/queries.sql with the
lineage query templates the front end uses. Then validates: foreign keys, integrity, ancestry
cycles, FTS and recursive-query smoke tests.
"""
import argparse
import csv
import datetime
import os
import re
import shutil
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import traits_lib
import hybridizer_contract

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DEFAULT_OUT = ROOT / "site" / "avancestry.sqlite"
# Where the photo files are served from (the separate images repository, through the jsDelivr CDN).
# Override with --image-base-url or the AV_IMAGE_BASE_URL environment variable.
DEFAULT_IMAGE_BASE_URL = "https://cdn.jsdelivr.net/gh/Saintpaulia-Ancestry-Project/AncestrySearch-images@main/"

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE people (
  id      TEXT PRIMARY KEY,
  name    TEXT NOT NULL,
  kind    TEXT NOT NULL CHECK (kind IN ('person','organization','species')),
  country TEXT,
  aliases TEXT
);

CREATE TABLE cultivars (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('cultivar','stub','seedling','species','unknown')),
  sport_of_id         TEXT REFERENCES cultivars(id),
  size_class          TEXT,
  color               TEXT,
  bloom_description   TEXT,
  foliage_description TEXT,
  registration_no     INTEGER UNIQUE,
  registered_year     INTEGER,
  registered_date     TEXT,
  description         TEXT,
  notes               TEXT,
  sources             TEXT,
  source_row          INTEGER,
  added_at            TEXT,
  seed_parent_raw     TEXT,
  pollen_parent_raw   TEXT,
  hybridizer_raw      TEXT,
  source_note         TEXT,
  supplement_year     INTEGER,
  registered_1963     INTEGER NOT NULL DEFAULT 0,  -- 1 = flagged REG. in the 1963 AVSA Master List
  masterlist_1963     TEXT,                        -- where the 1963 Master List lists it, e.g. "main list p. 14"
  registered_mvl      INTEGER NOT NULL DEFAULT 0,  -- 1 = marked registered in an AVSA Master List supplement 1964-2002
  mvl_lists           TEXT,                        -- supplement years that list it, e.g. "1964, 1972"
  authority           TEXT,                        -- species only: who described it, e.g. "B. Burtt, 1958" (shown as "Described by")
  color_swatch        TEXT,                        -- lineage diagram: one of the 24 swatch keys parsed from `color` (traits_lib.py)
  color_swatch2       TEXT,                        -- second swatch of a bicolor (keys stored in canonical order); NULL = none
  size_code           TEXT,                        -- lineage diagram: M, SM, SS, S, L, MT, SMT, ST, T parsed from size_class
  CHECK (sport_of_id IS NULL OR sport_of_id <> id)
);

CREATE TABLE cultivar_hybridizers (
  cultivar_id TEXT NOT NULL REFERENCES cultivars(id),
  person_id   TEXT NOT NULL REFERENCES people(id),
  position    INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (cultivar_id, person_id)
);

CREATE TABLE parentage (
  child_id  TEXT NOT NULL REFERENCES cultivars(id),
  parent_id TEXT NOT NULL REFERENCES cultivars(id),
  role      TEXT NOT NULL CHECK (role IN ('seed','pollen','unordered')),
  certainty TEXT NOT NULL CHECK (certainty IN ('known','assumed','unsure')),
  raw_text  TEXT,
  PRIMARY KEY (child_id, parent_id, role)
);

CREATE TABLE cultivar_links (
  cultivar_id TEXT NOT NULL REFERENCES cultivars(id),
  url         TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'web',
  PRIMARY KEY (cultivar_id, url)
);

-- Photos. The image files live in a separate repository (see meta.image_base_url):
--   <base>photos/<file>  full size    <base>thumbs/<file>  thumbnail
CREATE TABLE images (
  id          INTEGER PRIMARY KEY,
  cultivar_id TEXT NOT NULL REFERENCES cultivars(id),
  file        TEXT NOT NULL UNIQUE,
  caption     TEXT,
  credit      TEXT NOT NULL CHECK (length(trim(credit)) > 0),
  sort_order  INTEGER NOT NULL DEFAULT 1,
  width       INTEGER,
  height      INTEGER,
  source_url  TEXT,
  added_at    TEXT
);

-- Ids that were merged or renamed (old -> current), so a reference saved earlier (for example by the Saintpaulia Hybridizer app)
-- still finds its cultivar. Built from data/id_redirects.csv; one hop only (checked below).
CREATE TABLE id_redirects (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL REFERENCES cultivars(id),
  reason TEXT,
  date   TEXT
);

-- Links to photos hosted elsewhere (AVSA Photo Gallery, Gesneriad Reference Web). We link only; no image or caption is copied.
-- credit/license only where the other site states them; description is our own short wording; page_url = the page the photo is on;
-- at most 3 links per cultivar from the Gesneriad Reference Web (checked below).
CREATE TABLE external_photos (
  cultivar_id   TEXT NOT NULL REFERENCES cultivars(id),
  url           TEXT NOT NULL,
  source        TEXT NOT NULL,
  gallery_title TEXT,
  credit        TEXT,
  license       TEXT,
  description   TEXT,
  page_url      TEXT,
  sort_order    INTEGER,
  PRIMARY KEY (cultivar_id, url)
);

CREATE TABLE pages (slug TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL);

CREATE INDEX idx_cultivars_name      ON cultivars(name COLLATE NOCASE);
CREATE INDEX idx_cultivars_kind      ON cultivars(kind);
CREATE INDEX idx_cultivars_sport_of  ON cultivars(sport_of_id);
CREATE INDEX idx_cultivars_year      ON cultivars(registered_year);
CREATE INDEX idx_cultivars_size      ON cultivars(size_class);
CREATE INDEX idx_parentage_parent    ON parentage(parent_id);
CREATE INDEX idx_parentage_child     ON parentage(child_id);
CREATE INDEX idx_hybridizers_person  ON cultivar_hybridizers(person_id);
CREATE INDEX idx_images_cultivar     ON images(cultivar_id);
CREATE INDEX idx_external_photos_cultivar ON external_photos(cultivar_id);

-- Full-text search. FTS4, not FTS5: the sql.js WebAssembly builds (which run this in the browser)
-- include FTS3/FTS4 but not FTS5. CONTENTLESS (content="") and with no prefix index: the index only answers MATCH
-- and returns the docid (= cultivar_list.rowid); the text itself lives in cultivars/cultivar_list. This made the
-- database 14 MB smaller (notes/search-index-size.md); searches stay a few milliseconds. Never SELECT a column from
-- this table (contentless tables return NULL) and do not UPDATE or DELETE rows in it (the build recreates it).
CREATE VIRTUAL TABLE cultivars_fts USING fts4(
  name, hybridizers, size_class, color, bloom_description, foliage_description, description, notes,
  content="",
  tokenize=unicode61 "remove_diacritics=2"
);

-- All lineage edges, parentage plus sport links, in one shape (child -> parent).
CREATE VIEW edges AS
  SELECT child_id, parent_id, role, certainty FROM parentage
  UNION ALL
  SELECT id, sport_of_id, 'sport', 'known' FROM cultivars WHERE sport_of_id IS NOT NULL;

CREATE VIEW cultivar_hybridizer_names AS
  SELECT ch.cultivar_id,
         group_concat(p.name, ' / ') AS hybridizers
  FROM (SELECT * FROM cultivar_hybridizers ORDER BY cultivar_id, position) ch
  JOIN people p ON p.id = ch.person_id
  GROUP BY ch.cultivar_id;

-- One row per cultivar for list/browse pages. Shows which kinds of data exist.
CREATE VIEW v_cultivar_list AS
  SELECT c.id, c.name, c.kind, c.size_class, c.color, c.registration_no, c.registered_year,
         coalesce(h.hybridizers, c.hybridizer_raw) AS hybridizers,
         (c.masterlist_1963 IS NOT NULL) AS in_masterlist_1963,
         (c.sources = 'masterlist1963') AS only_1963,
         -- old unregistered names found only in the 1964-2002 supplements (alone or joined to a 1963 entry)
         (c.sources IN ('mvl_supp', 'masterlist1963+mvl_supp') AND c.registration_no IS NULL
            AND c.registered_mvl = 0 AND c.registered_1963 = 0) AS only_supp_unreg,
         c.registered_1963,
         (c.sport_of_id IS NOT NULL
            OR EXISTS (SELECT 1 FROM cultivars s WHERE s.sport_of_id = c.id)) AS is_sport_family,
         (c.sport_of_id IS NOT NULL) AS is_sport,
         EXISTS (SELECT 1 FROM edges e WHERE e.child_id = c.id) AS has_ancestry,
         EXISTS (SELECT 1 FROM edges e WHERE e.parent_id = c.id) AS has_descendants,
         (c.bloom_description IS NOT NULL OR c.foliage_description IS NOT NULL
            OR c.color IS NOT NULL OR c.description IS NOT NULL) AS has_description,
         (SELECT i.file FROM images i WHERE i.cultivar_id = c.id ORDER BY i.sort_order, i.id LIMIT 1) AS photo,
         EXISTS (SELECT 1 FROM images i WHERE i.cultivar_id = c.id) AS has_photo,
         EXISTS (SELECT 1 FROM external_photos x WHERE x.cultivar_id = c.id) AS has_link_photo
  FROM cultivars c
  LEFT JOIN cultivar_hybridizer_names h ON h.cultivar_id = c.id;

-- Direct relatives of a cultivar, for the cultivar page.
CREATE VIEW v_parents AS
  SELECT e.child_id, e.parent_id, p.name AS parent_name, p.kind AS parent_kind, e.role, e.certainty
  FROM edges e JOIN cultivars p ON p.id = e.parent_id;

CREATE VIEW v_children AS
  SELECT e.parent_id, e.child_id, c.name AS child_name, c.kind AS child_kind, e.role, e.certainty
  FROM edges e JOIN cultivars c ON c.id = e.child_id;
"""

QUERIES_SQL = """\
-- Lineage query templates for the front end (sql.js). Named parameters: :id, :max_depth, :q.
-- `edges` is child -> parent, covering seed/pollen/unordered parentage and 'sport' links.

-- 1. Search (FTS4, because sql.js has no FTS5). `cultivar_list` is a materialized copy of v_cultivar_list whose
--    rowid is the FTS docid (joining through the view made counting 5-60 s in the browser). Build :q from the
--    user's words as prefix terms, e.g.  name:rob* name:sticky*  (every word must be in the NAME, the app tries
--    this first for several words) or  "rob*" "sticky*"  (anywhere). FTS4 has no bm25, so rank names that
--    contain the whole phrase ahead of other matches. :ph is the words joined by a space, e.g. 'baby pink'.
SELECT l.id, l.name, l.kind
FROM cultivars_fts f JOIN cultivar_list l ON l.rowid = f.docid
WHERE cultivars_fts MATCH :q
ORDER BY CASE WHEN l.name LIKE :ph || '%' THEN 0 WHEN l.name LIKE '%' || :ph || '%' THEN 1 ELSE 2 END,
         l.name COLLATE NOCASE
LIMIT 50;

-- 2. Ancestor graph: every edge reachable upward from :id (use :max_depth ~ 8 for drawing).
WITH RECURSIVE anc(child_id, parent_id, role, certainty, depth) AS (
  SELECT child_id, parent_id, role, certainty, 1 FROM edges WHERE child_id = :id
  UNION
  SELECT e.child_id, e.parent_id, e.role, e.certainty, anc.depth + 1
  FROM edges e JOIN anc ON e.child_id = anc.parent_id
  WHERE anc.depth < :max_depth
)
SELECT child_id, parent_id, role, certainty, MIN(depth) AS depth FROM anc
GROUP BY child_id, parent_id, role;

-- 3. Descendant graph: every edge reachable downward from :id.
WITH RECURSIVE dec(child_id, parent_id, role, certainty, depth) AS (
  SELECT child_id, parent_id, role, certainty, 1 FROM edges WHERE parent_id = :id
  UNION
  SELECT e.child_id, e.parent_id, e.role, e.certainty, dec.depth + 1
  FROM edges e JOIN dec ON e.parent_id = dec.child_id
  WHERE dec.depth < :max_depth
)
SELECT child_id, parent_id, role, certainty, MIN(depth) AS depth FROM dec
GROUP BY child_id, parent_id, role;

-- 4. Sport family: walk up from :id to the original cultivar, then list it and every sport beneath it.
WITH RECURSIVE up(id) AS (
  SELECT :id
  UNION
  SELECT c.sport_of_id FROM cultivars c JOIN up ON c.id = up.id WHERE c.sport_of_id IS NOT NULL
), fam(id, depth) AS (
  SELECT c.id, 0 FROM up JOIN cultivars c ON c.id = up.id WHERE c.sport_of_id IS NULL
  UNION
  SELECT c.id, fam.depth + 1 FROM cultivars c JOIN fam ON c.sport_of_id = fam.id
)
SELECT c.id, c.name, c.sport_of_id, fam.depth FROM fam JOIN cultivars c ON c.id = fam.id
ORDER BY fam.depth, c.name;

-- 5. Nodes for drawing: after running query 2 or 3, fetch details for the ids it returned
--    (:id plus every child_id / parent_id in the edge list), e.g. with a prepared IN (...) list:
--    SELECT id, name, kind, registration_no, sport_of_id FROM cultivars WHERE id IN (...);

-- 6. Cultivar page: the cultivar, its hybridizers, parents and direct children.
SELECT c.*, h.hybridizers FROM cultivars c
LEFT JOIN cultivar_hybridizer_names h ON h.cultivar_id = c.id WHERE c.id = :id;
SELECT * FROM v_parents WHERE child_id = :id ORDER BY role;
SELECT * FROM v_children WHERE parent_id = :id ORDER BY child_name;
"""


def read(name):
    with open(DATA / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def read_pages():
    """data/pages/<slug>.md: first line '# Title', the rest is the body. Returns (slug, title, body) rows."""
    rows = []
    for f in sorted((DATA / "pages").glob("*.md")):
        text = f.read_text(encoding="utf-8").strip()
        m = re.match(r"#\s+(.+?)\s*\n(.*)", text, re.S)
        title, body = (m.group(1), m.group(2).strip()) if m else (f.stem.replace("-", " ").title(), text)
        rows.append((f.stem, title, body))
    return rows


def nz(v):
    v = (v or "").strip()
    return v if v else None


def to_int(v):
    v = nz(v)
    return int(v) if v is not None else None


def find_cycles(con):
    """Iterative DFS over child -> parent edges. Returns a list of cycles (as id lists)."""
    adj = {}
    for c, p in con.execute("SELECT child_id, parent_id FROM edges"):
        adj.setdefault(c, []).append(p)
    WHITE, GREY, BLACK = 0, 1, 2
    color = {}
    cycles = []
    for start in list(adj):
        if color.get(start, WHITE) != WHITE:
            continue
        stack = [(start, iter(adj.get(start, [])))]
        path = [start]
        color[start] = GREY
        while stack:
            node, it = stack[-1]
            for nxt in it:
                st = color.get(nxt, WHITE)
                if st == WHITE:
                    color[nxt] = GREY
                    path.append(nxt)
                    stack.append((nxt, iter(adj.get(nxt, []))))
                    break
                if st == GREY:
                    cycles.append(path[path.index(nxt):] + [nxt])
            else:
                color[node] = BLACK
                path.pop()
                stack.pop()
    return cycles


FTS_DDL = re.search(r"CREATE VIRTUAL TABLE cultivars_fts.*?\n\);", SCHEMA, re.S).group(0)
OLD_COND = "cl.only_1963 = 1 OR cl.only_supp_unreg = 1"          # records hidden by default (the "old names")
SPLIT_TABLES = ("cultivars", "cultivar_list", "cultivar_hybridizers", "cultivar_links", "external_photos", "images")


def fill_fts(con, cond):
    """(Re)fill the contentless search index with the records of cultivar_list matching `cond` (docid = cultivar_list.rid)."""
    con.execute(f"""
        INSERT INTO cultivars_fts (docid, name, hybridizers, size_class, color, bloom_description,
                                   foliage_description, description, notes)
        SELECT cl.rid, c.name,
               trim(coalesce(h.hybridizers, c.hybridizer_raw, '') || ' ' || coalesce((
                   SELECT group_concat(p.aliases, ' ') FROM cultivar_hybridizers x
                   JOIN people p ON p.id = x.person_id WHERE x.cultivar_id = c.id AND p.aliases IS NOT NULL), '')),
               c.size_class, c.color, c.bloom_description, c.foliage_description, c.description, c.notes
        FROM cultivars c JOIN cultivar_list cl ON cl.id = c.id
        LEFT JOIN cultivar_hybridizer_names h ON h.cultivar_id = c.id
        WHERE {cond}""")
    con.execute("INSERT INTO cultivars_fts(cultivars_fts) VALUES ('optimize')")


def split_database(full, out_main, out_old, built_at):
    """Writes the two files the site loads from the validated full database `full`:
    out_main = every record EXCEPT the old names (hidden by default; none of them is a parent, a child or a sport, so
               lineage never needs them); the page opens as soon as this is loaded.
    out_old  = only the old names (cultivars, cultivar_list, cultivar_hybridizers, cultivar_links, external_photos,
               images and their search index), loaded in the background and ATTACHed by the page."""
    for target, part in ((out_main, "main"), (out_old, "old")):
        tmpf = Path(str(target) + ".part")
        shutil.copy(full, tmpf)
        c = sqlite3.connect(tmpf)
        c.execute("PRAGMA foreign_keys = OFF")
        c.execute("DROP TABLE cultivars_fts")                     # contentless: rows cannot be deleted, so rebuild it
        c.execute(FTS_DDL)
        fill_fts(c, f"({OLD_COND})" if part == "old" else f"NOT ({OLD_COND})")
        c.execute("CREATE TEMP TABLE old_ids AS SELECT id FROM cultivar_list cl WHERE " + OLD_COND)
        keep = "IN" if part == "old" else "NOT IN"
        for t, col in (("cultivar_hybridizers", "cultivar_id"), ("cultivar_links", "cultivar_id"), ("external_photos", "cultivar_id"),
                       ("images", "cultivar_id"), ("cultivar_list", "id"), ("cultivars", "id")):
            c.execute(f"DELETE FROM {t} WHERE {col} {'NOT IN' if part == 'old' else 'IN'} (SELECT id FROM old_ids)")
        if part == "old":
            for (name,) in c.execute("SELECT name FROM sqlite_master WHERE type='view'").fetchall():
                c.execute(f'DROP VIEW "{name}"')
            for (name,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                                     "AND name NOT LIKE 'cultivars_fts%'").fetchall():
                if name not in SPLIT_TABLES and name != "meta":
                    c.execute(f'DROP TABLE "{name}"')
            c.execute("DELETE FROM meta")
        c.execute("INSERT OR REPLACE INTO meta VALUES ('part', ?)", (part,))
        c.execute("INSERT OR REPLACE INTO meta VALUES ('built_at', ?)", (built_at,))
        c.commit()
        c.execute("VACUUM")
        c.close()
        os.replace(tmpf, target)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--image-base-url", default=os.environ.get("AV_IMAGE_BASE_URL", DEFAULT_IMAGE_BASE_URL))
    ap.add_argument("--images-csv", default=str(DATA / "images.csv"))
    ap.add_argument("--full", action="store_true", help="write ONE complete database (no split into main + old-names files)")
    args = ap.parse_args()
    out = Path(args.out)
    image_base = args.image_base_url if args.image_base_url.endswith("/") else args.image_base_url + "/"
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".building")
    if tmp.exists():
        tmp.unlink()

    con = sqlite3.connect(tmp)
    try:
        con.executescript(SCHEMA)
    except sqlite3.OperationalError as e:
        sys.exit(f"SQLite build lacks FTS4 or schema failed: {e}")

    people = read("people.csv")
    cultivars = read("cultivars.csv")
    ch = read("cultivar_hybridizers.csv")
    par = read("parentage.csv")
    links = read("cultivar_links.csv")

    # color / bloom / foliage split out of the free-text description by split_descriptions.py; only fills fields
    # that are empty, so source and contributor values always win. The description itself is never changed.
    split_csv = DATA / "description_split.csv"
    if split_csv.exists():
        with open(split_csv, newline="", encoding="utf-8") as f:
            splits = {r["id"]: r for r in csv.DictReader(f)}
        filled = 0
        for c in cultivars:
            sp = splits.get(c["id"])
            if sp:
                for k in ("color", "bloom_description", "foliage_description"):
                    if not (c[k] or "").strip() and sp[k]:
                        c[k] = sp[k]
                        filled += 1
        print(f"Filled {filled} empty color/bloom/foliage fields from description_split.csv")

    # data/sports_page.csv (scripts/import_sports_page.py): descriptions restored from the AVSA Sports page. The PAGE WINS:
    # it sets `description` and any bloom/foliage/size value it lists (only where it disagreed). Log of every change:
    # reports/historical/sports_page/sports_page_conflicts.csv
    page_csv = DATA / "sports_page.csv"
    if page_csv.exists():
        with open(page_csv, newline="", encoding="utf-8") as f:
            page = {r["id"]: r for r in csv.DictReader(f)}
        n = 0
        for c in cultivars:
            pr = page.get(c["id"])
            if pr:
                c["description"] = pr["description"]
                for k in ("bloom_description", "foliage_description", "size_class"):
                    if pr[k]:
                        c[k] = pr[k]
                n += 1
        print(f"Applied {n} descriptions from sports_page.csv")

    with con:
        con.executemany("INSERT INTO people VALUES (?,?,?,?,?)",
                        [(p["id"], p["name"], p["kind"], nz(p["country"]), nz(p["aliases"])) for p in people])
        # parents first is not required (FKs are checked at commit, deferred below)
        con.execute("PRAGMA defer_foreign_keys = ON")
        cols = list(cultivars[0].keys())
        int_cols = {"registration_no", "registered_year", "source_row", "supplement_year", "registered_1963", "registered_mvl"}
        con.executemany(
            f"INSERT INTO cultivars ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
            [tuple((to_int(c[k]) or 0) if k in ("registered_1963", "registered_mvl") else (to_int(c[k]) if k in int_cols else nz(c[k]))
                   for k in cols) for c in cultivars])
        # lineage diagram traits (blossom color swatches, size abbreviation), parsed from the free text; blank = nothing recognized
        words = traits_lib.load_words()
        tr, unparsed = [], {}
        for c in cultivars:
            a, b = traits_lib.parse_color(c["color"], words)
            if c["color"].strip() and not a:
                unparsed[c["color"].strip()] = unparsed.get(c["color"].strip(), 0) + 1
            tr.append((a, b, traits_lib.size_code(c["size_class"]), c["id"]))
        con.executemany("UPDATE cultivars SET color_swatch = ?, color_swatch2 = ?, size_code = ? WHERE id = ?", tr)
        print(f"Color swatches: {sum(1 for t in tr if t[0])} of {sum(1 for c in cultivars if c['color'].strip())} colors recognized "
              f"({sum(1 for t in tr if t[1])} bicolors); size codes: {sum(1 for t in tr if t[2])}")
        if unparsed:
            top = sorted(unparsed.items(), key=lambda kv: -kv[1])[:10]
            print(f"  {len(unparsed)} color texts without a swatch (no stripe), most common: {top}")
        con.executemany("INSERT INTO cultivar_hybridizers VALUES (?,?,?)",
                        [(r["cultivar_id"], r["person_id"], int(r["position"])) for r in ch])
        con.executemany("INSERT INTO parentage VALUES (?,?,?,?,?)",
                        [(r["child_id"], r["parent_id"], r["role"], r["certainty"], nz(r["raw_text"])) for r in par])
        con.executemany("INSERT INTO pages VALUES (?,?,?)", read_pages())
        images_csv = Path(args.images_csv)
        if images_csv.exists():
            with open(images_csv, newline="", encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            con.executemany(
                "INSERT INTO images (cultivar_id, file, caption, credit, sort_order, width, height, source_url, added_at)"
                " VALUES (?,?,?,?,?,?,?,?,?)",
                [(r["cultivar_id"], r["file"], nz(r["caption"]), r["credit"], to_int(r["sort_order"]) or 1,
                  to_int(r["width"]), to_int(r["height"]), nz(r["source_url"]), nz(r["added_at"])) for r in rows])
        red_csv = DATA / "id_redirects.csv"
        if red_csv.exists():
            with open(red_csv, newline="", encoding="utf-8") as f:
                red = list(csv.DictReader(f))
            con.executemany("INSERT INTO id_redirects VALUES (?,?,?,?)",
                            [(r["old_id"], r["new_id"], nz(r["reason"]), nz(r["date"])) for r in red])
        ext_csv = DATA / "external_photos.csv"
        if ext_csv.exists():
            with open(ext_csv, newline="", encoding="utf-8") as f:
                ext = list(csv.DictReader(f))
            con.executemany("INSERT INTO external_photos VALUES (?,?,?,?,?,?,?,?,?)",
                            [(r["cultivar_id"], r["url"], r["source"], nz(r["gallery_title"]), nz(r.get("credit")), nz(r.get("license")),
                              nz(r.get("description")), nz(r.get("page_url")), to_int(r.get("sort_order"))) for r in ext])
        con.executemany("INSERT INTO cultivar_links VALUES (?,?,?)",
                        [(r["cultivar_id"], r["url"], r["kind"]) for r in links])
        # Materialized copy of v_cultivar_list for the search page. The view has correlated subqueries and a
        # grouped join, so counting through it per FTS hit took 5-60 s in the browser. Same columns, plus rowid
        # = the FTS docid (search joins on rowid).
        # `rid` is an explicit INTEGER PRIMARY KEY (= the FTS docid): VACUUM may renumber plain rowids when rows are
        # deleted, and the split into two files deletes rows.
        con.execute("CREATE TEMP TABLE cl0 AS SELECT * FROM v_cultivar_list ORDER BY name COLLATE NOCASE, id")
        info = con.execute("PRAGMA table_info(cl0)").fetchall()
        con.execute("CREATE TABLE cultivar_list (rid INTEGER PRIMARY KEY, " + ", ".join(f'"{r[1]}" {r[2]}' for r in info) + ")")
        con.execute("INSERT INTO cultivar_list (" + ", ".join(f'"{r[1]}"' for r in info) + ") SELECT * FROM cl0")
        con.execute("DROP TABLE cl0")
        con.execute("CREATE UNIQUE INDEX idx_cl_id ON cultivar_list(id)")
        con.execute("CREATE INDEX idx_cl_flags ON cultivar_list(kind, only_1963, only_supp_unreg)")
        con.execute("CREATE INDEX idx_cl_regno ON cultivar_list(registration_no)")
        fill_fts(con, "1")


    # ------------------------------------------------------------ validation
    problems = []
    fk = con.execute("PRAGMA foreign_key_check").fetchall()
    if fk:
        problems.append(f"foreign key violations: {len(fk)} (first: {fk[:3]})")
    # SQLite cannot validate the inverted index of a CONTENTLESS FTS4 table (it has no text to compare with), so that one
    # message is ignored; the index is checked by the row count and the search smoke tests below.
    ic = [r[0] for r in con.execute("PRAGMA integrity_check") if r[0] != "ok" and "cultivars_fts" not in r[0]]
    if ic:
        problems.append(f"integrity_check: {ic[:3]}")
    bad_red = con.execute("""SELECT old_id FROM id_redirects r
                             WHERE r.old_id IN (SELECT id FROM cultivars) OR r.new_id IN (SELECT old_id FROM id_redirects)""").fetchall()
    if bad_red:
        problems.append(f"id_redirects: old id still exists as a cultivar, or the target is itself redirected (chain): {bad_red[:3]}")
    over = con.execute("SELECT cultivar_id, count(*) FROM external_photos WHERE source = 'gesneriads-reference-web' "
                       "GROUP BY cultivar_id HAVING count(*) > 3").fetchall()
    if over:
        problems.append(f"more than 3 Gesneriad Reference Web links for: {over[:3]}")
    # species have no hybridizer, no sport parent and no seed/pollen parents (only a cross of two species may
    # have parents, and then every parent is a species); only a species may carry an authority ("Described by")
    sp_bad = con.execute("""SELECT c.id FROM cultivars c WHERE c.kind = 'species' AND (
                              c.hybridizer_raw IS NOT NULL OR c.sport_of_id IS NOT NULL
                              OR EXISTS (SELECT 1 FROM cultivar_hybridizers h WHERE h.cultivar_id = c.id)
                              OR EXISTS (SELECT 1 FROM parentage p JOIN cultivars q ON q.id = p.parent_id
                                         WHERE p.child_id = c.id AND q.kind <> 'species'))""").fetchall()
    if sp_bad:
        problems.append(f"species with a hybridizer, sport parent or non-species parent: {[r[0] for r in sp_bad][:5]}")
    au_bad = con.execute("SELECT id FROM cultivars WHERE authority IS NOT NULL AND kind <> 'species'").fetchall()
    if au_bad:
        problems.append(f"authority ('Described by') on records that are not species: {[r[0] for r in au_bad][:5]}")
    sw_bad = con.execute("SELECT id, color_swatch, color_swatch2 FROM cultivars WHERE (color_swatch IS NOT NULL AND color_swatch NOT IN (%s)) "
                         "OR (color_swatch2 IS NOT NULL AND (color_swatch IS NULL OR color_swatch2 NOT IN (%s)))"
                         % ((",".join("?" * len(traits_lib.SWATCHES)),) * 2), traits_lib.SWATCHES * 2).fetchall()
    if sw_bad:
        problems.append(f"color_swatch values outside the 24 swatches: {sw_bad[:3]}")
    cycles = find_cycles(con)
    if cycles:
        problems.append(f"{len(cycles)} ancestry cycle(s), e.g. {' -> '.join(cycles[0])}")

    one = lambda sql, *a: con.execute(sql, a).fetchone()[0]
    counts = {t: one(f"SELECT count(*) FROM {t}") for t in
              ("cultivars", "people", "parentage", "cultivar_hybridizers", "cultivar_links", "images", "external_photos")}
    counts["cultivars_fts"] = one("SELECT count(*) FROM cultivars_fts_docsize")  # a contentless table cannot be counted directly
    if counts["cultivars_fts"] != counts["cultivars"]:
        problems.append("FTS row count differs from cultivars")
    if counts["cultivars"] != len(cultivars) or counts["parentage"] != len(par):
        problems.append("row counts differ from CSV")

    # smoke tests of the query templates
    sample = con.execute("""
        SELECT child_id FROM edges GROUP BY child_id
        ORDER BY count(*) DESC, child_id LIMIT 1""").fetchone()[0]
    rec_anc = con.execute("""
        WITH RECURSIVE anc(child_id, parent_id, depth) AS (
          SELECT child_id, parent_id, 1 FROM edges WHERE child_id = ?
          UNION SELECT e.child_id, e.parent_id, anc.depth+1 FROM edges e JOIN anc ON e.child_id = anc.parent_id
          WHERE anc.depth < 12)
        SELECT count(*), max(depth) FROM anc""", (sample,)).fetchone()
    deepest = con.execute("""
        WITH RECURSIVE anc(root, id, depth) AS (
          SELECT id, id, 0 FROM cultivars WHERE kind='cultivar'
          UNION ALL SELECT anc.root, e.parent_id, anc.depth+1 FROM anc JOIN edges e ON e.child_id = anc.id
          WHERE anc.depth < 25)
        SELECT root, max(depth) d FROM anc GROUP BY root ORDER BY d DESC LIMIT 1""").fetchone() if not cycles else None
    fts = con.execute("SELECT count(*) FROM cultivars_fts WHERE cultivars_fts MATCH ?", ('"rob*" "sticky*"',)).fetchone()[0]
    fts2 = con.execute("SELECT l.name FROM cultivars_fts f JOIN cultivar_list l ON l.rowid = f.docid WHERE cultivars_fts MATCH ? ORDER BY l.name LIMIT 3", ('"lavender*" "ruffled*"',)).fetchall()

    sport_sample = one("SELECT id FROM cultivars WHERE sport_of_id IS NOT NULL ORDER BY id LIMIT 1")
    ran = 0
    for stmt in QUERIES_SQL.split(";"):
        body = " ".join(l for l in stmt.splitlines() if not l.lstrip().startswith("--")).strip()
        if not body:
            continue
        try:
            con.execute(body, {"id": sport_sample if "sport_of_id IS NULL" in body else sample,
                               "max_depth": 8, "q": '"sticky*"', "ph": "sticky"}).fetchall()
            ran += 1
        except sqlite3.Error as e:
            problems.append(f"queries.sql template failed: {e}: {body[:60]!r}")

    now = datetime.datetime.now().replace(microsecond=0).isoformat(sep=" ")
    con.executemany("INSERT INTO meta VALUES (?,?)", [
        ("built_at", now), ("schema_version", "3"), ("image_base_url", image_base),
        *[(f"count_{k}", str(v)) for k, v in counts.items()]])
    # numbers for the search page's header, kept in meta so the page does not have to count (the old names are loaded later)
    st = con.execute("""SELECT coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0), 0), coalesce(sum(only_1963 = 1), 0),
                               coalesce(sum(only_supp_unreg = 1), 0),
                               coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0 AND has_ancestry), 0),
                               coalesce(sum(kind='cultivar' AND only_1963 = 0 AND only_supp_unreg = 0 AND has_description), 0)
                        FROM cultivar_list""").fetchone()
    con.executemany("INSERT INTO meta VALUES (?,?)", [(k, str(v)) for k, v in zip(("stat_n", "stat_old", "stat_supp", "stat_anc", "stat_desc"), st)])
    kinds = dict(con.execute("SELECT kind, count(*) FROM cultivars GROUP BY kind").fetchall())
    con.commit()
    con.execute("VACUUM")
    con.close()
    old_out = out.with_name(out.stem + "-old" + out.suffix)
    if args.full:
        os.replace(tmp, out)
        if old_out.exists():
            old_out.unlink()
    else:
        split_database(tmp, out, old_out, now)
        tmp.unlink()
    (out.parent / "queries.sql").write_text(QUERIES_SQL, encoding="utf-8")
    # what the Saintpaulia Hybridizer (site/Hybridizer/) reads from the finished files (docs/official-db-contract.md)
    problems += hybridizer_contract.check(out, None if args.full else old_out)

    print(f"Built {out}  ({out.stat().st_size/1024:.0f} KB)" + ("" if args.full else f" + {old_out.name} ({old_out.stat().st_size/1024:.0f} KB)"))
    print("rows:", counts)
    print("cultivars by kind:", kinds)
    print(f"smoke: ancestors of {sample!r}: {rec_anc[0]} edges, depth {rec_anc[1]}; "
          f"deepest cultivar lineage: {deepest}; fts 'rob* sticky*': {fts} hits; "
          f"'lavender ruffled' first: {[r[0] for r in fts2]}")
    if problems:
        print("PROBLEMS:")
        for p in problems:
            print(" -", p)
        sys.exit(1)
    print(f"query templates executed: {ran}")
    print("All checks passed.")


if __name__ == "__main__":
    main()
