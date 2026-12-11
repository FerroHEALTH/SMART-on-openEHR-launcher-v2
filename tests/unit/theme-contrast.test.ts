// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SYNTAX_KINDS } from "@/lib/sample-app/syntax";

const CSS = readFileSync(new URL("../../src/styles/app.css", import.meta.url), "utf8");

type Rgba = readonly [r: number, g: number, b: number, a: number];
type Tokens = ReadonlyMap<string, Rgba>;

function parseColour(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex?.[1] !== undefined) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  if (rgb !== null) {
    return [
      Number(rgb[1]),
      Number(rgb[2]),
      Number(rgb[3]),
      rgb[4] === undefined ? 1 : Number(rgb[4]),
    ];
  }
  throw new Error(`The theme holds a colour this test cannot read: ${value}`);
}

/** Reads the custom properties of the first block that follows `opener`. */
function tokensAfter(opener: string): Tokens {
  const start = CSS.indexOf(opener);
  if (start < 0) throw new Error(`app.css has no block ${opener}`);
  const open = CSS.indexOf("{", start + opener.length - 1);
  const close = CSS.indexOf("}", open);
  const tokens = new Map<string, Rgba>();
  for (const match of CSS.slice(open + 1, close).matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    const [, name, value] = match;
    if (name === undefined || value === undefined || name === "radius") continue;
    tokens.set(name, parseColour(value.trim()));
  }
  return tokens;
}

const LIGHT = tokensAfter(":root {");
const DARK = tokensAfter("@media (prefers-color-scheme: dark) {\n  :root {");

function over(top: Rgba, ground: Rgba): Rgba {
  const a = top[3];
  const mix = (t: number, g: number) => t * a + g * (1 - a);
  return [mix(top[0], ground[0]), mix(top[1], ground[1]), mix(top[2], ground[2]), 1];
}

function token(tokens: Tokens, name: string): Rgba {
  const [base, alpha] = name.split("/");
  const colour = tokens.get(base ?? "");
  if (colour === undefined) throw new Error(`app.css defines no --${base}`);
  return alpha === undefined ? colour : [colour[0], colour[1], colour[2], Number(alpha) / 100];
}

/** Resolves a ground, painting each translucent layer over the ones below it, page first. */
function ground(tokens: Tokens, layers: readonly string[]): Rgba {
  return layers.reduce<Rgba>(
    (below, layer) => over(token(tokens, layer), below),
    [255, 255, 255, 1],
  );
}

// WCAG 2.2 relative luminance and contrast ratio: https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
function luminance([r, g, b]: Rgba): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** A foreground token, the layers it sits on (page first), and what the pages use it for. */
type Pair = readonly [fg: string, layers: readonly string[], use: string];

const PAGE = ["background"];
const CARD = ["background", "card"];
const PANEL = ["background", "muted"];

// SC 1.4.3: text at 4.5:1.
const TEXT: readonly Pair[] = [
  ["foreground", PAGE, "body text"],
  ["foreground", CARD, "text on a card, a dialog, a sheet"],
  ["foreground", PANEL, "text in the launch bar"],
  ["muted-foreground", PAGE, "help text"],
  ["muted-foreground", CARD, "help text on a card"],
  ["muted-foreground", PANEL, "help text in the launch bar"],
  ["foreground/60", PANEL, "an inactive tab"],
  ["primary", PAGE, "links and section headings"],
  ["primary", CARD, "links on a card"],
  ["primary", PANEL, "the status line's links in the launch bar"],
  ["primary-foreground", [...PAGE, "primary"], "a primary button"],
  ["primary-foreground", [...PAGE, "primary-hover"], "a primary button under the pointer"],
  ["secondary-foreground", [...PAGE, "secondary"], "a secondary button or badge"],
  ["accent-foreground", [...CARD, "accent"], "a highlighted menu item"],
  ["destructive", PAGE, "an error message"],
  ["destructive", CARD, "an error on a card"],
  ["destructive", PANEL, "an error in the launch bar"],
  ["destructive", [...CARD, "destructive-ground"], "an error alert"],
  ["destructive", [...PAGE, "destructive/10"], "a destructive button"],
  ["success", PAGE, "a success message"],
  ["success", PANEL, "the Ready line in the launch bar"],
  ["success", [...CARD, "success-ground"], "a success badge"],
  ["warning", PAGE, "a warning"],
  ["warning", PANEL, "the simulated error in the launch bar"],
  ["warning", [...PAGE, "warning-ground"], "the sandbox badge"],
  ["warning", [...CARD, "warning-ground"], "a warning badge on a card"],
  ["warning", [...PANEL, "warning-ground"], "the simulated-error badge in the launch bar"],
  ["info", [...CARD, "info-ground"], "an info badge"],
  // Every highlighted block: syntax colours on the sunken ground of a code block (#204, #206).
  ...SYNTAX_KINDS.flatMap((kind): Pair[] => [
    [`syntax-${kind}`, PANEL, `a ${kind} in a JSON, AQL or JWT view`],
    [`syntax-${kind}`, [...CARD, "muted"], `a ${kind} in a code view on a card`],
    [`syntax-${kind}`, PAGE, `the JWT legend's ${kind} part name`],
    [`syntax-${kind}`, CARD, `the JWT legend's ${kind} part name on a card`],
  ]),
];

// SC 1.4.11: a control's edge and the focus indicator at 3:1.
const NON_TEXT: readonly Pair[] = [
  ["input", PAGE, "an input's edge"],
  ["input", CARD, "an input's edge on a card"],
  ["input", PANEL, "an input's edge in the launch bar"],
  ["ring", PAGE, "the focus ring"],
  ["ring", CARD, "the focus ring on a card"],
  ["ring", PANEL, "the focus ring in the launch bar"],
  ["primary", PAGE, "a switch that is on, a checked box"],
];

describe("the theme's colour pairs meet WCAG 2.2 AA", () => {
  for (const [mode, tokens] of [
    ["light", LIGHT],
    ["dark", DARK],
  ] as const) {
    it.each(TEXT)(`${mode}: %s on [%s] keeps 4.5:1 for text (SC 1.4.3), %s`, (fg, layers) => {
      const bg = ground(tokens, layers);
      expect(contrast(over(token(tokens, fg), bg), bg)).toBeGreaterThanOrEqual(4.5);
    });
    it.each(NON_TEXT)(`${mode}: %s on [%s] keeps 3:1 (SC 1.4.11), %s`, (fg, layers) => {
      const bg = ground(tokens, layers);
      expect(contrast(over(token(tokens, fg), bg), bg)).toBeGreaterThanOrEqual(3);
    });
  }

  it.each(SYNTAX_KINDS)("maps the %s syntax kind to a theme colour in both modes", (kind) => {
    expect(CSS).toContain(`--color-syntax-${kind}: var(--syntax-${kind});`);
    expect(LIGHT.has(`syntax-${kind}`)).toBe(true);
    expect(DARK.has(`syntax-${kind}`)).toBe(true);
  });

  it("reads both modes with the same tokens", () => {
    expect([...DARK.keys()].sort()).toEqual([...LIGHT.keys()].sort());
  });
});
