/**
 * IR-13 (Pass 1 design two, row 7): the formula under a row's English, built from the equations that the unit's answer
 * already carries. The rules that decide VALUES live in public/js/row-formulas.js (the unit-rows.js idiom), so they run
 * here without a DOM; xmldom stands in for the browser's own XML parser. What the browser draws (the formulas, the two
 * CSS rules, the box that scrolls and takes the focus) is server/e2e/row-formulas.spec.js.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const F = require('../public/js/row-formulas');
const { DOMParser } = require('@xmldom/xmldom');
const repoDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

/** xmldom as the parser: the root element, or null on any error. */
function parseXml(xml) {
  let bad = false;
  try {
    const doc = new DOMParser({ onError: () => (bad = true) }).parseFromString(
      xml,
      'application/xml'
    );
    return bad || !doc ? null : doc.documentElement;
  } catch {
    return null;
  }
}

/** The source formula as xmldom reads it, its prefix declared. */
function sourceRoot(mathml) {
  return parseXml(mathml.replace('<m:math', `<m:math xmlns:m="${MATHML_NS}"`));
}

/** Every element in document order, as [localName, sorted attributes, own text]. */
function walk(el, out = []) {
  const attrs = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
    attrs.push(`${a.name}=${a.value}`);
  }
  let text = '';
  for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) text += c.data;
  out.push([el.localName, attrs.sort().join(' '), text]);
  for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) walk(c, out);
  return out;
}

const BOOK = join(repoDir, 'books', 'efnafraedi-2e');
const corpus = [];
for (const dir of readdirSync(join(BOOK, '02-structure'))) {
  const d = join(BOOK, '02-structure', dir);
  if (!statSync(d).isDirectory()) continue;
  for (const f of readdirSync(d)) {
    if (!f.endsWith('-equations.json')) continue;
    const module = f.replace('-equations.json', '');
    const equations = JSON.parse(readFileSync(join(d, f), 'utf8'));
    for (const [key, eq] of Object.entries(equations))
      corpus.push({ dir, module, key, mathml: eq.mathml, equations });
  }
}

describe('IR-13: the formulas of the book', () => {
  it('reaches the whole corpus, appendices included', () => {
    expect(corpus.length).toBeGreaterThanOrEqual(5644);
    expect(corpus.filter((e) => e.dir === 'appendices').length).toBeGreaterThan(0);
  });

  it('shows every formula: none falls back to its code', () => {
    const refused = corpus
      .filter((e) => F.parse(e.mathml, parseXml) === null)
      .map((e) => `${e.module}/${e.key}`);
    expect(refused).toEqual([]);
  });

  it('shows each formula as it is, by value: every element, attribute and text, in order', () => {
    const differ = [];
    for (const e of corpus) {
      const shown = parseXml(
        F.toHtml(F.parse(e.mathml, parseXml)).replace('<math', `<math xmlns="${MATHML_NS}"`)
      );
      const a = JSON.stringify(walk(sourceRoot(e.mathml)));
      const b = shown ? JSON.stringify(walk(shown)) : null;
      if (a !== b) differ.push(`${e.module}/${e.key}`);
    }
    expect(differ).toEqual([]);
  });

  it('allows exactly the element types and attributes that the book uses', () => {
    const used = {};
    for (const e of corpus) {
      for (const [tag, attrs] of walk(sourceRoot(e.mathml))) {
        used[tag] = used[tag] || new Set();
        for (const a of attrs ? attrs.split(' ') : []) used[tag].add(a.split('=')[0]);
      }
    }
    const asLists = (o) =>
      Object.fromEntries(
        Object.keys(o)
          .sort()
          .map((t) => [t, [...o[t]].sort()])
      );
    const allowed = Object.fromEntries(
      Object.entries(F.ELEMENTS).map(([t, a]) => [t, Object.keys(a)])
    );
    expect(asLists(allowed)).toEqual(asLists(used));
    expect(Object.keys(F.ELEMENTS)).toHaveLength(22);
  });

  it('shows the formula of every code in the rows, each beside its own number', () => {
    let codes = 0;
    const lost = [];
    const SEG = /<!--\s*SEG:([^\s]+?)\s*-->/g;
    const byModule = new Map(corpus.map((e) => [e.module, e]));
    for (const { dir, module, equations } of byModule.values()) {
      const en = join(BOOK, '02-for-mt', dir, `${module}-segments.en.md`);
      if (!existsSync(en)) continue;
      const parts = readFileSync(en, 'utf8').split(SEG);
      for (let i = 2; i < parts.length; i += 2) {
        const wanted = F.codesIn(parts[i]);
        codes += wanted.length;
        const shown = F.lineFor(parts[i], equations, parseXml).flatMap((item) => item.codes);
        for (const n of new Set(wanted))
          if (!shown.includes(n)) lost.push(`${module}:${parts[i - 1]}:${n}`);
      }
    }
    expect(codes).toBeGreaterThanOrEqual(3979);
    expect(lost).toEqual([]);
  });
});

describe('IR-13: what leaves the code in place', () => {
  const NOT = [
    [
      'an element type the book does not use',
      '<m:math><m:mmultiscripts><m:mi>x</m:mi></m:mmultiscripts></m:math>',
    ],
    [
      'an element in another namespace',
      '<m:math><h:b xmlns:h="http://www.w3.org/1999/xhtml">x</h:b></m:math>',
    ],
    ['an element in no namespace', '<m:math><script>alert(1)</script></m:math>'],
    // The same two with a name from the list: only the namespace refuses them.
    [
      'a listed name in another namespace',
      '<m:math><h:mi xmlns:h="http://www.w3.org/1999/xhtml">x</h:mi></m:math>',
    ],
    ['a listed name in no namespace', '<m:math><mi>x</mi></m:math>'],
    [
      'an attribute the element does not carry',
      '<m:math><m:mi onclick="alert(1)">x</m:mi></m:math>',
    ],
    [
      'a known attribute on another element',
      '<m:math><m:mi notation="horizontalstrike">x</m:mi></m:math>',
    ],
    [
      'a known attribute with a value outside its rule',
      '<m:math><m:mspace width="calc(100vw)"/></m:math>',
    ],
    ['a comment', '<m:math><m:mi>x</m:mi><!-- y --></m:math>'],
    ['a root that is not math', `<m:mrow xmlns:m="${MATHML_NS}"><m:mi>x</m:mi></m:mrow>`],
    ['text that is not XML', '<m:math><m:mi>x</m:math>'],
  ];
  for (const [what, mathml] of NOT) {
    it(`refuses ${what}`, () => {
      expect(F.parse('<m:math><m:mi>x</m:mi></m:math>', parseXml)).not.toBeNull();
      expect(F.parse(mathml, parseXml)).toBeNull();
    });
  }

  it('refuses a value that is not a string', () => {
    expect(F.parse(undefined, parseXml)).toBeNull();
    expect(F.parse({ mathml: '<m:math/>' }, parseXml)).toBeNull();
  });

  it('escapes the text and the attribute values it writes', () => {
    const html = F.toHtml(F.parse('<m:math><m:mtext>a&lt;b&amp;"c\'</m:mtext></m:math>', parseXml));
    expect(html).toBe('<math><mtext>a&lt;b&amp;&quot;c&#39;</mtext></math>');
  });
});

describe('IR-13: the line under a row', () => {
  const A = '<m:math><m:mrow><m:mi>a</m:mi></m:mrow></m:math>';
  const B = '<m:math><m:mrow><m:mi>b</m:mi></m:mrow></m:math>';
  const TIMES = '<m:math><m:mrow><m:mo>×</m:mo></m:mrow></m:math>';
  const html = (m) => F.toHtml(F.parse(m, parseXml));

  it('pairs each code with its own number, never its position', () => {
    const items = F.lineFor(
      'x [[MATH:5]] y [[MATH:2]]',
      { 'math-2': { mathml: A }, 'math-5': { mathml: B } },
      parseXml
    );
    expect(items).toEqual([
      { codes: [5], html: html(B) },
      { codes: [2], html: html(A) },
    ]);
  });

  it('writes equal formulas once, with all their codes', () => {
    const eq = {
      'math-1': { mathml: TIMES },
      'math-2': { mathml: A },
      'math-3': { mathml: TIMES },
    };
    expect(F.lineFor('[[MATH:1]] [[MATH:2]] [[MATH:3]] [[MATH:1]]', eq, parseXml)).toEqual([
      { codes: [1, 3], html: html(TIMES) },
      { codes: [2], html: html(A) },
    ]);
  });

  it('gives no formula for a code with no equation, or one that cannot be shown', () => {
    const eq = {
      'math-1': { mathml: A },
      'math-3': { mathml: '<m:math><m:mi onclick="x">y</m:mi></m:math>' },
    };
    expect(F.lineFor('[[MATH:1]] [[MATH:2]] [[MATH:3]]', eq, parseXml)).toEqual([
      { codes: [1], html: html(A) },
    ]);
    expect(F.lineFor('no codes', eq, parseXml)).toEqual([]);
    expect(F.lineFor('[[MATH:1]]', undefined, parseXml)).toEqual([]);
    expect(F.lineFor(undefined, eq, parseXml)).toEqual([]);
  });

  it('writes nothing for a row with no formula, and each code beside its formula otherwise', () => {
    expect(F.lineHtml([])).toBe('');
    const out = F.lineHtml([{ codes: [1, 3], html: html(TIMES) }]);
    expect(out).toContain('[[MATH:1]]');
    expect(out).toContain('[[MATH:3]]');
    expect(out).toContain(html(TIMES));
    expect(out.indexOf('[[MATH:3]]')).toBeLessThan(out.indexOf('<math>'));
    expect(out.startsWith('<div class="row-formulas">')).toBe(true);
  });
});
