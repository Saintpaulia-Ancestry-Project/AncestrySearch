"""The part of the official database the Saintpaulia Hybridizer (site/Hybridizer/) depends on.

docs/official-db-contract.md explains each line. build_db.py calls check() after it writes the database, so a change
that would break the Hybridizer fails the build ("All checks passed." is not printed). Run it alone with
`python scripts/hybridizer_contract.py` to check the committed files in site/.

When the Hybridizer starts to read something new (js/app/official.js, snapshots.js, offline.js), add it here AND in the doc.
"""
import sqlite3
import sys
from pathlib import Path

# name -> columns the Hybridizer reads, for the MAIN file (site/avancestry.sqlite). Tables, views and FTS tables alike.
MAIN = {
    "cultivars": ["id", "name", "kind", "description"],
    "cultivar_list": ["rid", "id", "name", "kind", "size_class", "registration_no", "registered_year",
                      "hybridizers", "has_ancestry", "has_descendants", "photo"],
    "edges": ["child_id", "parent_id", "role", "certainty"],
    "id_redirects": ["old_id", "new_id"],
    "meta": ["key", "value"],
}
MAIN_FTS = "cultivars_fts"              # joined on docid = cultivar_list.rid
MAIN_META_KEYS = ["built_at", "image_base_url", "part"]
# The names hidden by default live in the second file; the Hybridizer ATTACHes it and runs the same search/lookup there.
OLD = {
    "cultivars": ["id", "name", "kind", "description"],
    "cultivar_list": ["rid", "id", "name", "kind", "size_class", "registration_no", "registered_year",
                      "hybridizers", "has_ancestry", "has_descendants", "photo"],
    "meta": ["key", "value"],
}
OLD_META = {"part": "old"}              # and built_at, equal to the main file's


def _columns(con, name):
    return [r[1] for r in con.execute(f'PRAGMA table_info("{name}")')]


def _check_shape(con, spec, label, problems):
    for name, cols in spec.items():
        have = _columns(con, name)
        if not have:
            problems.append(f"Hybridizer contract: {label} has no table/view {name!r}")
            continue
        for c in cols:
            if c not in have:
                problems.append(f"Hybridizer contract: {label}.{name} has no column {c!r}")


def check(main_path, old_path=None):
    """Returns a list of problems (empty = fine). old_path None = a single full database (build_db.py --full)."""
    problems = []
    main_path = Path(main_path)
    if not main_path.exists():
        return [f"Hybridizer contract: {main_path} does not exist"]
    con = sqlite3.connect(f"file:{main_path.as_posix()}?mode=ro", uri=True)
    try:
        _check_shape(con, MAIN, main_path.name, problems)
        if not con.execute("SELECT 1 FROM sqlite_master WHERE name = ?", (MAIN_FTS,)).fetchone():
            problems.append(f"Hybridizer contract: {main_path.name} has no search index {MAIN_FTS}")
        meta = dict(con.execute("SELECT key, value FROM meta").fetchall()) if "meta" in MAIN and _columns(con, "meta") else {}
        for k in MAIN_META_KEYS if old_path else [k for k in MAIN_META_KEYS if k != "part"]:
            if not meta.get(k):
                problems.append(f"Hybridizer contract: {main_path.name} meta has no {k!r}")
        if not _columns(con, "edges"):
            return problems
        # Lineage runs on the main file alone, so every cultivar named by an edge must be in it.
        missing = con.execute("""SELECT count(*) FROM (SELECT child_id AS i FROM edges UNION SELECT parent_id FROM edges)
                                 WHERE i NOT IN (SELECT id FROM cultivars)""").fetchone()[0]
        if missing:
            problems.append(f"Hybridizer contract: {missing} cultivar id(s) used by edges are not in {main_path.name} "
                            "(the lineage view needs every ancestor and descendant in the main file)")
        # Every id_redirects target must exist somewhere (main or old file); one hop only.
        old_ids = set()
        if old_path and Path(old_path).exists():
            oc = sqlite3.connect(f"file:{Path(old_path).as_posix()}?mode=ro", uri=True)
            old_ids = {r[0] for r in oc.execute("SELECT id FROM cultivars")}
            oc.close()
        for (new_id,) in con.execute("SELECT DISTINCT new_id FROM id_redirects").fetchall():
            if new_id in old_ids:
                continue
            if not con.execute("SELECT 1 FROM cultivars WHERE id = ?", (new_id,)).fetchone():
                problems.append(f"Hybridizer contract: id_redirects points to {new_id!r}, which is in neither file")
    finally:
        con.close()
    if old_path:
        old_path = Path(old_path)
        if not old_path.exists():
            problems.append(f"Hybridizer contract: {old_path} does not exist")
        else:
            oc = sqlite3.connect(f"file:{old_path.as_posix()}?mode=ro", uri=True)
            try:
                _check_shape(oc, OLD, old_path.name, problems)
                ometa = dict(oc.execute("SELECT key, value FROM meta").fetchall())
                for k, v in OLD_META.items():
                    if ometa.get(k) != v:
                        problems.append(f"Hybridizer contract: {old_path.name} meta {k!r} is {ometa.get(k)!r}, expected {v!r}")
                if not ometa.get("built_at"):
                    problems.append(f"Hybridizer contract: {old_path.name} meta has no 'built_at'")
                elif ometa["built_at"] != meta.get("built_at"):
                    problems.append("Hybridizer contract: the two files have different built_at (the app would reload the old names every time)")
            finally:
                oc.close()
    return problems


if __name__ == "__main__":
    site = Path(__file__).resolve().parent.parent / "site"
    old = site / "avancestry-old.sqlite"
    found = check(site / "avancestry.sqlite", old if old.exists() else None)
    for p in found:
        print(" -", p)
    print("Hybridizer contract: " + ("FAILED" if found else "ok"))
    sys.exit(1 if found else 0)
