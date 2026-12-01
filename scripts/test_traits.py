"""Tests for traits_lib.py:   .venv/Scripts/python scripts/test_traits.py"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import traits_lib as t

ROOT = Path(__file__).resolve().parents[1]
bad = []


def eq(label, got, want):
    if got != want:
        bad.append(f"{label}: got {got!r}, want {want!r}")


W = t.load_words()
for text, want in [
    ("Pink", ("pink", None)), ("Light pink", ("pink-light", None)), ("Pale pink", ("pink-light", None)),
    ("Dark pink", ("pink-dark", None)), ("Hot pink", ("pink-dark", None)), ("Bright pink", ("pink", None)),
    ("Blue/white", ("white", "blue")), ("White/blue", ("white", "blue")), ("Pink and white", ("white", "pink")),
    ("Dark blue, white edge", ("white", "blue-dark")), ("Medium blue", ("blue", None)),
    ("Light red", ("red", None)), ("Dark red", ("red-dark", None)), ("Wine", ("wine", None)), ("Burgundy", ("wine", None)),
    ("Dark lavender", ("lavender", None)), ("Light fuchsia", ("fuchsia", None)), ("Dark fuchsia", ("fuchsia-dark", None)),
    ("Reddish purple", ("purple", None)), ("Pinkish", ("pink", None)), ("Sky blue", ("blue-light", None)),
    ("Navy", ("blue-dark", None)), ("Multicolor (white, pink)", ("white", "pink")),
    ("Multicolor (white, pink, green)", ("white", "pink")),
    ("Pink two-tone", ("pink", None)), ("Two-tone", (None, None)), ("Pink, dark edge", ("pink", None)),
    ("Medium blue, geneva", ("blue", None)), ("Rose pink", ("pink", None)), ("Dark rose", ("rose", None)),
    ("", (None, None)), (None, (None, None)), ("?", (None, None)), ("unknown", (None, None)),
]:
    eq(f"parse_color({text!r})", tuple(t.parse_color(text, W)), want)
eq("order does not matter", t.parse_color("blue/white", W), t.parse_color("white/blue", W))

eq("size Standard", t.size_code("Standard"), "S")
eq("size Semiminiature trailer", t.size_code("Semiminiature trailer"), "SMT")
eq("size blank", t.size_code(""), None)
eq("size unknown", t.size_code("Giant"), None)

# every swatch key exists in the front-end file, in the same order; every word-list hue is usable
js = (ROOT / "site" / "lineage-swatches.js").read_text(encoding="utf-8")
eq("swatch keys match site/lineage-swatches.js", re.findall(r'key: "([a-z-]+)"', js), t.SWATCHES)
size_js = dict(re.findall(r'code: "([A-Z]+)",\s+name: "([^"]+)"', js))
eq("size codes match site/lineage-swatches.js", size_js, {v: k for k, v in t.SIZE_CODES.items()})
for w, v in W.items():
    if v[0] == "hue" and v[1] not in t.SHADES:
        bad.append(f"color_words.csv: unknown hue {v[1]!r} for {w!r}")
for h in t.SHADES:
    for s in "lmd":
        if t.swatch_key(h, s) not in t.SWATCHES:
            bad.append(f"swatch_key({h},{s}) = {t.swatch_key(h, s)!r} is not a swatch")
print("PASS" if not bad else "FAIL\n" + "\n".join(bad))
sys.exit(1 if bad else 0)
