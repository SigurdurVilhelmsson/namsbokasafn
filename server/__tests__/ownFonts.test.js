/**
 * §C304: Ritstjóri serves its webfonts and its icon itself, so opening a page asks no other site for anything and sends
 * no visitor's address to one. The browser's half is server/e2e/own-fonts.spec.js.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(path.join(server, ...p), 'utf-8');
const publicDir = path.join(server, 'public');
const views = readdirSync(path.join(server, 'views')).filter((f) => f.endsWith('.html'));
const css = existsSync(path.join(publicDir, 'css', 'fonts.css'))
  ? read('public', 'css', 'fonts.css')
  : '';

const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => {
  const get = (name) => new RegExp(`${name}:\\s*([^;]+);`).exec(body)?.[1].trim();
  return {
    family: get('font-family')?.replace(/['"]/g, ''),
    style: get('font-style'),
    weight: get('font-weight'),
    display: get('font-display'),
    range: get('unicode-range'),
    file: /url\(['"]?([^'")]+)/.exec(body)?.[1],
  };
});

/** What a page can load as it opens: a stylesheet, a script, an image, a frame, an import or a url(). */
const LOADS =
  /<(?:link|script|img|iframe|source)\b[^>]*?\b(?:href|src)\s*=\s*["']?(?:https?:)?\/\/|@import\s+(?:url\()?\s*["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i;

describe('no page loads anything from another site', () => {
  it('the pattern sees each form (control)', () => {
    for (const s of [
      '<link href="https://fonts.googleapis.com/css2?family=X" rel="stylesheet">',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
      "@import url('https://fonts.googleapis.com/css2');",
      'src: url(//cdn.example/x.woff2)',
      '<script src="https://cdn.example/x.js">',
    ]) {
      expect(LOADS.test(s), s).toBe(true);
    }
    expect(LOADS.test('<a href="https://namsbokasafn.is">')).toBe(false);
  });

  it.each(views)('%s', (view) => {
    expect(read('views', view)).not.toMatch(LOADS);
  });

  it.each(readdirSync(path.join(publicDir, 'css')))('%s', (file) => {
    expect(read('public', 'css', file)).not.toMatch(LOADS);
  });
});

describe('the fonts', () => {
  it('are the families, styles and weights the pages asked Google for', () => {
    const have = [...new Set(faces.map((f) => `${f.family} ${f.style} ${f.weight}`))].sort();
    expect(have).toEqual(
      [
        'JetBrains Mono normal 400',
        'JetBrains Mono normal 500',
        'Libre Baskerville italic 400',
        'Libre Baskerville normal 400',
        'Libre Baskerville normal 700',
        'Source Sans 3 italic 400',
        'Source Sans 3 normal 300',
        'Source Sans 3 normal 400',
        'Source Sans 3 normal 500',
        'Source Sans 3 normal 600',
        'Source Sans 3 normal 700',
      ].sort()
    );
  });

  it('show text at once in a system font while they load, each for its own characters', () => {
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) {
      expect(f.display).toBe('swap');
      expect(f.range).toMatch(/^U\+/);
    }
  });

  it('each face names a real woff2 file, and no file lies unused', () => {
    const named = [...new Set(faces.map((f) => f.file))].sort();
    expect(named.length).toBeGreaterThan(0);
    for (const file of named) {
      const bytes = readFileSync(path.join(publicDir, file));
      expect(bytes.subarray(0, 4).toString('latin1'), file).toBe('wOF2');
    }
    const onDisk = readdirSync(path.join(publicDir, 'fonts'))
      .filter((f) => f.endsWith('.woff2'))
      .map((f) => `/fonts/${f}`)
      .sort();
    expect(named).toEqual(onDisk);
  });

  it('are served with their licence, which names each family’s authors', () => {
    const ofl = read('public', 'fonts', 'OFL.txt');
    expect(ofl).toContain('SIL OPEN FONT LICENSE Version 1.1');
    for (const authors of [
      'The Libre Baskerville Project Authors',
      'Adobe (http://www.adobe.com/)',
      'The JetBrains Mono Project Authors',
    ]) {
      expect(ofl).toContain(authors);
    }
  });
});

describe('the icon', () => {
  it('is an SVG', () => {
    expect(read('public', 'favicon.svg')).toMatch(
      /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/
    );
  });

  it.each(views)('%s links it', (view) => {
    expect(read('views', view)).toMatch(
      /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"\s*\/?>/
    );
  });
});
