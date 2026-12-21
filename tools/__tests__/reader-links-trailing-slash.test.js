/**
 * §C308 — every link efni's renderer writes to a reader page ends in a slash.
 *
 * vefur serves each page at its slashed address (trailingSlash 'always'), and nginx answers
 * the form without the slash with a 301, so every unslashed link cost a reader a redirect on
 * a hard load. Measured 2026-12-21 on chemistry's committed pages: 280 links to
 * /efnafraedi-2e/…, none slashed (209 to /kafli/, 69 to /vidauki/, 2 to /lotukerfi).
 *
 * The rule is vefur's own link check (its scripts/lib/internal-links.js): a root-relative
 * link whose last path segment holds no dot is a page, and its path ends in a slash, before
 * any query or fragment. A link to a file (a dot in the last segment) and a relative link
 * are not pages and keep their form.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendixLandingHref,
  buildCrossModuleHref,
  resolveCrossModuleHref,
} from '../lib/cnxml-elements.js';
import { renderCnxmlToHtml, buildPeriodicTableMain } from '../cnxml-render.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

const pathOf = (href) => href.split(/[?#]/, 1)[0];

/** A link to a reader page, by vefur's rule: root-relative, and no dot in the last segment */
const isPage = (href) =>
  href.startsWith('/') &&
  !href.startsWith('//') &&
  !pathOf(href)
    .slice(pathOf(href).lastIndexOf('/') + 1)
    .includes('.');

/** The page links among `hrefs` whose path does not end in a slash */
const unslashed = (hrefs) => hrefs.filter((h) => isPage(h) && !pathOf(h).endsWith('/'));

/** Every <a> start tag's href; a quoted attribute value may hold a '>' (CLAUDE.md) */
const hrefsIn = (html) =>
  [...html.matchAll(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .map((m) => m[0].match(/\shref="([^"]*)"/))
    .filter(Boolean)
    .map((m) => m[1]);

describe('§C308 — the link builders end a reader page link in a slash', () => {
  const book = { bookSlug: 'efnafraedi-2e' };

  it('a section', () => {
    expect(buildCrossModuleHref('5-2-varmamaelingar.html', null, book)).toBe(
      '/efnafraedi-2e/kafli/05/5-2-varmamaelingar/'
    );
  });

  it('a section, with the slash before the fragment', () => {
    expect(buildCrossModuleHref('5-2-varmamaelingar.html', 'fs-id1', book)).toBe(
      '/efnafraedi-2e/kafli/05/5-2-varmamaelingar/#fs-id1'
    );
  });

  it('an end-of-chapter page', () => {
    expect(buildCrossModuleHref('5-summary.html', null, book)).toBe(
      '/efnafraedi-2e/kafli/05/5-summary/'
    );
  });

  it('an appendix', () => {
    expect(appendixLandingHref('efnafraedi-2e', 'G')).toBe('/efnafraedi-2e/vidauki/G/');
  });

  it('an appendix named by document=, with the slash before the fragment', () => {
    const ctx = {
      moduleId: 'm1',
      bookSlug: 'liffraedi-2e',
      appendixModuleLetters: new Map([['m9001', 'B']]),
    };
    expect(resolveCrossModuleHref('m9001', 'tbl-5', ctx).href).toBe(
      '/liffraedi-2e/vidauki/B/#tbl-5'
    );
  });

  it('control: a link that is not to a reader page keeps its form', () => {
    expect({
      noBook: buildCrossModuleHref('1-1-foo.html', 'x', {}),
      appendixFile: buildCrossModuleHref('appendices-1-foo.html', null, book),
      noChapter: buildCrossModuleHref('preface.html', null, book),
    }).toEqual({
      noBook: '1-1-foo.html#x',
      appendixFile: 'appendices-1-foo.html',
      noChapter: 'preface.html',
    });
  });
});

describe('§C308 — what the renderer writes', () => {
  it("an introduction's outline, in its page and in its page data", () => {
    const cnxml = readFileSync(join(FIXTURES, 'minimal-translated.cnxml'), 'utf8');
    const moduleSections = {
      m00001: { section: '0', titleEn: 'Introduction', titleIs: 'Inngangur', slug: 'introduction' },
      m00002: { section: '1', titleEn: 'First', titleIs: 'Fyrsti hluti', slug: 'fyrsti-hluti' },
    };
    const { html, pageData } = renderCnxmlToHtml(cnxml, {
      moduleId: 'm00001',
      chapter: 1,
      moduleSections,
    });
    const outline = (pageData.chapterOutline ?? []).map((e) => e.href);
    const inPage = hrefsIn(html).filter(isPage);
    expect({
      outline: outline.length,
      inPage: inPage.length > 0,
      unslashed: unslashed([...outline, ...inPage]),
    }).toEqual({
      outline: 1,
      inPage: true,
      unslashed: [],
    });
  });

  it("the periodic-table page's two links", () => {
    const hrefs = hrefsIn(buildPeriodicTableMain('efnafraedi-2e', []));
    expect({
      lotukerfi: hrefs.filter((h) => h.includes('/lotukerfi')).length,
      unslashed: unslashed(hrefs),
    }).toEqual({
      lotukerfi: 2,
      unslashed: [],
    });
  });
});
