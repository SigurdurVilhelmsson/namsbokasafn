/**
 * renderService embed-mapping integration tests (D4 final-review fix)
 *
 * The server live-preview path (renderService.js) was failing with
 * "Unresolved embed" for any module containing a PhET/YouTube iframe,
 * because renderService never loaded the book's embed-mapping.json.
 *
 * Fix: renderService now calls loadEmbedMapping(book) and passes it as
 * options.embedMap to renderCnxmlToHtml, matching the bookConfig plumbing.
 *
 * These tests exercise the integration at the renderCnxmlToHtml +
 * loadEmbedMapping level (renderService itself reads real on-disk CNXML,
 * so direct invocation would require fixture files). The logic exercised
 * is identical to what renderService now provides.
 */

import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCnxmlToHtml } from '../../tools/cnxml-render.js';
import { loadEmbedMapping } from '../../tools/lib/embed-mapping.js';

const require = createRequire(import.meta.url);

// Minimal CNXML with a biology embed whose src is in liffraedi-2e/embed-mapping.json.
// This mirrors what cnxml-inject.js emits after D4 inject changes:
//   <media alt="T_brucei"><iframe width="660" height="371" src="<embedSrc>"/></media>
const BIOLOGY_EMBED_SRC = 'https://openstax.org/l/T_brucei';

function makeCnxmlWithEmbed(embedSrc) {
  return `<document xmlns="http://cnx.rice.edu/cnxml">
<title>Próf</title>
<content>
  <note id="n1" class="interactive">
    <para id="p1">Horfðu á myndbandið
      <media id="m1" alt="T_brucei"><iframe width="660" height="371" src="${embedSrc}"/></media>.
    </para>
  </note>
</content>
</document>`;
}

describe('renderService embed-mapping wiring (D4 final-review fix)', () => {
  // RED: without embedMap the renderer fail-louds on the unresolved /l/ src.
  // This proves the bug that existed before the fix: if renderService omits
  // embedMap (or passes {}), any embed module 500s in live preview.
  it('RED — renderCnxmlToHtml throws "Unresolved embed" when embedMap is absent (simulates broken server path)', () => {
    const cnxml = makeCnxmlWithEmbed(BIOLOGY_EMBED_SRC);
    // Pass no embedMap (what the server did before the fix).
    // The module global EMBED_MAP starts as {} for each fresh module load;
    // without options.embedMap the global stays empty → fail-loud throws.
    expect(() =>
      renderCnxmlToHtml(cnxml, {
        chapter: 1,
        moduleId: 'm00001',
        lang: 'is',
        embedMap: {},
      })
    ).toThrow(/Unresolved embed/);
  });

  // GREEN: with embedMap loaded via loadEmbedMapping('liffraedi-2e') the render
  // succeeds and emits a responsive iframe — this is exactly what renderService
  // now does after the fix (loadEmbedMapping(book) passed as options.embedMap).
  it('GREEN — renderCnxmlToHtml succeeds and emits embed-responsive iframe when embedMap is loaded from liffraedi-2e mapping', () => {
    const cnxml = makeCnxmlWithEmbed(BIOLOGY_EMBED_SRC);
    const embedMap = loadEmbedMapping('liffraedi-2e');

    // The mapping must exist and contain the entry we rely on.
    expect(Object.keys(embedMap).length).toBeGreaterThan(0);
    expect(embedMap[BIOLOGY_EMBED_SRC]).toBeDefined();
    expect(embedMap[BIOLOGY_EMBED_SRC].status).toBe('ok');

    const { html } = renderCnxmlToHtml(cnxml, {
      chapter: 1,
      moduleId: 'm00001',
      lang: 'is',
      embedMap,
    });

    // The resolved youtube.com/embed URL must appear in the output — never the /l/ redirector.
    expect(html).toContain('class="embed-responsive"');
    expect(html).toContain(embedMap[BIOLOGY_EMBED_SRC].resolved);
    expect(html).not.toContain('openstax.org/l/');
    // Fallback link is always present so the embed is accessible without JS/iframes.
    expect(html).toContain('class="embed-fallback"');
  });

  it('loadEmbedMapping returns {} for a book without a mapping file (books without embeds are unaffected)', () => {
    expect(loadEmbedMapping('__no_such_book__')).toEqual({});
  });
});

/**
 * renderModule track-forwarding regression (item9/D3 task-review finding 1b)
 *
 * renderModule(book, chapter, moduleId, track='faithful') already used
 * `track` to pick which CNXML file to read (the cnxmlPath below), but the
 * options object it built for renderCnxmlToHtml omitted `track` — so the
 * live-preview route never told the renderer which track was being
 * previewed, and resolveOsEmbed's RENDER_TRACK silently fell back to
 * whatever a *previous* in-process render's track was (or the module's
 * 'mt-preview' default on a cold renderer). Fix: pass `track` through in
 * the options object.
 *
 * Seam note: renderModule() reads real on-disk CNXML from a path it
 * computes itself (not overridable via a test hook), and lazily
 * `import()`s tools/cnxml-render.js by that same absolute, PROJECT_ROOT-
 * anchored path — a *different* module-cache entry than this test file's
 * own `import { renderCnxmlToHtml } from '../../tools/cnxml-render.js'`
 * above (confirmed empirically: renderService.js is loaded via
 * `createRequire()`, native Node CJS, so its internal `import()` goes
 * through Node's real ESM loader, not vitest's; a relative `import` in
 * this file goes through vitest's own module graph instead — two disjoint
 * caches, so neither vi.mock nor cnxml-render.js's own
 * `_setBooksDirForTest`/`_getOsEmbedStatsForTest` test seams reach the
 * instance renderModule() actually uses). `fs` IS a real, single,
 * process-wide Node core module, though — `vi.spyOn(fs, ...)` mutates the
 * one object every loader shares, so it transparently intercepts fs calls
 * made from natively-`require()`d code too. This test uses that as an
 * "options capture": it fakes only the one CNXML file renderModule() reads
 * (real book 'efnafraedi-2e', a throwaway moduleId — nothing is written to
 * disk), lets every other fs call (book-config.json, embed-mapping.json)
 * hit the real repo, and inspects which exercise-sidecar path
 * resolveOsEmbed's fs.existsSync probes. That path embeds the live
 * RENDER_TRACK value, which is exactly what options.track (or its
 * omission) controls — so "the requested track's directory was probed,
 * not the stale/default one" is a direct proof that `track` reached the
 * render options through renderModule().
 */
describe('renderModule track forwarding (D3 task-review finding 1b)', () => {
  it("forwards the requested track into the render options (resolveOsEmbed probes that track's exercise sidecar dir)", async () => {
    const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const book = 'efnafraedi-2e';
    const track = 'faithful'; // non-default — RENDER_TRACK's module-load default is 'mt-preview'
    const moduleId = '__d3-track-forward-probe__';
    const cnxmlPath = path.join(
      PROJECT_ROOT,
      'books',
      book,
      '03-translated',
      track,
      'ch01',
      `${moduleId}.cnxml`
    );

    // No 'section-exercises'/'exercises' class on the section — avoids
    // efnafraedi-2e's excludedSectionClasses substring-matching it away
    // (see cnxml-render-osembed-track.test.js's own comment on this trap).
    const FAKE_CNXML =
      '<document xmlns="http://cnx.rice.edu/cnxml"><title>T</title><content>' +
      '<section id="s1"><title>Æfingar</title>' +
      '<exercise id="e1"><problem id="p1"><para id="pp1">' +
      '<link class="os-embed" url="#exercise/probe-nick"/></para></problem></exercise>' +
      '</section></content></document>';

    const realExistsSync = fs.existsSync.bind(fs);
    const realReadFileSync = fs.readFileSync.bind(fs);
    const probedPaths = [];

    const existsSpy = vi.spyOn(fs, 'existsSync').mockImplementation((p) => {
      probedPaths.push(String(p));
      if (String(p) === cnxmlPath) return true;
      return realExistsSync(p);
    });
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
      if (String(p) === cnxmlPath) return FAKE_CNXML;
      return realReadFileSync(p, ...rest);
    });

    try {
      const renderService = require('../services/renderService.js');
      await renderService.renderModule(book, 1, moduleId, track);
    } finally {
      existsSpy.mockRestore();
      readSpy.mockRestore();
    }

    const expectedSidecarSuffix = path.join('03-translated', track, 'exercises', 'probe-nick.json');
    const staleDefaultSuffix = path.join(
      '03-translated',
      'mt-preview',
      'exercises',
      'probe-nick.json'
    );

    expect(probedPaths.some((p) => p.endsWith(expectedSidecarSuffix))).toBe(true);
    expect(probedPaths.some((p) => p.endsWith(staleDefaultSuffix))).toBe(false);
  });
});

/**
 * H3 item 1 (docs/decisions/2026-11-08-h3-four-form-rulings-chemistry.md):
 * "Vista + Birta" renders through renderModule(), so it must pass the module's
 * 01-source to the renderer as the CLI does, or a server-side publish would put
 * the MT's varied "Check Your Learning" headings back. Fakes the translated and
 * source files of a probe module; everything else hits the real repo.
 */
describe('renderModule source-keyed heading (H3 item 1)', () => {
  it('renders the worked-example "Check Your Learning" heading as the house value', async () => {
    const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const book = 'efnafraedi-2e';
    const moduleId = '__h3-cyl-probe__';
    const bookDir = path.join(PROJECT_ROOT, 'books', book);
    const translatedPath = path.join(
      bookDir,
      '03-translated',
      'mt-preview',
      'ch01',
      `${moduleId}.cnxml`
    );
    const sourcePath = path.join(bookDir, '01-source', 'ch01', `${moduleId}.cnxml`);
    const doc = (inner) =>
      `<document xmlns="http://cnx.rice.edu/cnxml"><title>T</title><content>${inner}</content></document>`;
    const files = {
      [translatedPath]: doc(
        '<example id="E"><para id="p1"><title>Dæmatitill</title>Texti.</para>' +
          '<para id="fs-cyl"><title>Kannaðu þekkingu þína</title>Spurning?</para></example>'
      ),
      [sourcePath]: doc(
        '<example id="E"><para id="p1"><title>An Example</title>Text.</para>' +
          '<para id="fs-cyl"><title>Check Your Learning</title>Question?</para></example>'
      ),
    };

    const realExistsSync = fs.existsSync.bind(fs);
    const realReadFileSync = fs.readFileSync.bind(fs);
    const existsSpy = vi
      .spyOn(fs, 'existsSync')
      .mockImplementation((p) => String(p) in files || realExistsSync(p));
    const readSpy = vi
      .spyOn(fs, 'readFileSync')
      .mockImplementation((p, ...rest) =>
        String(p) in files ? files[String(p)] : realReadFileSync(p, ...rest)
      );

    let html;
    try {
      const renderService = require('../services/renderService.js');
      ({ html } = await renderService.renderModule(book, 1, moduleId, 'mt-preview'));
    } finally {
      existsSpy.mockRestore();
      readSpy.mockRestore();
    }

    expect(html).toMatch(
      /<p class="para-title"><strong>Prófaðu þekkingu þína<\/strong><\/p>\s*<p id="fs-cyl"/
    );
  });
});

/**
 * §C300 F1 ([USER] 2026-12-25, W6): the editor's preview renders the words inside equations from the book's
 * glossary/equation-text.json, as the published page does. Without the dictionary they stayed English there, so an
 * editor could not see what readers get.
 *
 * The dictionary is a sentinel, whose words the committed one cannot hold, and it is served at the book's ABSOLUTE
 * path only. The server runs with cwd=server/, where a relative 'books/…' misses, and this suite runs from the repo
 * root, where it would hit: a relative read here gets the real file and fails.
 */
describe('renderModule equation text (§C300 F1)', () => {
  const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const book = 'efnafraedi-2e';
  const moduleId = '__c300-equation-probe__';
  const cnxmlPath = path.join(
    PROJECT_ROOT,
    'books',
    book,
    '03-translated',
    'mt-preview',
    'ch01',
    `${moduleId}.cnxml`
  );
  const dictionaryPath = path.join(PROJECT_ROOT, 'books', book, 'glossary', 'equation-text.json');
  const CNXML =
    '<document xmlns="http://cnx.rice.edu/cnxml" xmlns:m="http://www.w3.org/1998/Math/MathML">' +
    '<title>T</title><content><para id="p1">Texti.</para>' +
    '<equation id="eq-probe"><m:math><m:mtext>qzword</m:mtext></m:math></equation>' +
    '</content></document>';

  /** Render the probe, with `dictionary` as the file's text, or no file at all (null). */
  async function preview(dictionary) {
    const exists = fs.existsSync.bind(fs);
    const read = fs.readFileSync.bind(fs);
    const existsSpy = vi.spyOn(fs, 'existsSync').mockImplementation((p) => {
      if (String(p) === cnxmlPath) return true;
      if (String(p) === dictionaryPath) return dictionary !== null;
      return exists(p);
    });
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
      if (String(p) === cnxmlPath) return CNXML;
      if (String(p) === dictionaryPath) {
        if (dictionary === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return dictionary;
      }
      return read(p, ...rest);
    });
    try {
      const renderService = require('../services/renderService.js');
      return (await renderService.renderModule(book, 1, moduleId, 'mt-preview')).html;
    } finally {
      existsSpy.mockRestore();
      readSpy.mockRestore();
    }
  }
  /** The words the probe equation is drawn from: its MathML, which also makes the picture. */
  const wordsOf = (html) => {
    const start = html.indexOf('id="eq-probe"');
    expect(start).toBeGreaterThan(-1);
    return /<mtext[^>]*>([^<]*)<\/mtext>/.exec(html.slice(start))?.[1];
  };
  /** What the probe equation, found by its id, says to a reader's LaTeX copy button. */
  const latexOf = (html) => {
    const start = html.indexOf('id="eq-probe"');
    expect(start).toBeGreaterThan(-1);
    return /data-latex="([^"]*)"/.exec(html.slice(start))?.[1];
  };

  it('puts the book’s words into an equation', async () => {
    const html = await preview(JSON.stringify({ translations: { qzword: 'QZORÐ' } }));
    expect(wordsOf(html)).toBe('QZORÐ');
    expect(latexOf(html)).toContain('QZORÐ');
    expect(html).not.toContain('qzword');
  });

  it('leaves the English where the book has no such file', async () => {
    const html = await preview(null);
    expect(wordsOf(html)).toBe('qzword');
    expect(latexOf(html)).toContain('qzword');
  });

  it('still shows the preview when the file cannot be read', async () => {
    expect(latexOf(await preview('{ not json'))).toContain('qzword');
  });
});
