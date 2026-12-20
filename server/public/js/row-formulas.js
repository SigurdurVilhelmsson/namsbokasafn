/**
 * row-formulas.js — IR-13 (Pass 1 design two, row 7): the formula under a row's English, beside its code.
 *
 * 🔴 WHY A SEPARATE FILE. segment-editor.js touches the DOM at load and cannot be required, so the rules that decide
 * VALUES live here, where `npm test` runs them over every formula of the book (the unit-rows.js idiom). Dual-loadable:
 * browser global `rowFormulas` plus CommonJS.
 *
 * The formulas are the equations that the unit's answer already carries (`moduleData.equations`, keyed `math-N`), drawn
 * by the browser's own MathML. A code is paired with its formula by its NUMBER, never by its position in the row.
 *
 * 🔴 ONLY WHAT THE BOOK USES IS SHOWN. ELEMENTS lists the 22 element types chemistry's formulas use, each with the
 * attributes it carries there and a rule for their values. A formula holding anything else (another element, another
 * namespace, another attribute or value, a comment, text that is not XML) is not shown: its code alone stays in the row,
 * as before. The list is checked against the book in both directions (server/__tests__/rowFormulas.test.js), so a
 * source refresh that brings a new construct fails there instead of silently hiding a formula.
 *
 * 🔴 THE OUTPUT IS WRITTEN, NEVER COPIED. toHtml writes tag and attribute names from ELEMENTS only and escapes every
 * text and value, so the HTML it returns holds nothing the source could have smuggled in.
 */
(function (root) {
  'use strict';

  const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
  const BOOL = /^(true|false)$/;
  const EM = /^\d+(\.\d+)?em$/;
  const ALIGN = /^(left|right|center)$/;
  const VARIANT = /^(normal|bold|italic|bold-italic|script)$/;
  const FONTSTYLE = /^(normal|italic)$/;

  /** The 22 element types of chemistry's formulas, each with its attributes and their value rules. */
  const ELEMENTS = Object.freeze({
    math: { display: /^(block|inline)$/ },
    mrow: {},
    mi: { mathvariant: VARIANT, fontstyle: FONTSTYLE },
    mn: { mathvariant: VARIANT },
    mo: { stretchy: BOOL, mathvariant: VARIANT },
    mtext: { mathvariant: VARIANT, fontstyle: FONTSTYLE },
    mspace: { width: EM },
    mfrac: {},
    msqrt: {},
    mroot: {},
    msub: {},
    msup: {},
    msubsup: {},
    munder: { accentunder: BOOL },
    mover: { accent: BOOL },
    munderover: {},
    mtable: { columnalign: ALIGN, equalrows: BOOL },
    mtr: { columnalign: ALIGN },
    mtd: { columnalign: ALIGN },
    mstyle: { displaystyle: BOOL, mathvariant: VARIANT },
    menclose: { notation: /^horizontalstrike$/ },
    mphantom: {},
  });

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  /**
   * One element as a plain tree { tag, attrs: [[name, value]], children: [tree | string] }, or null when anything in it
   * is outside ELEMENTS.
   */
  function fromElement(el) {
    if (!el || el.nodeType !== 1 || el.namespaceURI !== MATHML_NS) return null;
    const tag = el.localName;
    if (!has(ELEMENTS, tag)) return null;
    const rules = ELEMENTS[tag];
    const attrs = [];
    for (let i = 0; i < el.attributes.length; i++) {
      const a = el.attributes[i];
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
      if (a.namespaceURI || !has(rules, a.name) || !rules[a.name].test(a.value)) return null;
      attrs.push([a.name, a.value]);
    }
    const children = [];
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) children.push(c.data);
      else if (c.nodeType === 1) {
        const child = fromElement(c);
        if (!child) return null;
        children.push(child);
      } else return null;
    }
    return { tag, attrs, children };
  }

  /** The browser's own XML parser: the root element, or null when the text is not well-formed. */
  function browserParseXml(xml) {
    const doc = new root.DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagNameNS('*', 'parsererror').length) return null;
    return doc.documentElement;
  }

  /**
   * A formula's MathML (the book writes it with an undeclared `m:` prefix) as a tree, or null when it cannot be shown.
   * @param {string} mathml
   * @param {(xml: string) => (Element|null)} [parseXml] the XML parser; the browser's own when absent
   */
  function parse(mathml, parseXml) {
    if (typeof mathml !== 'string') return null;
    let xml = mathml;
    // Declare the book's undeclared prefix. Not by finding the end of the open tag (a raw '>' is legal in a value):
    // a formula that already declares it anywhere is left alone, and one that declares it only below the root then
    // fails to parse, so it is not shown.
    if (xml.startsWith('<m:math') && !xml.includes('xmlns:m=')) {
      xml = '<m:math xmlns:m="' + MATHML_NS + '"' + xml.slice('<m:math'.length);
    }
    let el = null;
    try {
      el = (parseXml || browserParseXml)(xml);
    } catch {
      return null;
    }
    const tree = fromElement(el);
    return tree && tree.tag === 'math' ? tree : null;
  }

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

  /** A tree as HTML: names from ELEMENTS only, every text and value escaped, no prefix. */
  function toHtml(node) {
    if (typeof node === 'string') return esc(node);
    const attrs = node.attrs.map(([name, value]) => ' ' + name + '="' + esc(value) + '"').join('');
    return (
      '<' + node.tag + attrs + '>' + node.children.map(toHtml).join('') + '</' + node.tag + '>'
    );
  }

  /** The numbers of a text's [[MATH:N]] codes, in order. */
  function codesIn(text) {
    if (typeof text !== 'string') return [];
    return [...text.matchAll(/\[\[MATH:(\d+)\]\]/g)].map((m) => Number(m[1]));
  }

  const shownCache = new Map(); // mathml -> html or null, for the browser's own parser only

  function shown(mathml, parseXml) {
    if (parseXml) {
      const tree = parse(mathml, parseXml);
      return tree ? toHtml(tree) : null;
    }
    if (!shownCache.has(mathml)) {
      const tree = parse(mathml);
      shownCache.set(mathml, tree ? toHtml(tree) : null);
    }
    return shownCache.get(mathml);
  }

  /**
   * The formulas under one row: [{ codes: [N...], html }], in the order of their first code. A code is paired with
   * `math-N` by its number; equal formulas are written once, with all their codes; a code with no equation, or one
   * that cannot be shown, has no item.
   * @param {string} en the row's English
   * @param {object} [equations] the unit's equations, keyed `math-N`
   * @param {(xml: string) => (Element|null)} [parseXml]
   */
  function lineFor(en, equations, parseXml) {
    const items = [];
    if (!equations || typeof equations !== 'object') return items;
    const byHtml = new Map();
    for (const n of codesIn(en)) {
      const key = 'math-' + n;
      const eq = has(equations, key) ? equations[key] : null;
      const html = eq ? shown(eq.mathml, parseXml) : null;
      if (!html) continue;
      const item = byHtml.get(html);
      if (item) {
        if (!item.codes.includes(n)) item.codes.push(n);
        continue;
      }
      const fresh = { codes: [n], html };
      byHtml.set(html, fresh);
      items.push(fresh);
    }
    return items;
  }

  /** The line's HTML: '' with no item; else each formula after its codes, in a box of its own. */
  function lineHtml(items) {
    if (!items || !items.length) return '';
    const item = (it) =>
      '<span class="row-formula">' +
      it.codes
        .map((n) => '<span class="math-placeholder row-formula-code">[[MATH:' + n + ']]</span>')
        .join(' ') +
      ' <span class="row-formula-box">' +
      it.html +
      '</span></span>';
    return '<div class="row-formulas">' + items.map(item).join('') + '</div>';
  }

  const api = { ELEMENTS, MATHML_NS, parse, toHtml, codesIn, lineFor, lineHtml };
  if (typeof root !== 'undefined') root.rowFormulas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
