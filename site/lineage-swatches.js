/* The 24 blossom-color swatches of the lineage diagram (plan: notes/lineage-diagram-plan.md).
   One hex per swatch, used in light and dark mode (each stripe is outlined so white and pale ones stay visible).
   The build step stores one of these keys per color (and a second key for a bicolor); no key = no stripe. */
"use strict";
const COLOR_SWATCHES = [
  { key: "white",          label: "White",           hex: "#ffffff" },
  { key: "pink-light",     label: "Light pink",      hex: "#f8c8dc" },
  { key: "pink",           label: "Pink",            hex: "#ee82ae" },
  { key: "pink-dark",      label: "Dark pink",       hex: "#d6407f" },
  { key: "rose",           label: "Rose",            hex: "#e0506b" },
  { key: "coral",          label: "Coral / peach",   hex: "#ff8a6b" },
  { key: "red",            label: "Red",             hex: "#d62828" },
  { key: "red-dark",       label: "Dark red",        hex: "#8f1d1d" },
  { key: "wine",           label: "Wine / burgundy", hex: "#6e1230" },
  { key: "fuchsia",        label: "Fuchsia",         hex: "#e0239a" },
  { key: "fuchsia-dark",   label: "Dark fuchsia",    hex: "#a3126f" },
  { key: "orchid-light",   label: "Light orchid",    hex: "#e6b3e6" },
  { key: "orchid",         label: "Orchid",          hex: "#cf6fd0" },
  { key: "orchid-dark",    label: "Dark orchid",     hex: "#9a3a9d" },
  { key: "purple-light",   label: "Light purple",    hex: "#c4a6e3" },
  { key: "purple",         label: "Purple",          hex: "#8a4fc4" },
  { key: "purple-dark",    label: "Dark purple",     hex: "#51267f" },
  { key: "lavender-light", label: "Light lavender",  hex: "#d9d4f3" },
  { key: "lavender",       label: "Lavender",        hex: "#a99be0" },
  { key: "blue-light",     label: "Light blue",      hex: "#a9cdf0" },
  { key: "blue",           label: "Blue",            hex: "#4a86d4" },
  { key: "blue-dark",      label: "Dark blue",       hex: "#1b3f8f" },
  { key: "yellow",         label: "Yellow",          hex: "#f2d33c" },
  { key: "green",          label: "Green",           hex: "#5aa85a" },
];
const SWATCH_HEX = Object.fromEntries(COLOR_SWATCHES.map((s) => [s.key, s.hex]));

/* Size abbreviations shown under the name in the lineage diagram (same values as traits_lib.SIZE_CODES; test_traits.py checks). */
const SIZE_KEY = [
  { code: "M",   name: "Miniature" },
  { code: "SM",  name: "Semiminiature" },
  { code: "SS",  name: "Small standard" },
  { code: "S",   name: "Standard" },
  { code: "L",   name: "Large" },
  { code: "MT",  name: "Miniature trailer" },
  { code: "SMT", name: "Semiminiature trailer" },
  { code: "ST",  name: "Standard trailer" },
  { code: "T",   name: "Trailer" },
];
