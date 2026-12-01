"""Lineage-diagram traits derived at build time from the free-text color and size_class fields
(plan: notes/lineage-diagram-plan.md). Used by build_db.py; tested by scripts/test_traits.py.

Color: up to TWO swatch keys per cultivar (a bicolor), from the 24 fixed swatches of site/lineage-swatches.js.
  The word list is data/color_words.csv (word, kind hue|shade, value, shade): edit it to move a word (e.g. mauve) to
  another swatch. No recognized color = no swatch: never guessed. Order never matters: the two keys are stored in
  the canonical order below, so "Blue/white" and "White/blue" give the same pair.
Size: the abbreviation shown on the diagram.
"""
import csv
import re
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"

# canonical order = order in site/lineage-swatches.js (test_traits.py checks they agree)
SWATCHES = ["white", "pink-light", "pink", "pink-dark", "rose", "coral", "red", "red-dark", "wine", "fuchsia", "fuchsia-dark",
            "orchid-light", "orchid", "orchid-dark", "purple-light", "purple", "purple-dark", "lavender-light", "lavender",
            "blue-light", "blue", "blue-dark", "yellow", "green"]
# hue -> shades that exist as a swatch: l = light, m = medium, d = dark
SHADES = {"white": "m", "pink": "lmd", "rose": "m", "red": "md", "wine": "m", "coral": "m", "fuchsia": "md", "orchid": "lmd",
          "purple": "lmd", "lavender": "lm", "blue": "lmd", "yellow": "m", "green": "m"}
KEY_OVERRIDE = {("red", "d"): "red-dark", ("fuchsia", "d"): "fuchsia-dark"}

SIZE_CODES = {"Miniature": "M", "Semiminiature": "SM", "Small standard": "SS", "Standard": "S", "Large": "L",
              "Miniature trailer": "MT", "Semiminiature trailer": "SMT", "Standard trailer": "ST", "Trailer": "T"}

_SEGMENT = re.compile(r"[/,;&+()]| and | with | to ")


def load_words(path=None):
    """{word: ('hue', hue, implied_shade) | ('shade', 'l'|'m'|'d', '')}"""
    out = {}
    with open(path or DATA / "color_words.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["kind"] == "hue":
                out[r["word"]] = ("hue", r["value"], {"light": "l", "dark": "d", "": ""}[r["shade"]])
            else:
                out[r["word"]] = ("shade", {"light": "l", "medium": "m", "dark": "d"}[r["value"]], "")
    return out


def swatch_key(hue, shade):
    """The swatch for a hue and a wanted shade ('l', 'm', 'd'); a shade the hue has no swatch for falls back to medium."""
    shade = shade if shade in SHADES[hue] else "m"
    if (hue, shade) in KEY_OVERRIDE:
        return KEY_OVERRIDE[(hue, shade)]
    return hue if shade == "m" else f"{hue}-{'light' if shade == 'l' else 'dark'}"


def parse_color(text, words=None):
    """-> (swatch1, swatch2) with None where absent. Each segment ('Dark blue', 'white edge') gives at most one swatch:
    its LAST hue word (the noun: 'reddish purple' = purple) with the segment's shade word (none = medium). A word ending
    in -ish counts only when it is the segment's only hue. A segment with a shade but no hue ('dark edge') gives nothing.
    More than two swatches: the first two in reading order."""
    words = words or load_words()
    found = []
    for seg in _SEGMENT.split((text or "").lower()):
        toks = re.findall(r"[a-z]+", seg)
        hues = [(t, words[t]) for t in toks if t in words and words[t][0] == "hue"]
        if not hues:
            continue
        solid = [h for h in hues if not h[0].endswith("ish")] or hues
        h = solid[-1][1]
        shade = h[2] or next((x[1][2] for x in hues if x[1][2]), "") or next((words[t][1] for t in toks if t in words and words[t][0] == "shade"), "m")
        key = swatch_key(h[1], shade)
        if key not in found:
            found.append(key)
    found = sorted(found[:2], key=SWATCHES.index)
    return (found + [None, None])[:2]


def size_code(size_class):
    return SIZE_CODES.get((size_class or "").strip())
