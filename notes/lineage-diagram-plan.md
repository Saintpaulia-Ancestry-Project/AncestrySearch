# Lineage diagram: trait context (plan, 2026-12-01)

Goal: show blossom color, leaf type and plant size on the lineage graph nodes without slowing the page or
cluttering the picture. Front end draws only; parsing happens once at build time.

## What the code and data look like today
- Graph: `renderGraph` in site/app.js (~line 880-960), Cytoscape 3.30.2 + dagre. Nodes are `width/height: "label"`
  round rectangles; the label is the cultivar name only. The SQL for the node info is
  `SELECT id, name, kind FROM cultivars WHERE id IN (...)`.
- Node fill = kind (cultivar/stub/seedling/species). Node **border** = parent role (seed solid, pollen dashed,
  sport dotted) and the focus cultivar. So border style is TAKEN: do not use it for registered/unregistered.
- The outline view (default on phones) is separate HTML, so it needs its own (cheaper) version of the same traits.
- Data (cultivars of kind=cultivar, 16,590 of 31,600 records have a color; 14,798 a size class):
  - `color`: free text, 2,127 distinct values ("Pink", "Dark blue", "Blue/white", "White/pink", "Light pink", ...).
    "A/B" is usually bicolor, but order is not consistent ("Blue/white" vs "White/blue").
  - `size_class`: only 10 values (Standard, Large, Semiminiature, Miniature, Small standard, + trailer variants).
  - Leaf: only inside `foliage_description` (free text, 16,708 filled, 6,655 distinct: "plain", "quilted", "variegated",
    "tailored", "ruffled", "dark green", ...). Bloom form is in `bloom_description` (double, semidouble, single, star, fringed).
  - Many records have none of these (about half have no color). Show nothing for those; never guess.

## Step 1: derive codes at build time (build_db.py)
Add columns to `cultivars` (or a small `cultivar_traits` table, to keep the main table tidy), filled by a function in
scripts/names_lib.py or a new scripts/traits_lib.py so it is unit-testable:
- `color_swatch` + `color_swatch2` (second half of "A/B", "A and B"; stored sorted so order never matters): ONE of 24 fixed
  swatches, chosen from the data (cultivar counts per bucket, 2026-12-01). No color, "two tone"/"multicolor" with no named
  color, or unrecognized text = NULL = no stripe (never guessed). Swatches:
  white (1: white, ivory, cream); pink light/medium/dark (3; pale, soft, pastel -> light; deep, hot, dark -> dark);
  rose (1: rose, rose pink); red medium/dark (2: red, cherry, reddish; dark red, maroon);
  wine (1: wine, burgundy); coral/peach (1: coral, peach, salmon); fuchsia medium/dark (2: fuchsia, magenta, cerise, raspberry);
  orchid light/medium/dark (3: orchid, plum); purple light/medium/dark (3: purple, violet, amethyst);
  lavender light/medium (2: lavender, lilac, mauve, wisteria); blue light/medium/dark (3: blue, royal, sky);
  yellow (1); green (1). Total 24. Shade words: light/pale/soft/pastel = light; dark/deep/darker/hot = dark;
  medium/bright/vivid/clear/none = medium.
  Rose and wine are the two swatches added because medium pink (~4,800) and medium red (~1,900) were the most overloaded buckets.
  Open (user to place): orchid, fuchsia and lavender positions, and whether mauve/lilac go with lavender or orchid, and violet
  as its own swatch later. Swatch colors are hand-picked and checked for distinguishability in light and dark mode.
  The full original text stays in the tooltip.
- `size_code`: Miniature=M, Semiminiature=SM, Small standard=SS, Standard=S, Large=L; trailer variants add "T" (ST, MT, SMT, T).
- `leaf_code`: from foliage_description keywords, short list: Q quilted, P plain, V variegated, T tailored, R ruffled/wavy,
  G girl/ (only if it appears in the data). A foliage can have two ("plain, quilted"): keep at most two codes.
- Optional later: `form_code` (S, SD, D, star, fringed) from bloom_description.
- Unparseable = NULL. build_db.py prints the 40 most common unparsed color texts (and counts) so the word list can be
  tuned, and a check that every parsed value is inside the fixed vocabulary. Parsing is data, not guessing: a lookup table
  in a CSV (data/trait_words.csv: word, field, code) is easier to review than code.
- The cost: columns only, no new joins. DB size grows by a few hundred KB; the split old/main DB files both need the
  columns if old-name records can appear in a lineage (they can: parents from the 1963 list).

## Step 2: draw (graph)
1. Query: `SELECT id, name, kind, color_family, color_family2, size_code, leaf_code, color, size_class, foliage_description ...`.
2. **Color stripe** (spike done 2026-12-01: site/tests/lineage-stripe-spike.html, swatches in site/lineage-swatches.js).
   Both techniques draw in Cytoscape 3.30.2 in light and dark mode. DECISION: a **thin band along the bottom edge** of the node,
   drawn as a tiny SVG `background-image` (100% wide, 6 px high, `background-clip: node`, two halves for a bicolor), cached per
   swatch pair (about 100 distinct pairs). The whole-node gradient fill (A in the spike) works technically but makes the label
   unreadable on dark halves (light mode) and white halves (dark mode), so it is rejected. Still to tune: a white band is faint on
   a pale node in light mode (add a thin outline to the SVG), and band height (6 px now) on phones.
3. **Second label line**: `Name\nSM · Q` (size then leaf). Cytoscape `text-wrap: wrap` already handles `\n`. Omit the line
   when both codes are empty so nodes stay compact.
4. Colorblind rule: the stripe never stands alone. The tooltip and the legend give the color name; with the stripe toggled on
   also append the color family initial to the second line only when asked (setting "Show color names").
5. **Legend + toggle**: a small "Show: [Colors] [Size] [Leaf]" checkbox row above the graph (state in localStorage, default on
   for color, size and leaf). Toggling restyles via classes / re-labels in one call; no re-query.
6. **Tooltip** (plain positioned div, no new library): on hover/tap-hold show full color, size class, foliage and bloom text
   and registration year. On phones the first tap shows the tooltip and a second tap navigates (today a tap navigates at once;
   keep that unless user prefers otherwise: decision below).

## Step 3: outline view
Add a compact color dot (CSS circle, two halves via `linear-gradient`) and the same `SM · Q` text before the name. Same
parsed columns, no extra work.

## Step 4: trait highlighting (best second feature)
A "Highlight" select (Color: pink/blue/..., Size, Leaf, Double) on the lineage panel. Add class `.dim` (opacity 0.25) to
non-matching nodes in one `cy.batch()` call; the outline view gets a CSS class instead. Needs only the already loaded node
data. Useful for tracing a trait down a line.

## Step 5 (small extras, each independent, in value order)
1. Repeated-ancestor badge in the graph (the outline already links back to the first appearance; compute counts from edges).
2. Edge styling is already done (seed/pollen/sport). Add a "?" label on `certainty != known` edges only if users ask.
3. Species nodes: hexagon shape instead of just a different fill (one selector line).
4. Camera marker for cultivars with a hosted or AVSA photo (label suffix, not an image).
5. Skip: hybridizer/decade tint (the border and the stripe already use the color channels), parent ♀/♂ hints (line style and
   border already encode role).

## Testing
- Unit test for the parser (tests/ or scripts/test_traits.py): bicolor order, "Blue/white", "pink and white", shades,
  unknown text -> NULL, trailers.
- build_db.py check that all codes belong to the vocabulary; report parse coverage (target: every cultivar with a color
  gets a family when the text names a known color).
- Browser test via `scripts/run_browser_test.py` (new tests/lineage-traits-test.html): stripe styles present on a known
  bicolor cultivar, toggles change labels, highlight dims the right nodes, dark mode contrast of label over stripe.
- Check performance on the biggest lineage (MAX_GRAPH_NODES) with all traits on.

## Decisions (user, 2026-12-01)
1. Color: 24 fixed swatches (hue x shade, plus rose and wine; see step 1), no stripe when there is no recognized color. Open: user places orchid, fuchsia, lavender (review the swatch sheet).
2. Leaf type ON by default, together with color and size.
3. Phone: tap opens the cultivar; the tooltip is on long-press.
4. Bicolor order does not matter: two halves; "Blue/white" and "White/blue" draw the same (store sorted).
5. Hybridizer app (site/Hybridizer) lineage view: same treatment later; out of scope for the first pass.

## Order of work
1) spike the stripe (step 2.2) -> 2) parser + build columns + tests -> 3) graph labels/stripe/toggle -> 4) tooltip ->
5) outline dot -> 6) highlighting -> 7) extras. Remember the deploy rule (rebuild both sqlite files + xlsx) when the schema changes.
Add the items to notes/todo.md once approved.

## Status (2026-12-01)
- DONE: scripts/traits_lib.py (parse_color, size_code), data/color_words.csv (editable word list: move mauve/lilac etc. here),
  scripts/test_traits.py (PASS), build_db.py columns `color_swatch`, `color_swatch2`, `size_code` + a build check on the swatch keys.
  Coverage on the real data: 26,180 of 26,222 colors recognized (4,138 bicolors); 14 texts get no stripe (Multicolor with no
  named color 18, Gray, Two-tone, Rosy, Black, Silver, ...). site/lineage-swatches.js is the 24-swatch palette (test_traits checks
  its keys against the parser). Leaf code NOT built yet (only color and size were asked for in the spike); size codes:
  M, SM, SS, S, L, MT, SMT, ST, T.
- NOT DONE: the committed site/avancestry*.sqlite were not rebuilt (do it with the graph change; deploy rule in CLAUDE.md).
- TO BUILD: an **abbreviation legend drop-down** on the lineage section (a "Key" disclosure next to the Show: toggles): size codes
  with their class names, the 24 color swatches with names (what a stripe and a two-halves stripe mean), and later the leaf
  codes. The same list is reused by the outline view. Location to confirm: in the lineage controls row, collapsed by default.

## Status update (2026-12-01, later): GRAPH CHANGE BUILT (uncommitted)
- Done: bottom-band stripe + size on the second label line (graph), color dot + size chip (outline), Show: Color / Size toggles
  (remembered in localStorage `lineage-show`; the Color toggle applies in place, the Size toggle redraws), tooltip with the exact
  color and size text (hover with a mouse, long-press on touch; a tap still opens the cultivar), and the **Key to colors and
  abbreviations** drop-down under the controls (sizes with names, 24 swatches). site/avancestry.sqlite and avancestry-old.sqlite
  were rebuilt. Test: `python scripts/run_browser_test.py tests/lineage-traits-test.html` (25 checks) + scripts/test_traits.py.
- Decided: NO leaf type. Highlight-a-trait (step 4) and the extras (step 5) are still open.
- Not done: Hybridizer app (site/Hybridizer) lineage view; commit/push (deploy rule: both sqlite files + xlsx go with the change).

