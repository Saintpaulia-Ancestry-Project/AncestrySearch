"""Write site/Hybridizer/precache.json: the files the service worker stores when it is installed, so the app opens offline from the very first start.

    python scripts/make_precache.py

The list holds the app's own files (html, css, js, icons, manifest) and the vendored libraries it needs; test pages and scripts are left out.
It only has to be regenerated when a file is ADDED or REMOVED (changed files are picked up by the service worker itself, which fetches network first).
The Pages workflow runs it too; a Node test fails when the committed list is out of date. Standard library only.
"""
import json
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "site" / "Hybridizer"
SKIP_DIRS = {"tools", "test"}
SKIP_FILES = {"sync-test.html", "package.json", "precache.json", "sw.js"}
VENDOR = ["sql-wasm.js", "sql-wasm.wasm", "cytoscape.min.js", "dagre.min.js", "cytoscape-dagre.js", "qrcode.min.js", "jsQR.js"]


def listing():
    files = []
    for p in sorted(APP.rglob("*")):
        rel = p.relative_to(APP)
        if not p.is_file() or rel.parts[0] in SKIP_DIRS or p.name in SKIP_FILES or p.suffix in {".md", ".map"}:
            continue
        files.append(rel.as_posix())
    files += [f"../vendor/{v}" for v in VENDOR]
    return files


def main():
    files = listing()
    missing = [f for f in files if not (APP / f).resolve().exists()]
    if missing:
        raise SystemExit("listed but missing: " + ", ".join(missing))
    (APP / "precache.json").write_text(json.dumps({"files": files}, indent=1) + "\n", encoding="utf-8")
    print(f"precache.json: {len(files)} files")


if __name__ == "__main__":
    main()
