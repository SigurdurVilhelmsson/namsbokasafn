/**
 * §C307 A3: the light theme's colours are legible. This pins a property, not hex values: each text colour and each
 * status colour reaches WCAG's 4.5:1 on every surface it is drawn on, so any colour can still be changed or reversed
 * later as long as it stays legible. The dark theme is left to Phase D and is not checked here.
 *
 * The light theme is declared twice in common.css, once for the theme button ([data-theme="light"]) and once for the
 * system setting (prefers-color-scheme: light). An editor gets one or the other, so the two must not drift apart.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, '..', 'public', 'css', 'common.css'), 'utf8');

/** The body of the first rule block that starts at `opener`, braces balanced. */
function blockAfter(source, opener) {
  const at = source.indexOf(opener);
  if (at < 0) throw new Error('not found: ' + opener);
  let i = source.indexOf('{', at + opener.length - 1);
  const start = i + 1;
  let depth = 1;
  while (depth > 0) {
    i++;
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
  }
  return source.slice(start, i);
}

/** Custom properties declared in a block, as a name → value map (comments dropped). */
function tokens(block) {
  const out = {};
  const clean = block.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of clean.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const viaButton = tokens(blockAfter(css, '[data-theme="light"] {'));
const viaSystem = tokens(
  blockAfter(
    blockAfter(css, '@media (prefers-color-scheme: light) {'),
    ':root:not([data-theme="dark"]) {'
  )
);

/** A colour as [r, g, b, a]: #rrggbb, or rgba(r, g, b, a). */
function parse(value) {
  const h = /^#([0-9a-f]{6})$/i.exec(value);
  if (h) return [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16)).concat(1);
  const r = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i.exec(value);
  if (r) return [Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4])];
  throw new Error('not a colour: ' + value);
}

/** `top` laid over the opaque `under`, rounded to 8 bits as a browser draws it. */
function over(top, under) {
  const a = top[3];
  return [0, 1, 2].map((i) => Math.round(a * top[i] + (1 - a) * under[i])).concat(1);
}

function luminance(rgb) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const SURFACES = ['bg-base', 'bg-surface', 'bg-elevated', 'bg-hover'];
const STATUS = ['accent', 'success', 'warning', 'error', 'info'];
const TEXT = ['text-primary', 'text-secondary', 'text-muted'];
const WHITE = [255, 255, 255, 1];

/** Every background a colour can meet: the four surfaces, and each status tint over each surface. */
function backgrounds(t) {
  const surfaces = SURFACES.map((s) => ({ name: s, rgb: parse(t[s]) }));
  const tints = STATUS.flatMap((k) =>
    surfaces.map((s) => ({
      name: k + '-subtle over ' + s.name,
      rgb: over(parse(t[k + '-subtle']), s.rgb),
    }))
  );
  return { surfaces, tints };
}

/** The pairs below 4.5:1, as readable lines; empty when every pair passes. */
function failures(t) {
  const { surfaces, tints } = backgrounds(t);
  const out = [];
  const check = (fgName, fg, bg) => {
    const c = contrast(fg, bg.rgb);
    if (c < 4.5) out.push(`${fgName} on ${bg.name}: ${c.toFixed(2)}`);
  };
  for (const name of TEXT)
    for (const bg of [...surfaces, ...tints]) check(name, parse(t[name]), bg);
  for (const k of STATUS) {
    for (const bg of surfaces) check(k, parse(t[k]), bg);
    for (const bg of tints.filter((b) => b.name.startsWith(k + '-subtle ')))
      check(k, parse(t[k]), bg);
  }
  for (const k of ['accent', 'accent-hover', 'error', 'success'])
    check('white', WHITE, { name: k, rgb: parse(t[k]) });
  return out;
}

describe('light theme contrast (§C307 A3)', () => {
  it('control: the measure gives the known ratios', () => {
    expect(contrast([0, 0, 0], [255, 255, 255]).toFixed(2)).toBe('21.00');
    expect(contrast([0x76, 0x76, 0x76], [255, 255, 255]).toFixed(2)).toBe('4.54');
  });

  it('control: the check finds a faint grey', () => {
    expect(failures({ ...viaButton, 'text-muted': '#bbbbbb' })).toContain(
      'text-muted on bg-elevated: 1.92'
    );
  });

  it('the two light blocks declare the same colours', () => {
    expect(viaSystem).toEqual(viaButton);
  });

  it('every text colour reaches 4.5:1 on every surface and status tint', () => {
    expect(failures(viaButton).filter((f) => /^text-/.test(f))).toEqual([]);
  });

  it('every status colour reaches 4.5:1 on every surface and on its own tint', () => {
    expect(failures(viaButton).filter((f) => !/^text-|^white/.test(f))).toEqual([]);
  });

  it('white text reaches 4.5:1 on the primary, danger and apply buttons', () => {
    expect(failures(viaButton).filter((f) => /^white/.test(f))).toEqual([]);
  });

  it("the primary button's own text colour reaches 4.5:1 on its background and its hover", () => {
    // Read from the rule itself: the button is not drawn in white, so "white on accent" alone would test a colour the
    // page never uses.
    const own = /\.btn-primary\s*\{[^}]*?[^-]color:\s*(#[0-9a-f]{6})/i.exec(css);
    expect(own).not.toBeNull();
    const fg = parse(own[1]);
    const low = ['accent', 'accent-hover']
      .map((k) => [k, contrast(fg, parse(viaButton[k]))])
      .filter(([, c]) => c < 4.5)
      .map(([k, c]) => `${own[1]} on ${k}: ${c.toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it('the proposed words in a returned row reach 4.5:1 on the stack of tints under them', () => {
    // A returned row is tinted (error when returned, warning in discussion), its block adds its own tint, and a marked
    // word adds a third. Read from the rules themselves, so a change to any layer or to the words' colour is measured.
    const html = fs.readFileSync(path.join(here, '..', 'views', 'segment-editor.html'), 'utf8');
    const rule = (selector, prop) => {
      const at = html.indexOf(selector + ' {');
      expect(at, selector).toBeGreaterThan(-1);
      const body = html.slice(at, html.indexOf('}', at));
      const m = new RegExp('[^-]' + prop + ':\\s*([^;]+);').exec(body);
      expect(m, selector + ' ' + prop).not.toBeNull();
      return m[1].trim();
    };
    /** A var(--x, fallback) as its colour in this theme: the token when declared, else the fallback. */
    const resolve = (value) => {
      const v = /^var\(--([\w-]+)(?:\s*,\s*(.+))?\)$/.exec(value);
      if (!v) return value;
      return viaButton[v[1]] !== undefined ? viaButton[v[1]] : v[2].trim();
    };
    const six = (c) =>
      /^#[0-9a-f]{3}$/i.test(c) ? '#' + [...c.slice(1)].map((x) => x + x).join('') : c;
    const words = parse(six(resolve(rule('.returned-words', 'color'))));
    const block = parse(six(resolve(rule('.returned-block', 'background'))));
    const marks = {
      none: null,
      ins: parse(six(resolve(rule('.returned-block ins', 'background')))),
      del: parse(six(resolve(rule('.returned-block del', 'background')))),
    };
    const rows = {
      'no tint': null,
      rejected: parse(viaButton['error-subtle']),
      discuss: parse(viaButton['warning-subtle']),
    };
    const low = [];
    for (const surface of ['bg-surface', 'bg-base'])
      for (const [rowName, row] of Object.entries(rows))
        for (const [markName, mark] of Object.entries(marks)) {
          let bg = parse(viaButton[surface]);
          if (row) bg = over(row, bg);
          bg = over(block, bg);
          if (mark) bg = mark[3] < 1 ? over(mark, bg) : mark;
          const c = contrast(words, bg);
          if (c < 4.5) low.push(`${surface} / ${rowName} / ${markName}: ${c.toFixed(2)}`);
        }
    expect(low).toEqual([]);
  });
});
