/**
 * §C307 A3 (follow-up): a colour typed into the CSS must not copy a theme colour. A copy cannot follow the theme: before
 * this check, five focus rings, two term hovers, the feedback button's two shadows and a drop zone repeated the dark
 * theme's accent, warning and success values as literals, so the light theme drew rust rings on a blue page. Use the token (for a tint, color-mix over it) instead.
 *
 * What counts: every colour literal in a declaration in common.css and in the segment editor's own styles, outside the
 * custom properties themselves. A fallback inside var(--x, …) counts only when --x is declared nowhere, since only then
 * is it drawn. A theme colour is a custom property whose value is one colour with a hue (its channels differ by 24 or
 * more), so white, black and the greys are not theme colours here.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const commonCss = fs.readFileSync(path.join(here, '..', 'public', 'css', 'common.css'), 'utf8');
const editorHtml = fs.readFileSync(path.join(here, '..', 'views', 'segment-editor.html'), 'utf8');
const editorCss = [...editorHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
  .map((m) => m[1])
  .join('\n');

const COLOUR = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b|rgba?\([^)]*\)/gi;

/** [r, g, b] of a colour literal, or null when it is not one. */
function rgb(literal) {
  const h = /^#([0-9a-f]+)$/i.exec(literal);
  if (h) {
    let x = h[1];
    if (x.length === 3 || x.length === 4) x = [...x.slice(0, 3)].map((c) => c + c).join('');
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16));
  }
  const n = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(literal);
  return n ? [Number(n[1]), Number(n[2]), Number(n[3])] : null;
}

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every custom property declaration, in every theme block, as [name, value] pairs. */
function customProperties(css) {
  return [...strip(css).matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)].map((m) => [m[1], m[2].trim()]);
}

/** The theme colours: custom properties whose value is a single colour with a hue, keyed by r,g,b. */
function themeColours(props) {
  const out = new Map();
  for (const [name, value] of props) {
    const c = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(value) ? rgb(value) : null;
    if (!c || Math.max(...c) - Math.min(...c) < 24) continue;
    const key = c.join(',');
    out.set(key, [...(out.get(key) || []), name]);
  }
  return out;
}

/** A value with each var(--x, fallback) whose --x is declared replaced by var(--x): that fallback is never drawn. */
function dropInertFallbacks(value, declared) {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf('var(', i);
    if (at < 0) return out + value.slice(i);
    out += value.slice(i, at);
    let j = at + 4;
    let depth = 1;
    while (j < value.length && depth > 0) {
      if (value[j] === '(') depth++;
      else if (value[j] === ')') depth--;
      j++;
    }
    const inner = value.slice(at + 4, j - 1);
    const name = inner.split(',')[0].trim();
    out += declared.has(name) ? `var(${name})` : 'var(' + dropInertFallbacks(inner, declared) + ')';
    i = j;
  }
  return out;
}

/** Declarations (not custom properties) whose drawn colours copy a theme colour, as readable lines. */
export function copies(sources, declared, theme) {
  const out = [];
  let seen = 0;
  for (const [file, css] of sources) {
    for (const m of strip(css).matchAll(/(?<![\w-])([a-z][a-z-]*)\s*:\s*([^;{}]+);/gi)) {
      const value = dropInertFallbacks(m[2], declared);
      for (const lit of value.match(COLOUR) || []) {
        const c = rgb(lit);
        if (!c) continue;
        seen++;
        const names = theme.get(c.join(','));
        if (names) out.push(`${file}: ${m[1]}: ${m[2].trim()} copies ${names.join(' / ')}`);
      }
    }
  }
  return { out, seen };
}

const SOURCES = [
  ['common.css', commonCss],
  ['segment-editor.html', editorCss],
];
const declarations = [...customProperties(commonCss), ...customProperties(editorCss)];
const declared = new Set(declarations.map(([name]) => name));
const theme = themeColours(declarations);

describe('colours typed into the CSS do not copy a theme colour (§C307 A3)', () => {
  it('control: a planted copy of a theme colour is found', () => {
    const planted = [
      ['planted.css', '.x:focus { box-shadow: 0 0 0 3px rgba(200, 121, 65, 0.15); }'],
    ];
    const t = themeColours([['--accent', '#c87941']]);
    expect(copies(planted, new Set(['--accent']), t).out).toEqual([
      'planted.css: box-shadow: 0 0 0 3px rgba(200, 121, 65, 0.15) copies --accent',
    ]);
  });

  it('control: a fallback counts only when its name is declared nowhere', () => {
    const t = themeColours([['--accent', '#c87941']]);
    const css = [
      ['f.css', '.a { color: var(--accent, #c87941); } .b { color: var(--nowhere, #c87941); }'],
    ];
    expect(copies(css, new Set(['--accent']), t).out).toEqual([
      'f.css: color: var(--nowhere, #c87941) copies --accent',
    ]);
  });

  it('control: the scan reads the real files, and the theme has colours to compare with', () => {
    const { seen } = copies(SOURCES, declared, theme);
    expect(seen).toBeGreaterThan(20);
    expect(theme.size).toBeGreaterThan(10);
  });

  it('no declaration in common.css or the segment editor copies a theme colour', () => {
    expect(copies(SOURCES, declared, theme).out).toEqual([]);
  });
});
