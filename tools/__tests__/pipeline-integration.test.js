import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync, execFileSync } from 'child_process';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
  cpSync,
  rmSync,
  mkdtempSync,
} from 'fs';
import { join, sep } from 'path';
import { tmpdir } from 'os';
import {
  restoreTermMarkers,
  restoreSupersubMarkers,
  restoreMediaMarkers,
  restoreMathMarkers,
  restoreNewlines,
  annotateInlineTerms,
  reverseInlineMarkup,
} from '../cnxml-inject.js';

const REAL_ROOT = join(import.meta.dirname, '..', '..');
// Tools always run from their real location (absolute path); only their cwd is
// redirected so the cwd-relative `books/<book>` literal resolves into the copy.
const TOOLS = join(REAL_ROOT, 'tools');

// These integration tests shell out to cnxml-inject/render/extract, which read
// and WRITE real book content (03-translated, 05-publication, 02-structure,
// translation-errors.json) — so a bare `npm test` used to leave the working tree
// dirty, and now also swaps figure images wherever image-mapping.json exists.
// Isolate by copying the whole book MINUS media/ into a throwaway temp root and
// running the tools with cwd there. Text-only (~tens of MB, ~1-2s): inputs and
// the pre-rendered ch03/ch05 output come along; excluding media/ also drops
// image-mapping.json, so inject performs no image swaps (tests behave exactly as
// they did pre-localization). The real book is never touched.
let ROOT; // temp cwd for the tools
let BOOKS; // temp book dir the tools read/write and assertions read

beforeAll(() => {
  ROOT = mkdtempSync(join(tmpdir(), 'efni-pipeline-'));
  BOOKS = join(ROOT, 'books', 'efnafraedi-2e');
  // Exclude media/ (heavy images + image-mapping.json → no swaps) and .backup
  // dirs/files (safeWrite artifacts, ~20k files) so the copy stays ~260MB / ~1s.
  cpSync(join(REAL_ROOT, 'books', 'efnafraedi-2e'), BOOKS, {
    recursive: true,
    filter: (src) => !src.includes(`${sep}media`) && !src.includes('.backup'),
  });
}, 60_000); // generous hook timeout: the cold-cache copy must never flake

afterAll(() => {
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
});

// §C291: an explicit --source-dir that is not the book's served layer is refused for the
// mt-preview track unless --allow-unserved-source is given. These tests read pure MT on purpose:
// 02-mt-output is frozen (never edited, never re-bought by hand), so the strings and counts
// pinned below cannot move when the Fable layer is re-requested. The served-layer default is
// covered by cnxml-inject-served-source.test.js and cnxml-inject-faithful-track-guard.test.js.
const PURE_MT = '--source-dir 02-mt-output --allow-unserved-source';

function run(cmd) {
  return execSync(cmd, { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
}

// =====================================================================
// cnxml-inject integration tests
// =====================================================================

describe('cnxml-inject', () => {
  it('should inject a single module (m68663, ch01 introduction)', () => {
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68663 ${PURE_MT}`
    );

    // The tool writes to 03-translated/{track}/ — check the standard location
    const standardOutput = join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68663.cnxml');
    expect(existsSync(standardOutput)).toBe(true);

    const cnxml = readFileSync(standardOutput, 'utf8');

    // Basic structure checks
    expect(cnxml).toContain('<document');
    expect(cnxml).toContain('xmlns="http://cnx.rice.edu/cnxml"');
    expect(cnxml).toContain('m68663');
  });

  it('should produce valid CNXML with translated content', () => {
    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68663.cnxml'),
      'utf8'
    );

    // Should contain Icelandic translated text (not English)
    expect(cnxml).toContain('Inngangur'); // Translated title
    expect(cnxml).toContain('Efnafræði í samhengi'); // Abstract item

    // Should NOT contain only English
    expect(cnxml).not.toMatch(/<title>Introduction<\/title>/);
  });

  it('should preserve CNXML element IDs', () => {
    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68663.cnxml'),
      'utf8'
    );

    // IDs from original CNXML must be preserved
    expect(cnxml).toContain('id="CNX_Chem_01_00_DailyChem"'); // figure ID
    expect(cnxml).toContain('id="fs-idp32962032"'); // paragraph ID
    expect(cnxml).toContain('id="fs-idp22452080"'); // paragraph ID
  });

  it('should inject a full chapter', () => {
    run(`node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 ${PURE_MT}`);

    const outputPath = join(BOOKS, '03-translated', 'mt-preview', 'ch01');
    const modules = ['m68663', 'm68664', 'm68667', 'm68670', 'm68674', 'm68683', 'm68690'];

    for (const mod of modules) {
      const file = join(outputPath, `${mod}.cnxml`);
      expect(existsSync(file), `Missing: ${mod}.cnxml`).toBe(true);
    }
  });

  it('should translate md:title in metadata', () => {
    // m68664 has md:title "Chemistry in Context" in original
    const translatedCnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68664.cnxml'),
      'utf8'
    );
    const documentTitleMatch = translatedCnxml.match(/<title>([^<]+)<\/title>/);
    const mdTitleMatch = translatedCnxml.match(/<md:title>([^<]+)<\/md:title>/);

    expect(documentTitleMatch).toBeTruthy();
    expect(mdTitleMatch).toBeTruthy();
    // md:title should NOT be the English original
    expect(mdTitleMatch[1]).not.toBe('Chemistry in Context');
    // md:title should match the document title
    expect(mdTitleMatch[1]).toBe(documentTitleMatch[1]);
  });

  it('should not produce more terms than the source has', () => {
    // m68664 had +56 term overproduction before fix
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68664 ${PURE_MT}`
    );

    const sourceCnxml = readFileSync(join(BOOKS, '01-source', 'ch01', 'm68664.cnxml'), 'utf8');
    const translatedCnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68664.cnxml'),
      'utf8'
    );

    const sourceTermCount = (sourceCnxml.match(/<term[\s>]/g) || []).length;
    const translatedTermCount = (translatedCnxml.match(/<term[\s>]/g) || []).length;

    // Translated should have approximately same term count as source
    expect(translatedTermCount).toBeLessThanOrEqual(sourceTermCount + 1);
    expect(translatedTermCount).toBeGreaterThanOrEqual(sourceTermCount - 1);
  });
});

// =====================================================================
// cnxml-render integration tests
// =====================================================================

describe('cnxml-render', () => {
  it('should render a chapter to HTML', () => {
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter 1 --track mt-preview`
    );

    const outputPath = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '01');
    expect(existsSync(outputPath)).toBe(true);

    // Check key output files exist
    const expectedFiles = [
      '1-0-introduction.html',
      '1-1-efnafraedi-i-samhengi.html',
      '1-exercises.html',
      '1-key-terms.html',
      '1-summary.html',
    ];
    for (const file of expectedFiles) {
      expect(existsSync(join(outputPath, file)), `Missing: ${file}`).toBe(true);
    }
  });

  it('should produce valid HTML documents', () => {
    const html = readFileSync(
      join(
        BOOKS,
        '05-publication',
        'mt-preview',
        'chapters',
        '01',
        '1-1-efnafraedi-i-samhengi.html'
      ),
      'utf8'
    );

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<html lang="is">');
    expect(html).toContain('<meta charset="UTF-8">');
    expect(html).toContain('</html>');
  });

  // H3 item 1 (docs/decisions/2026-11-08-h3-four-form-rulings-chemistry.md): the
  // CLI passes each module's 01-source to the renderer, so every worked-example
  // "Check Your Learning" heading renders as the house value. Reads the chapter 1
  // render from the first test above; keyed on para id, from a census of the source.
  it('renders every worked-example Check Your Learning heading in chapter 1 as the house value', () => {
    const srcDir = join(BOOKS, '01-source', 'ch01');
    const ids = readdirSync(srcDir)
      .filter((f) => f.endsWith('.cnxml'))
      .flatMap((f) =>
        [
          ...readFileSync(join(srcDir, f), 'utf8').matchAll(
            /<para\b((?:"[^"]*"|'[^']*'|[^>'"])*)>\s*<title>\s*check your learning\.?\s*<\/title>/gi
          ),
        ].map((m) => m[1].match(/\bid="([^"]+)"/)[1])
      );
    const outDir = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '01');
    const html = readdirSync(outDir)
      .filter((f) => f.endsWith('.html'))
      .map((f) => readFileSync(join(outDir, f), 'utf8'))
      .join('\n');
    const headingFor = (id) =>
      (html.match(
        new RegExp(`<p class="para-title"><strong>([^<]*)</strong></p>\\s*<p id="${id}"`)
      ) || [])[1];

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => headingFor(id) !== 'Prófaðu þekkingu þína')).toEqual([]);
  });

  it('should include translated content', () => {
    const html = readFileSync(
      join(
        BOOKS,
        '05-publication',
        'mt-preview',
        'chapters',
        '01',
        '1-1-efnafraedi-i-samhengi.html'
      ),
      'utf8'
    );

    // Icelandic content present
    expect(html).toContain('Efnafræði í samhengi');
    expect(html).toContain('Námsmarkmið'); // Learning objectives header
  });

  it('should preserve element IDs in HTML', () => {
    const html = readFileSync(
      join(
        BOOKS,
        '05-publication',
        'mt-preview',
        'chapters',
        '01',
        '1-1-efnafraedi-i-samhengi.html'
      ),
      'utf8'
    );

    expect(html).toContain('id="fs-idp77567568"'); // paragraph ID
    expect(html).toContain('id="CNX_Chem_01_01_Alchemist"'); // figure ID
  });

  it('should produce end-of-chapter pages', () => {
    const outputPath = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '01');

    // Exercises
    const exercises = readFileSync(join(outputPath, '1-exercises.html'), 'utf8');
    expect(exercises).toContain('<!DOCTYPE html>');
    expect(exercises).toContain('eoc-exercise');

    // Key terms
    const keyTerms = readFileSync(join(outputPath, '1-key-terms.html'), 'utf8');
    expect(keyTerms).toContain('<!DOCTYPE html>');

    // Summary
    const summary = readFileSync(join(outputPath, '1-summary.html'), 'utf8');
    expect(summary).toContain('<!DOCTYPE html>');
  });

  it('renders the rest of a chapter and exits 1 when one module is malformed', () => {
    // Corrupt one ch01 module in the TEMP copy (never the real book). m68670 is
    // neither the first nor the last of ch01's 7 modules (m68663, m68664, m68667,
    // m68670, m68674, m68683, m68690) — the last module is separately re-read by
    // main() to extract end-of-chapter sections, which is out of scope here.
    const badModule = join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68670.cnxml');
    const original = readFileSync(badModule, 'utf8');
    // Mismatched inline tag INSIDE content — </content> must stay intact so the
    // content-extraction regex still finds the body and the DOM parse is what trips.
    writeFileSync(
      badModule,
      original.replace('</content>', '<para id="broken"><emphasis>brotið</para></content>')
    );

    let exitCode = 0;
    let stderr = '';
    try {
      execFileSync(
        'node',
        [
          join(TOOLS, 'cnxml-render.js'),
          '--book',
          'efnafraedi-2e',
          '--chapter',
          '1',
          '--track',
          'mt-preview',
        ],
        { cwd: ROOT, encoding: 'utf-8' }
      );
    } catch (err) {
      exitCode = err.status;
      stderr = String(err.stderr || '');
    } finally {
      writeFileSync(badModule, original); // restore for any later tests in this file
    }

    expect(exitCode).toBe(1);
    expect(stderr).toContain('m68670');
    // The other ch01 modules still rendered (batch not aborted):
    const publishedDir = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '01');
    const pages = readdirSync(publishedDir).filter((f) => f.endsWith('.html'));
    expect(pages.length).toBeGreaterThan(1);
  });

  it('compiled exercises page resolves document= appendix links to /vidauki/ (wiring gate for appendixModuleLetters)', () => {
    // Chapter 5 exercises contain <link document="<appendix module>">text</link>
    // refs. main() must thread appendixModuleLetters into every compiled-page
    // render context (unit tests only pin the resolver contract, not main()'s
    // literal wiring — this guards the CLI plumbing itself).
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter 5 --track mt-preview`
    );

    const outputPath = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '05');
    const exercises = readFileSync(join(outputPath, '5-exercises.html'), 'utf8');

    // Resolved appendix anchor present on the compiled page
    expect(exercises).toContain('href="/efnafraedi-2e/vidauki/');
    // No raw CNXML leaked in as inert text
    expect(exercises).not.toContain('<link document');
  });

  it('appendix render labels tables per-letter with per-module reset (R4-3)', () => {
    // R4-3: appendix table captions must read "Tafla B1", not "Tafla appendices.N".
    // The letters map is consumed inside main()'s appendices pass, so only a real
    // CLI render of --chapter appendices exercises that wiring (the unit tests
    // pin formatElementNumber alone and stayed green while the page was wrong).
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter appendices --track mt-preview`
    );

    const outputPath = join(BOOKS, '05-publication', 'mt-preview', 'chapters', 'appendices');
    const b = readFileSync(
      join(outputPath, 'appendices-2-grundvallaratridi-i-staerdfraedi.html'),
      'utf8'
    );
    const c = readFileSync(
      join(outputPath, 'appendices-3-einingar-og-umreikningsstudlar.html'),
      'utf8'
    );

    // Per-letter labels, and each module restarts its own counter at 1
    expect(b).toContain('Tafla B1');
    expect(c).toContain('Tafla C1');
    // The continuous chapter-style fallback must be gone
    expect(b).not.toContain('Tafla appendices.');
    expect(c).not.toContain('Tafla appendices.');
  });

  it('appendix render labels examples + figures per-letter with per-module reset (R4-3 siblings)', () => {
    // R4-3 fixed only the TABLE loop; the example (Dæmi), figure (Mynd) and
    // equation (Jafna) loops still emitted "appendices.N". Examples must read
    // "Dæmi B1", figures "Mynd E1" — same per-letter, per-module-reset scheme as
    // tables. Render-level, because main()'s appendices pass wires the letters
    // (a formatter unit test stays green while the page is wrong — see R4-3).
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter appendices --track mt-preview`
    );

    const outputPath = join(BOOKS, '05-publication', 'mt-preview', 'chapters', 'appendices');
    // appendix B (appendices-2) carries 12 worked examples; appendix E
    // (appendices-5) carries one figure.
    const b = readFileSync(
      join(outputPath, 'appendices-2-grundvallaratridi-i-staerdfraedi.html'),
      'utf8'
    );
    const e = readFileSync(join(outputPath, 'appendices-5-eiginleikar-vatns.html'), 'utf8');

    // Examples: per-letter label + count (appendix B has 12 → B1..B12). These
    // pin that the example loop takes the appendix-letter branch (else it would
    // render "Dæmi appendices.N"). The per-MODULE reset itself is pinned by the
    // figure assertion below (Mynd E1 would be "E2" if the shared appendix
    // counter didn't reset): examples/equations reset via the identical code
    // path, but only module B carries any, so their reset can't be pinned
    // independently on real data.
    expect(b).toContain('Dæmi B1</p>');
    expect(b).toContain('Dæmi B12</p>');
    expect(b).not.toContain('Dæmi appendices.');
    // Figure: per-letter, per-module reset (first figure in module E → E1)
    expect(e).toContain('Mynd E1');
    expect(e).not.toContain('Mynd appendices.');
    // Equations have no appendix instance today, but the sibling loop must not
    // regress to the continuous form either.
    expect(b).not.toContain('Jafna appendices.');
    expect(e).not.toContain('Jafna appendices.');
  });

  it('appendix pages carry no section number in the <title> or page-data (matches vefur)', () => {
    // Normal chapters get a "chapter.section" number ("1.1 Title"); appendices
    // have none (vefur zeroes it — contentLoader: "Appendices don't have section
    // numbers"). efni must not emit the raw "appendices.N": the <title> is the
    // clean title, and page-data section is "".
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter appendices --track mt-preview`
    );
    const b = readFileSync(
      join(
        BOOKS,
        '05-publication',
        'mt-preview',
        'chapters',
        'appendices',
        'appendices-2-grundvallaratridi-i-staerdfraedi.html'
      ),
      'utf8'
    );
    expect(b).toContain('<title>Grundvallaratriði í stærðfræði</title>');
    expect(b).not.toContain('<title>appendices.');
    expect(b).toContain('"section": ""');
    expect(b).not.toContain('"section": "appendices');
  });
});

// =====================================================================
// Regression tests for fixed pipeline issues
// Uses chapter 3 which has examples, exercises, equations, cross-refs
// =====================================================================

describe('pipeline regression tests', () => {
  // Computed lazily in beforeAll because BOOKS is set by the suite-level copy hook.
  let ch03path;

  // Verify chapter 3 output exists (pre-rendered, carried in by the book copy)
  beforeAll(() => {
    ch03path = join(BOOKS, '05-publication', 'mt-preview', 'chapters', '03');
    expect(existsSync(ch03path), 'Chapter 3 HTML not found — run render first').toBe(true);
  });

  describe('Issue #1: Image paths', () => {
    it('should use absolute paths for images', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Images should use absolute paths, not relative ../../media/
      expect(html).not.toMatch(/src="\.\.\/\.\.\/media\//);
      expect(html).toMatch(/src="\/content\/efnafraedi-2e\/chapters\/03\/images\/media\//);
    });
  });

  describe('Issue #2: Content duplication', () => {
    it('should not duplicate figures inside examples', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Count occurrences of a specific figure that appears inside an example
      const chloroformMatches = html.match(/CNX_Chem_03_01_chloroform/g) || [];
      // Should appear in figure (img src + maybe caption) but not duplicated
      expect(chloroformMatches.length).toBeLessThanOrEqual(3); // img src, alt, figcaption
    });
  });

  describe('Issue #3: Equations render', () => {
    it('should render MathML as SVG (not leave raw MathML)', () => {
      // Chapter 3 section 1 has equations
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Should have SVG equations (from MathJax), not raw MathML tags
      expect(html).not.toMatch(/<m:math/);
      // Check for SVG output or rendered math
      const hasSvg = html.includes('<svg') || html.includes('class="MathJax');
      const hasKatex = html.includes('class="katex');
      expect(hasSvg || hasKatex, 'Should have rendered math (SVG or KaTeX)').toBe(true);
    });
  });

  describe('Issue #5: Examples structure', () => {
    it('should render examples with correct CSS classes', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Example container
      expect(html).toMatch(/class="example"/);

      // Example label
      expect(html).toMatch(/class="example-label"/);
      expect(html).toMatch(/Dæmi 3\.\d/);
    });

    it('should include solution sections in examples', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Solution/answer sections
      expect(html).toContain('Lausn');
    });
  });

  describe('Issue #6: Exercises structure', () => {
    it('should render end-of-chapter exercises with correct classes', () => {
      const html = readFileSync(join(ch03path, '3-exercises.html'), 'utf8');

      // Exercise containers
      expect(html).toMatch(/class="eoc-exercise/);

      // Problem containers
      expect(html).toMatch(/class="problem"/);

      // Exercise numbering
      expect(html).toMatch(/data-exercise-number="/);
    });

    it('should have exercise numbering data attributes', () => {
      const html = readFileSync(join(ch03path, '3-exercises.html'), 'utf8');

      // Exercises should have data attributes for numbering
      expect(html).toMatch(/data-exercise-id="/);
      expect(html).toMatch(/data-exercise-number="\d+"/);

      // Should have multiple exercises
      const exerciseCount = (html.match(/class="eoc-exercise"/g) || []).length;
      expect(exerciseCount).toBeGreaterThan(10);
    });
  });

  describe('Issue #7: Cross-references', () => {
    it('should resolve figure cross-references (not empty parentheses)', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Should NOT have empty () for cross-references
      expect(html).not.toMatch(/>\(\s*\)</);

      // Should have resolved figure references
      expect(html).toMatch(/Mynd 3\.\d/);
    });

    it('should resolve example cross-references', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Should have resolved example references
      expect(html).toMatch(/Dæmi 3\.\d/);
    });
  });

  describe('Issue #8: Inline \\times artifacts', () => {
    it('should not have ×{\\times}× artifacts', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      // Should NOT have the triple-times artifact
      expect(html).not.toContain('×{\\times}×');
      expect(html).not.toContain('{\\times}');
    });
  });

  describe('General HTML quality', () => {
    it('should have data attributes for numbered elements', () => {
      const html = readFileSync(join(ch03path, '3-1-formulumassi-og-molhugtakid.html'), 'utf8');

      expect(html).toMatch(/data-figure-number="/);
      expect(html).toMatch(/data-example-number="/);
    });

    it('should produce answer key', () => {
      const answerKey = readFileSync(join(ch03path, '3-answer-key.html'), 'utf8');

      expect(answerKey).toContain('<!DOCTYPE html>');
      // Answer key has answer entries with exercise IDs
      expect(answerKey).toMatch(/class="answer-entry"/);
    });
  });
});

// =====================================================================
// Round-trip test: inject then render for a single module
// =====================================================================

describe('inject → render round-trip', () => {
  it('should produce HTML from source segments via inject then render', () => {
    // Inject chapter 1 introduction
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68663 ${PURE_MT}`
    );

    const injectedCnxml = join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68663.cnxml');
    expect(existsSync(injectedCnxml)).toBe(true);

    // Render chapter 1
    run(
      `node ${join(TOOLS, 'cnxml-render.js')} --book efnafraedi-2e --chapter 1 --track mt-preview`
    );

    const renderedHtml = join(
      BOOKS,
      '05-publication',
      'mt-preview',
      'chapters',
      '01',
      '1-0-introduction.html'
    );
    expect(existsSync(renderedHtml)).toBe(true);

    const html = readFileSync(renderedHtml, 'utf8');

    // The Icelandic text from segments should appear in the HTML
    expect(html).toContain('Inngangur');
    expect(html).toContain('Vekjaraklukkan'); // First word of first paragraph
    expect(html).toContain('id="fs-idp32962032"'); // Paragraph ID preserved
  });
});

// =====================================================================
// restoreTermMarkers unit tests
// =====================================================================

describe('restoreTermMarkers', () => {
  it('should restore terms when EN has __term__ and IS has **term**', () => {
    const en = new Map([['seg1', 'This is __thermochemistry__.']]);
    const is = new Map([['seg1', 'Þetta er **varmaefnafræði**.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('Þetta er __varmaefnafræði__.');
    expect(restoredCount).toBe(1);
  });

  it('should keep bold as bold when EN has **bold**', () => {
    const en = new Map([['seg1', 'This is **important**.']]);
    const is = new Map([['seg1', 'Þetta er **mikilvægt**.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('Þetta er **mikilvægt**.');
    expect(restoredCount).toBe(0);
  });

  it('should handle mixed terms and bold in correct positional order', () => {
    const en = new Map([['seg1', '__Energy__ is **important**. One type of __work__ is motion.']]);
    const is = new Map([['seg1', '**Orka** er **mikilvæg**. Ein tegund **vinnu** er hreyfing.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe(
      '__Orka__ er **mikilvæg**. Ein tegund __vinnu__ er hreyfing.'
    );
    expect(restoredCount).toBe(2);
  });

  it('should handle terms with embedded italics like __work (*w*)__', () => {
    const en = new Map([['seg1', '__Energy__ and __work (*w*)__ are related.']]);
    const is = new Map([['seg1', '**Orka** og **vinna (*w*)** eru skyldar.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ og __vinna (*w*)__ eru skyldar.');
    expect(restoredCount).toBe(2);
  });

  it('should handle IS having fewer markers than EN', () => {
    const en = new Map([['seg1', '__Energy__ and __work__ are concepts.']]);
    const is = new Map([['seg1', '**Orka** og vinna eru hugtök.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ og vinna eru hugtök.');
    expect(restoredCount).toBe(1);
  });

  it('should treat extra IS markers as bold when IS has more markers than EN', () => {
    const en = new Map([['seg1', '__Energy__ is a concept.']]);
    const is = new Map([['seg1', '**Orka** er **mikilvægt** hugtak.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ er **mikilvægt** hugtak.');
    expect(restoredCount).toBe(1);
  });

  it('should skip segments not present in EN', () => {
    const en = new Map();
    const is = new Map([['seg1', '**Orka** er hugtak.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('**Orka** er hugtak.');
    expect(restoredCount).toBe(0);
  });

  it('should skip segments with no terms in EN', () => {
    const en = new Map([['seg1', 'Energy is **important**.']]);
    const is = new Map([['seg1', 'Orka er **mikilvæg**.']]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('Orka er **mikilvæg**.');
    expect(restoredCount).toBe(0);
  });

  it('should process multiple segments independently', () => {
    const en = new Map([
      ['seg1', '__Energy__ is key.'],
      ['seg2', 'No terms here.'],
      ['seg3', '__Heat__ and **bold**.'],
    ]);
    const is = new Map([
      ['seg1', '**Orka** er lykilatriði.'],
      ['seg2', 'Engin hugtök hér.'],
      ['seg3', '**Varmi** og **feitletrað**.'],
    ]);

    const { segments, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ er lykilatriði.');
    expect(segments.get('seg2')).toBe('Engin hugtök hér.');
    expect(segments.get('seg3')).toBe('__Varmi__ og **feitletrað**.');
    expect(restoredCount).toBe(2);
  });

  // ─── New {{term}} format tests ───────────────────────────────────

  it('should strip __term__ glossary artifacts when EN uses {{term}} format', () => {
    const en = new Map([['seg1', 'This is {{term}}chemistry{{/term}}.']]);
    const is = new Map([['seg1', 'Þetta er {{term}}efnafræði{{/term}} og __efnafræði__.']]);

    const { segments, strippedCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('Þetta er {{term}}efnafræði{{/term}} og efnafræði.');
    expect(strippedCount).toBe(1);
  });

  it('should leave {{term}} markers untouched when EN uses new format', () => {
    const en = new Map([['seg1', '{{term}}Energy{{/term}} and {{term}}work{{/term}}.']]);
    const is = new Map([['seg1', '{{term}}Orka{{/term}} og {{term}}vinna{{/term}}.']]);

    const { segments, strippedCount, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('{{term}}Orka{{/term}} og {{term}}vinna{{/term}}.');
    expect(strippedCount).toBe(0);
    expect(restoredCount).toBe(0);
  });

  it('should strip multiple __term__ glossary artifacts from IS', () => {
    const en = new Map([['seg1', '{{term}}Energy{{/term}} is important.']]);
    const is = new Map([['seg1', '{{term}}Orka{{/term}} er __mikilvæg__ og __orka__.']]);

    const { segments, strippedCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('{{term}}Orka{{/term}} er mikilvæg og orka.');
    expect(strippedCount).toBe(2);
  });

  it('should keep legacy __term__ in IS when EN uses {{term}} but IS has no {{term}}', () => {
    // Backward compat: EN re-extracted with new markers, but IS is old translation
    const en = new Map([['seg1', '{{term}}Energy{{/term}} is a concept.']]);
    const is = new Map([['seg1', '__Orka__ er hugtak.']]);

    const { segments, strippedCount, restoredCount } = restoreTermMarkers(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ er hugtak.');
    expect(strippedCount).toBe(0);
    expect(restoredCount).toBe(0);
  });

  it('restoreTermMarkers strips glossary __artifacts__ when both sides use bracket terms', () => {
    const isSegments = new Map([['s1', '[[term:seigja|t1]] og __aukaorð__']]);
    const enSegments = new Map([['s1', '[[term:viscosity|t1]] and more']]);
    const { strippedCount } = restoreTermMarkers(isSegments, enSegments);
    expect(strippedCount).toBe(1);
    expect(isSegments.get('s1')).toBe('[[term:seigja|t1]] og aukaorð');
  });

  // Divergence check: proves the bracket-aware branch is actually reached
  // (not just producing output identical to the legacy positional path).
  // EN mixes a bracket term with a legacy __term__ marker — the bracket
  // presence check must still route this to the "both new format" branch,
  // which strips ALL __text__ from IS (2), not just the legacy positional
  // count (which would keep 1 and strip 1).
  it('restoreTermMarkers routes to bracket-aware branch when EN has bracket + legacy __term__', () => {
    const isSegments = new Map([['s1', '[[term:seigja|t1]] og __a__ og __b__']]);
    const enSegments = new Map([['s1', '[[term:viscosity|t1]] and __x__ more']]);
    const { strippedCount } = restoreTermMarkers(isSegments, enSegments);
    expect(strippedCount).toBe(2);
    expect(isSegments.get('s1')).toBe('[[term:seigja|t1]] og a og b');
  });
});

// =====================================================================
// annotateInlineTerms unit tests
// =====================================================================

describe('annotateInlineTerms', () => {
  it('should annotate a single term with EN original', () => {
    const en = new Map([['seg1', 'This is __chemistry__.']]);
    const is = new Map([['seg1', 'Þetta er __efnafræði__.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('Þetta er __efnafræði (e. chemistry)__.');
    expect(annotatedCount).toBe(1);
  });

  it('should skip when IS and EN terms are identical (case-insensitive)', () => {
    const en = new Map([['seg1', 'The __pH__ is important.']]);
    const is = new Map([['seg1', '__pH__ er mikilvægt.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__pH__ er mikilvægt.');
    expect(annotatedCount).toBe(0);
  });

  it('should annotate multiple terms in one segment', () => {
    const en = new Map([['seg1', 'Both __energy__ and __work__ are related.']]);
    const is = new Map([['seg1', '__Orka__ og __vinna__ eru skyld.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Orka (e. energy)__ og __vinna (e. work)__ eru skyld.');
    expect(annotatedCount).toBe(2);
  });

  it('should only annotate terms, not bold markers', () => {
    const en = new Map([['seg1', 'Both __energy__ is **important**, and __work__ too.']]);
    const is = new Map([['seg1', '__Orka__ er **mikilvæg**. __Vinna__ líka.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe(
      '__Orka (e. energy)__ er **mikilvæg**. __Vinna (e. work)__ líka.'
    );
    expect(annotatedCount).toBe(2);
  });

  it('should handle fewer IS term markers than EN terms', () => {
    const en = new Map([['seg1', 'Both __energy__ and __work__ are concepts.']]);
    const is = new Map([['seg1', '__Orka__ og vinna eru hugtök.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Orka (e. energy)__ og vinna eru hugtök.');
    expect(annotatedCount).toBe(1);
  });

  it('should skip segments not present in EN', () => {
    const en = new Map();
    const is = new Map([['seg1', '__Orka__ er hugtak.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Orka__ er hugtak.');
    expect(annotatedCount).toBe(0);
  });

  // §C191 ①: a sentence-initial capital is lowercased only on evidence — here the
  // segment itself uses the word in lowercase. Without evidence the source case is
  // kept (tools/__tests__/gloss-case.test.js covers both arms).
  it('should lowercase a sentence-initial EN term when the module uses it in lowercase', () => {
    const en = new Map([
      ['seg1', '__Thermochemistry__ is a field. In thermochemistry, heat flows.'],
    ]);
    const is = new Map([['seg1', '__Varmaefnafræði__ er fræðigrein.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Varmaefnafræði (e. thermochemistry)__ er fræðigrein.');
    expect(annotatedCount).toBe(1);
  });

  // Sections 14.1 and 19.2 ([USER] 2026-12-12, "An English term printed twice"): the Fable text carries
  // its own "(e. …)" straight after the marker, so ours printed the English twice. The text's own gloss
  // stays and ours is left out.
  it('should leave out its gloss when the text right after the term already gives it', () => {
    const en = new Map([['seg1', 'Water is [[term:amphiprotic|t1]].']]);
    const is = new Map([['seg1', 'Vatn er [[term:tvíhegða|t1]] (e. amphiprotic).']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('Vatn er [[term:tvíhegða|t1]] (e. amphiprotic).');
    expect(annotatedCount).toBe(0);
  });

  it('should leave out its gloss when the text’s own gloss goes on after the term', () => {
    const en = new Map([['seg1', 'It forms a __chelate__.']]);
    const is = new Map([['seg1', 'Úr verður __klóefni__ (e. Chelate, borið fram „KEY-late“).']]);

    const { segments } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('Úr verður __klóefni__ (e. Chelate, borið fram „KEY-late“).');
  });

  it('should keep pairing the later terms after leaving one gloss out', () => {
    const en = new Map([['seg1', 'Both __amphiprotic__ and __amphoteric__.']]);
    const is = new Map([['seg1', '__Tvíhegða__ (e. amphiprotic) og __tvíhegða__.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe(
      '__Tvíhegða__ (e. amphiprotic) og __tvíhegða (e. amphoteric)__.'
    );
    expect(annotatedCount).toBe(1);
  });

  // Both shapes are chemistry's own: "atomic mass unit (amu)" and "ion-product constant for water, K_w".
  it.each([
    ['atomic mass unit (amu)', ''],
    ['ion-product constant for water, Kw', ', við 25 °C'],
  ])(
    'should recognise the text’s own gloss of a term that holds punctuation: %s',
    (term, after) => {
      const en = new Map([['seg1', `The [[term:${term}|t1]] is used.`]]);
      const text = `Notað er [[term:heitið|t1]] (e. ${term}${after}).`;

      const { segments } = annotateInlineTerms(new Map([['seg1', text]]), en);
      expect(segments.get('seg1')).toBe(text);
    }
  );

  it('should still gloss a term when the gloss after it gives another English term', () => {
    const en = new Map([['seg1', 'An __acid__ in rain.']]);
    const is = new Map([['seg1', '__Sýra__ (e. acid rain) í regni.']]);

    const { segments } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Sýra (e. acid)__ (e. acid rain) í regni.');
  });

  it('should still gloss a term when the same gloss comes later in the sentence', () => {
    const en = new Map([['seg1', 'An __acid__ in rain.']]);
    const is = new Map([['seg1', '__Sýra__ í regni (e. acid).']]);

    const { segments } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('__Sýra (e. acid)__ í regni (e. acid).');
  });

  it('should skip segments with no EN terms (only bold)', () => {
    const en = new Map([['seg1', 'This is **important** text.']]);
    const is = new Map([['seg1', 'Þetta er __mikilvægur__ texti.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    // No EN terms to match against — IS terms left untouched
    expect(segments.get('seg1')).toBe('Þetta er __mikilvægur__ texti.');
    expect(annotatedCount).toBe(0);
  });

  // ─── New {{term}} format tests ───────────────────────────────────

  it('should annotate {{term}} markers with EN originals', () => {
    const en = new Map([['seg1', 'The {{term}}chemistry{{/term}} is a field.']]);
    const is = new Map([['seg1', '{{term}}Efnafræði{{/term}} er fræðigrein.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('{{term}}Efnafræði (e. chemistry){{/term}} er fræðigrein.');
    expect(annotatedCount).toBe(1);
  });

  it('should skip {{term}} annotation when IS and EN terms match', () => {
    const en = new Map([['seg1', '{{term}}pH{{/term}} is important.']]);
    const is = new Map([['seg1', '{{term}}pH{{/term}} er mikilvægt.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe('{{term}}pH{{/term}} er mikilvægt.');
    expect(annotatedCount).toBe(0);
  });

  it('should annotate multiple {{term}} markers', () => {
    const en = new Map([
      ['seg1', 'Both {{term}}energy{{/term}} and {{term}}work{{/term}} are related.'],
    ]);
    const is = new Map([['seg1', '{{term}}Orka{{/term}} og {{term}}vinna{{/term}} eru skyld.']]);

    const { segments, annotatedCount } = annotateInlineTerms(is, en);
    expect(segments.get('seg1')).toBe(
      '{{term}}Orka (e. energy){{/term}} og {{term}}vinna (e. work){{/term}} eru skyld.'
    );
    expect(annotatedCount).toBe(2);
  });

  it('annotateInlineTerms annotates bracket-format terms inside the text field', () => {
    const isSegments = new Map([['s1', 'Þetta er [[term:seigja|term-1]] hugtak']]);
    const enSegments = new Map([['s1', 'This is a [[term:viscosity|term-1]] concept']]);
    const { annotatedCount } = annotateInlineTerms(isSegments, enSegments);
    expect(annotatedCount).toBe(1);
    expect(isSegments.get('s1')).toContain('[[term:seigja (e. viscosity)|term-1]]');
  });

  it('annotateInlineTerms handles bracket EN + legacy {{term}} IS (mixed dialects)', () => {
    const isSegments = new Map([['s1', 'Þetta er {{term}}seigja{{/term}} hugtak']]);
    const enSegments = new Map([['s1', 'This is a [[term:viscosity|term-1]] concept']]);
    annotateInlineTerms(isSegments, enSegments);
    expect(isSegments.get('s1')).toContain('{{term}}seigja (e. viscosity){{/term}}');
  });
});

// =====================================================================
// restoreSupersubMarkers unit tests
// =====================================================================

describe('restoreSupersubMarkers', () => {
  it('should strip excess sup markers when IS has more than EN', () => {
    const en = new Map([['seg1', 'H~2~O and CO^2^ are molecules.']]);
    const is = new Map([['seg1', 'H~2~O og CO^2^ eru sameindir^3^.']]);

    const { segments, supStripped } = restoreSupersubMarkers(is, en);
    expect(segments.get('seg1')).toBe('H~2~O og CO^2^ eru sameindir3.');
    expect(supStripped).toBe(1);
  });

  it('should strip excess sub markers when IS has more than EN', () => {
    const en = new Map([['seg1', 'H~2~O is water.']]);
    const is = new Map([['seg1', 'H~2~O er vatn~x~.']]);

    const { segments, subStripped } = restoreSupersubMarkers(is, en);
    expect(segments.get('seg1')).toBe('H~2~O er vatnx.');
    expect(subStripped).toBe(1);
  });

  it('should leave markers unchanged when counts match', () => {
    const en = new Map([['seg1', 'H~2~O and ^14^C are common.']]);
    const is = new Map([['seg1', 'H~2~O og ^14^C eru algeng.']]);

    const { segments, supStripped, subStripped } = restoreSupersubMarkers(is, en);
    expect(segments.get('seg1')).toBe('H~2~O og ^14^C eru algeng.');
    expect(supStripped).toBe(0);
    expect(subStripped).toBe(0);
  });

  it('should leave markers unchanged when IS has fewer than EN', () => {
    const en = new Map([['seg1', 'H~2~O^+^ and OH^−^ ions.']]);
    const is = new Map([['seg1', 'H~2~O^+^ og OH jónir.']]);

    const { segments, supStripped } = restoreSupersubMarkers(is, en);
    expect(segments.get('seg1')).toBe('H~2~O^+^ og OH jónir.');
    expect(supStripped).toBe(0);
  });

  it('should strip from end when multiple excess markers exist', () => {
    const en = new Map([['seg1', 'x^2^ is a square.']]);
    const is = new Map([['seg1', 'x^2^ er ^veldi^^4^.']]);

    const { segments, supStripped } = restoreSupersubMarkers(is, en);
    // Should keep first 1 (matching EN count) and strip last 2
    expect(supStripped).toBe(2);
    // First ^2^ kept, ^veldi^ and ^4^ stripped from end
    expect(segments.get('seg1')).toBe('x^2^ er veldi4.');
  });

  it('should process multiple segments independently', () => {
    const en = new Map([
      ['seg1', 'H~2~O'],
      ['seg2', 'CO^2^'],
    ]);
    const is = new Map([
      ['seg1', 'H~2~O~3~'],
      ['seg2', 'CO^2^^3^'],
    ]);

    const { supStripped, subStripped } = restoreSupersubMarkers(is, en);
    expect(is.get('seg1')).toBe('H~2~O3');
    expect(is.get('seg2')).toBe('CO^2^3');
    expect(subStripped).toBe(1);
    expect(supStripped).toBe(1);
  });

  it('should skip segments not present in EN', () => {
    const en = new Map();
    const is = new Map([['seg1', 'x^2^ og y^3^']]);

    const { supStripped } = restoreSupersubMarkers(is, en);
    expect(is.get('seg1')).toBe('x^2^ og y^3^');
    expect(supStripped).toBe(0);
  });
});

// =====================================================================
// restoreMediaMarkers unit tests
// =====================================================================

describe('restoreMediaMarkers', () => {
  it('should restore [[MEDIA:N]] dropped from end of segment', () => {
    const en = new Map([['seg1', 'For ideal gas:[[BR]] [[MEDIA:1]]']]);
    const is = new Map([['seg1', 'Fyrir kjörgas:']]);

    const { restoredCount } = restoreMediaMarkers(is, en);
    expect(is.get('seg1')).toBe('Fyrir kjörgas:[[BR]][[MEDIA:1]]');
    expect(restoredCount).toBe(1);
  });

  it('should restore multiple [[MEDIA:N]] markers', () => {
    const en = new Map([['seg1', '(a)[[BR]][[MEDIA:1]][[BR]] (b)[[BR]][[MEDIA:2]]']]);
    const is = new Map([['seg1', '(a) (b)']]);

    const { restoredCount } = restoreMediaMarkers(is, en);
    expect(is.get('seg1')).toBe('(a) (b)[[BR]][[MEDIA:1]][[BR]][[BR]][[MEDIA:2]]');
    expect(restoredCount).toBe(2);
  });

  it('should not modify segments where IS already has all markers', () => {
    const en = new Map([['seg1', '(a)[[BR]][[MEDIA:1]]']]);
    const is = new Map([['seg1', '(a)[[BR]][[MEDIA:1]]']]);

    const { restoredCount } = restoreMediaMarkers(is, en);
    expect(is.get('seg1')).toBe('(a)[[BR]][[MEDIA:1]]');
    expect(restoredCount).toBe(0);
  });

  it('should skip segments with no [[MEDIA:N]] in EN', () => {
    const en = new Map([['seg1', 'Plain text here.']]);
    const is = new Map([['seg1', 'Venjulegur texti.']]);

    const { restoredCount } = restoreMediaMarkers(is, en);
    expect(is.get('seg1')).toBe('Venjulegur texti.');
    expect(restoredCount).toBe(0);
  });

  it('should skip segments not present in EN', () => {
    const en = new Map();
    const is = new Map([['seg1', 'Some text']]);

    const { restoredCount } = restoreMediaMarkers(is, en);
    expect(restoredCount).toBe(0);
  });
});

// =====================================================================
// restoreMathMarkers unit tests
// =====================================================================

describe('restoreMathMarkers', () => {
  it('should restore [[MATH:N]] when API resolved it to plain text', () => {
    const en = new Map([['seg1', '(b) [[MATH:39]] [[MATH:40]]']]);
    const is = new Map([['seg1', '(b) NH~4~^+^, SO~4~^2-^']]);

    const { restoredCount } = restoreMathMarkers(is, en);
    expect(restoredCount).toBeGreaterThan(0);
    expect(is.get('seg1')).toContain('[[MATH:39]]');
  });

  it('should not modify segments where all MATH markers are present', () => {
    const en = new Map([['seg1', 'Result: [[MATH:1]] and [[MATH:2]]']]);
    const is = new Map([['seg1', 'Niðurstaða: [[MATH:1]] og [[MATH:2]]']]);

    const { restoredCount } = restoreMathMarkers(is, en);
    expect(restoredCount).toBe(0);
    expect(is.get('seg1')).toBe('Niðurstaða: [[MATH:1]] og [[MATH:2]]');
  });

  it('should skip segments with no MATH in EN', () => {
    const en = new Map([['seg1', 'Plain text.']]);
    const is = new Map([['seg1', 'Venjulegur texti.']]);

    const { restoredCount } = restoreMathMarkers(is, en);
    expect(restoredCount).toBe(0);
  });

  it('should restore single missing MATH with clear anchor', () => {
    const en = new Map([['seg1', '(d) Na^+^, [[MATH:41]]']]);
    const is = new Map([['seg1', '(d) Na^+^, HPO~4~^2-^']]);

    const { restoredCount } = restoreMathMarkers(is, en);
    expect(restoredCount).toBe(1);
    expect(is.get('seg1')).toContain('[[MATH:41]]');
    expect(is.get('seg1')).not.toContain('HPO~4~^2-^');
  });
});

// =====================================================================
// English annotation integration tests
// =====================================================================

describe('English term annotation integration', () => {
  it('should produce annotated terms in CNXML output', () => {
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68664 ${PURE_MT}`
    );

    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68664.cnxml'),
      'utf8'
    );

    // Should contain annotated terms with (e. ...)
    expect(cnxml).toMatch(/\(e\. [a-z]/);
    // Should contain <term> elements with annotations
    expect(cnxml).toMatch(/<term>[^<]*\(e\. [a-z][^)]*\)[^<]*<\/term>/);
  });

  it('should NOT produce annotations with --no-annotate-en', () => {
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68664 ${PURE_MT} --no-annotate-en`
    );

    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68664.cnxml'),
      'utf8'
    );

    // Should NOT contain (e. ...) annotations
    expect(cnxml).not.toMatch(/\(e\. [a-z]/);
  });

  it('should annotate glossary terms with EN originals', () => {
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68664 ${PURE_MT}`
    );

    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68664.cnxml'),
      'utf8'
    );

    // Glossary section should have annotated terms
    const glossaryMatch = cnxml.match(/<glossary>[\s\S]*?<\/glossary>/);
    expect(glossaryMatch).not.toBeNull();
    if (glossaryMatch) {
      expect(glossaryMatch[0]).toMatch(/\(e\. [a-z]/);
    }
  });
});

// =====================================================================
// restoreNewlines unit tests
// =====================================================================

describe('restoreNewlines', () => {
  it('should insert [[BR]] before matching parenthesized anchor', () => {
    const is = new Map([['seg1', 'First part (b) second part']]);
    const en = new Map([['seg1', 'First part [[BR]](b) second part']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(1);
    expect(is.get('seg1')).toContain('[[BR]](b)');
  });

  it('should insert [[BR]] before [[MEDIA:N]] anchor', () => {
    const is = new Map([['seg1', 'Text before [[MEDIA:3]] text after']]);
    const en = new Map([['seg1', 'Text before [[BR]][[MEDIA:3]] text after']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(1);
    expect(is.get('seg1')).toContain('[[BR]][[MEDIA:3]]');
  });

  it('should handle multiple [[BR]] in one segment', () => {
    const is = new Map([['seg1', 'Part (a) first (b) second (c) third']]);
    const en = new Map([['seg1', 'Part [[BR]](a) first [[BR]](b) second [[BR]](c) third']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(3);
    expect(is.get('seg1')).toContain('[[BR]](a)');
    expect(is.get('seg1')).toContain('[[BR]](b)');
    expect(is.get('seg1')).toContain('[[BR]](c)');
  });

  it('should skip when no anchor is found', () => {
    const is = new Map([['seg1', 'Some translated text without anchors']]);
    const en = new Map([['seg1', 'Some [[BR]]text without matching anchors']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(0);
    expect(is.get('seg1')).toBe('Some translated text without anchors');
  });

  it('should not modify segments where IS already has [[BR]]', () => {
    const is = new Map([['seg1', 'Already has [[BR]](b) marker']]);
    const en = new Map([['seg1', 'Already has [[BR]](b) marker']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(0);
  });

  it('should not modify segments where EN has no [[BR]]', () => {
    const original = 'No breaks here';
    const is = new Map([['seg1', original]]);
    const en = new Map([['seg1', 'No breaks here']]);
    const { restoredCount } = restoreNewlines(is, en);
    expect(restoredCount).toBe(0);
    expect(is.get('seg1')).toBe(original);
  });
});

// =====================================================================
// Newline/space preservation integration tests
// =====================================================================

describe('newline and space tag preservation', () => {
  it('should extract [[BR]] markers from source with <newline/> (m68674, ch01)', () => {
    const enSegments = readFileSync(
      join(BOOKS, '02-for-mt', 'ch01', 'm68674-segments.en.md'),
      'utf8'
    );
    expect(enSegments).toContain('[[BR]]');
  });

  it('should produce <newline/> in translated CNXML (m68674, ch01)', () => {
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 1 --module m68674 ${PURE_MT}`
    );
    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch01', 'm68674.cnxml'),
      'utf8'
    );
    expect(cnxml).toContain('<newline/>');
  });

  it('should produce <br/> in rendered HTML (ch05 exercises)', () => {
    // ch05 m68727 has 16 [[BR]] markers — exercises with sub-questions
    const html = readFileSync(
      join(BOOKS, '05-publication', 'mt-preview', 'chapters', '05', '5-exercises.html'),
      'utf8'
    );
    expect(html).toContain('<br/>');
  });

  it('should extract [[SPACE]] markers from source with <space/> (m68791, ch12)', () => {
    const enSegments = readFileSync(
      join(BOOKS, '02-for-mt', 'ch12', 'm68791-segments.en.md'),
      'utf8'
    );
    expect(enSegments).toContain('[[SPACE]]');
  });
});

// =====================================================================
// reverseInlineMarkup XML escaping tests
// =====================================================================

describe('reverseInlineMarkup XML escaping', () => {
  const equations = {};

  it('should escape <script> tags in user content', () => {
    const result = reverseInlineMarkup('<script>alert("xss")</script>', equations);
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script');
  });

  it('should escape <div> and other HTML tags', () => {
    const result = reverseInlineMarkup('text with <div>html</div> inside', equations);
    expect(result).not.toContain('<div>');
    expect(result).toContain('&lt;div');
  });

  it('should preserve CNXML <term> tags', () => {
    const result = reverseInlineMarkup('__efni__', equations);
    expect(result).toContain('<term>efni</term>');
  });

  it('should preserve CNXML <emphasis> tags', () => {
    const result = reverseInlineMarkup('**bold text**', equations);
    expect(result).toContain('<emphasis effect="bold">bold text</emphasis>');
  });

  it('should preserve <newline/> and <space/> tags', () => {
    const result = reverseInlineMarkup('before [[BR]] after [[SPACE]] end', equations);
    expect(result).toContain('<newline/>');
    expect(result).toContain('<space/>');
  });

  it('should preserve <sup> and <sub> inside terms', () => {
    const result = reverseInlineMarkup('__H~2~O__', equations);
    expect(result).toContain('<term>H<sub>2</sub>O</term>');
  });

  it('should escape ampersands in user content', () => {
    const result = reverseInlineMarkup('A & B', equations);
    expect(result).toContain('A &amp; B');
  });

  it('should not double-escape existing XML entities', () => {
    const result = reverseInlineMarkup('&amp; already escaped', equations);
    expect(result).toContain('&amp;');
    expect(result).not.toContain('&amp;amp;');
  });

  it('should preserve MathML blocks from equations', () => {
    const eqs = { 'math-1': { mathml: '<m:math><m:mi>x</m:mi></m:math>' } };
    const result = reverseInlineMarkup('value is [[MATH:1]]', eqs);
    expect(result).toContain('<m:math><m:mi>x</m:mi></m:math>');
  });

  it('should handle mixed CNXML tags and escaped HTML in same text', () => {
    const result = reverseInlineMarkup('__efni__ og <img src=x> og **feitletrað**', equations);
    expect(result).toContain('<term>efni</term>');
    expect(result).toContain('<emphasis effect="bold">feitletrað</emphasis>');
    expect(result).toContain('&lt;img');
    expect(result).not.toContain('<img');
  });

  // --- Layer 2: Underline emphasis ---

  it('should convert ++text++ to emphasis effect="underline"', () => {
    const result = reverseInlineMarkup('a ++lead pipe++ is heavy', {});
    expect(result).toBe('a <emphasis effect="underline">lead pipe</emphasis> is heavy');
  });

  it('should handle ++underline++ alongside **bold** and *italic*', () => {
    const result = reverseInlineMarkup('**bold** and ++underlined++ and *italic*', {});
    expect(result).toContain('<emphasis effect="underline">underlined</emphasis>');
    expect(result).toContain('<emphasis effect="bold">bold</emphasis>');
    expect(result).toContain('<emphasis effect="italics">italic</emphasis>');
  });

  // --- Layer 1: Document links ---

  it('should convert self-closing document refs [doc#target]', () => {
    const result = reverseInlineMarkup('see [m68674#fs-id123]', {});
    expect(result).toBe('see <link document="m68674" target-id="fs-id123"/>');
  });

  it('should convert document links with text [text](doc#target)', () => {
    const result = reverseInlineMarkup('[Table 1.2](m68674#fs-id123)', {});
    expect(result).toBe('<link document="m68674" target-id="fs-id123">Table 1.2</link>');
  });

  it('should still convert internal refs [#target]', () => {
    const result = reverseInlineMarkup('see [#CNX_Chem_01]', {});
    expect(result).toBe('see <link target-id="CNX_Chem_01"/>');
  });

  // --- Layer 3: Inline attributes restoration ---

  it('should restore term class="no-emphasis" from inlineAttrs', () => {
    const attrs = {
      terms: [{ class: 'no-emphasis', id: 'term-00001' }, null],
    };
    const result = reverseInlineMarkup('__Thomson__ og __rafeindir__', {}, [], [], attrs);
    expect(result).toContain('<term class="no-emphasis" id="term-00001">Thomson</term>');
    expect(result).toContain('<term>rafeindir</term>');
  });

  it('should restore footnote id from inlineAttrs', () => {
    const attrs = {
      footnotes: [{ id: 'footnote-00001' }],
    };
    const result = reverseInlineMarkup('text [footnote: some note]', {}, [], [], attrs);
    expect(result).toContain('<footnote id="footnote-00001">some note</footnote>');
  });

  it('should degrade gracefully when inlineAttrs is null', () => {
    const result = reverseInlineMarkup('__term__ [footnote: note]', {}, [], [], null);
    expect(result).toContain('<term>term</term>');
    expect(result).toContain('<footnote>note</footnote>');
  });

  it('should attach NO term attrs when sidecar count does not match (B4 hardening)', () => {
    // B4 hardened reverseInlineMarkup: a count mismatch (1 sidecar entry vs 3
    // terms in text) used to attach the first entry positionally and drop the
    // rest silently. That's exactly the mis-assignment risk the hardening
    // closes — on any mismatch, attach NOTHING rather than guess.
    const attrs = {
      terms: [{ class: 'no-emphasis' }],
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = reverseInlineMarkup('__A__ and __B__ and __C__', {}, [], [], attrs);
    expect(result).toContain('<term>A</term>');
    expect(result).toContain('<term>B</term>');
    expect(result).toContain('<term>C</term>');
    expect(result).not.toContain('no-emphasis');
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  // --- Space count preservation ---

  it('should restore [[SPACE:N]] with count attribute', () => {
    const result = reverseInlineMarkup('text[[SPACE:3]]more', {});
    expect(result).toBe('text<space count="3"/>more');
  });

  it('should restore bare [[SPACE]] without count attribute', () => {
    const result = reverseInlineMarkup('text[[SPACE]]more', {});
    expect(result).toBe('text<space/>more');
  });

  // --- Class-only emphasis ---

  it('should convert {=text=} to emphasis with class from sidecar', () => {
    const attrs = {
      emphases: [{ class: 'emphasis-one' }],
    };
    const result = reverseInlineMarkup('{=H=}F', {}, [], [], attrs);
    expect(result).toBe('<emphasis class="emphasis-one">H</emphasis>F');
  });

  it('should convert {=text=} to bare emphasis without sidecar', () => {
    const result = reverseInlineMarkup('{=H=}F', {});
    expect(result).toBe('<emphasis>H</emphasis>F');
  });
});

// =====================================================================
// Inline attributes extraction integration test
// =====================================================================

describe('inline-attrs extraction', () => {
  it('should produce inline-attrs.json for m68687 with class="no-emphasis"', () => {
    run(`node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter 2 --module m68687`);
    const attrsPath = join(BOOKS, '02-structure', 'ch02', 'm68687-inline-attrs.json');
    expect(existsSync(attrsPath)).toBe(true);

    const attrs = JSON.parse(readFileSync(attrsPath, 'utf8'));
    // m68687 has multiple no-emphasis terms
    const segIds = Object.keys(attrs);
    expect(segIds.length).toBeGreaterThan(0);

    // At least one segment should have class="no-emphasis"
    const hasNoEmphasis = segIds.some((id) =>
      attrs[id].terms?.some((t) => t && t.class === 'no-emphasis')
    );
    expect(hasNoEmphasis).toBe(true);
  });

  it('should preserve class="no-emphasis" through extract+inject round-trip', () => {
    run(`node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter 2 --module m68687`);
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter 2 --module m68687 ${PURE_MT}`
    );
    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'ch02', 'm68687.cnxml'),
      'utf8'
    );
    expect(cnxml).toContain('class="no-emphasis"');
  });

  it('should extract document links in [doc#target] format', () => {
    run(`node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter 1 --module m68683`);
    const segments = readFileSync(
      join(BOOKS, '02-for-mt', 'ch01', 'm68683-segments.en.md'),
      'utf8'
    );
    // m68683 has a self-closing link with document="m68674"
    expect(segments).toContain('m68674#');
  });

  it('should extract [[u:text]] underline markers (B4, replaces ++text++)', () => {
    run(`node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter 1 --module m68664`);
    const segments = readFileSync(
      join(BOOKS, '02-for-mt', 'ch01', 'm68664-segments.en.md'),
      'utf8'
    );
    // m68664 has emphasis effect="underline" elements
    expect(segments).toContain('[[u:');
  });

  it('should extract [[em:text|class]] markers for class-only emphasis (B4, replaces {=text=})', () => {
    run(
      `node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter appendices --module m68866`
    );
    const segments = readFileSync(
      join(BOOKS, '02-for-mt', 'appendices', 'm68866-segments.en.md'),
      'utf8'
    );
    // m68866 has <emphasis class="emphasis-one"> elements (ionizable H atoms)
    expect(segments).toContain('[[em:');
    expect(segments).toContain('|emphasis-one]]');
  });

  it('should preserve emphasis class="emphasis-one" through extract+inject round-trip', () => {
    run(
      `node ${join(TOOLS, 'cnxml-extract.js')} --book efnafraedi-2e --chapter appendices --module m68866`
    );
    run(
      `node ${join(TOOLS, 'cnxml-inject.js')} --book efnafraedi-2e --chapter appendices --module m68866 --source-dir 02-for-mt --lang en --allow-unserved-source`
    );
    const cnxml = readFileSync(
      join(BOOKS, '03-translated', 'mt-preview', 'appendices', 'm68866.cnxml'),
      'utf8'
    );
    expect(cnxml).toContain('class="emphasis-one"');
  });
});
