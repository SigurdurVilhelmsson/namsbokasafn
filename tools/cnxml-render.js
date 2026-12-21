#!/usr/bin/env node

/**
 * cnxml-render.js
 *
 * Render CNXML to semantic HTML for web publication.
 * Part of the Extract-Translate-Inject pipeline.
 *
 * Takes translated CNXML and produces:
 *   - Semantic HTML5 with all IDs preserved
 *   - MathJax SVG for equation rendering
 *   - Embedded page data JSON
 *
 * Usage:
 *   node tools/cnxml-render.js --chapter <num> [--module <id>] [options]
 *
 * Options:
 *   --chapter <num>    Chapter number
 *   --module <id>      Specific module ID (default: all in chapter)
 *   --track <name>     Publication track: mt-preview, faithful (default: mt-preview)
 *   --lang <code>      Output language code (default: is)
 *   --verbose          Show detailed progress
 *   -h, --help         Show this help
 */

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { renderMathML, resetMathJaxIds } from './lib/mathjax-render.js';
import { HANDLED_INLINE } from './lib/handled-tags.js';
import {
  parseCnxmlDocument,
  extractNestedElements,
  extractElements,
  parseAttributes,
  stripTags,
  TAG_ATTR_SPAN,
  firstDirectChildTitle,
} from './lib/cnxml-parser.js';
import { parseCnxmlFragment, serializeCnxmlFragment, CNXML_NS } from './lib/cnxml-dom.js';
// The figure-review sidecar is keyed on the ENGLISH image basename, but this
// file's only input is 03-translated/ — cnxml-inject's OUTPUT — where the src
// has already been swapped to the translated variant. Reusing inject's OWN
// reader (rather than writing a second one here) is deliberate: it guarantees
// the reverse lookup ranges over exactly the entry set the forward swap used,
// so the two sides cannot drift apart. Both files are MIT; no server/ edge.
import { loadImageBasenameMap } from './cnxml-inject.js';
import {
  parseArgs,
  BOOK_OPTION,
  CHAPTER_OPTION,
  MODULE_OPTION,
  requireBook,
} from './lib/parseArgs.js';
import {
  buildCrossModuleHref,
  escapeAttr,
  escapeHtml,
  processInlineContent,
  renderFootnotesSection,
  resolveCrossModuleHref,
  translateLatexText,
} from './lib/cnxml-elements.js';
import {
  convertMathMLToLatex,
  localizeNumbersInMathML,
  localizeMathMLText,
} from './lib/mathml-to-latex.js';
import { decodeEntities } from './lib/math-label-inventory.js';
import { buildModuleSections } from './lib/module-sections.js';
import { loadChapterTermEnglish } from './lib/term-english-map.js';
import { readSourceCnxml } from './lib/source-cnxml.js';
import { safeWrite, logBackup } from './lib/safeWrite.js';
// §C145 ② — shared with cnxml-inject.js's gate, so the two cannot drift.
import {
  findMarkerResidue,
  describeMarkerResidue,
  countPlaceholderMarkers,
} from './lib/marker-residue.js';
import {
  getBookRenderConfig,
  generateFallbackLabel,
  getExerciseSectionClasses,
} from './lib/book-rendering-config.js';
import { loadEmbedMapping, renderEmbedHtml } from './lib/embed-mapping.js';
import { snapshotModuleIds, reconcilePublishedRenames } from './lib/publication-reconcile.js';
import { slugMapFilename } from './lib/slug-map.js';
import {
  setImageMediaDirs,
  setTranslatedImageOriginals,
  imageSizeAttrs,
  inlineMediaSizeAttrs,
} from './lib/image-dimensions.js';
import { safeJoin } from './lib/safe-join.js';
import { findMixedScriptWords } from './lib/mixed-script.js';

// Matches editor/pipeline artifact files that must never live in or sync from
// the publication dir: safeWrite backups, manual `.pre-fix-*`, `.bak`, and any
// leftover atomic-write temp files. Used by the pre-render output sweep (#9).
function isPublicationArtifact(name) {
  return /\.backup\.|\.pre-fix-|\.bak$|\.tmp\.[0-9a-f]+$/.test(name);
}

// =====================================================================
// NOTE TYPE LABELS (loaded from book config)
// =====================================================================

// These are populated by loadBookConfig() in main()
let NOTE_TYPE_LABELS = {};
let TITLE_TRANSLATIONS = {};
let BOOK_CONFIG = null;
let EMBED_MAP = {};

/**
 * Get the display label for a note type.
 * Uses the book-specific config with fallback label generation.
 * @param {string} noteClass - The note's class attribute
 * @returns {string|null} The display label or null
 */
function getNoteTypeLabel(noteClass) {
  if (!noteClass) return null;
  // Try exact match first
  if (NOTE_TYPE_LABELS[noteClass]) {
    return NOTE_TYPE_LABELS[noteClass];
  }
  // Try partial match (for compound classes like "microbiology clinical-focus")
  for (const [key, label] of Object.entries(NOTE_TYPE_LABELS)) {
    if (key !== 'default' && noteClass.includes(key)) {
      return label;
    }
  }
  // Generate a readable fallback label for unknown note types
  // (e.g., 'clinical-focus' → 'Clinical Focus')
  // Skip fallback for 'default' — these are classless notes whose <title> already identifies them
  if (NOTE_TYPE_LABELS.default === null && noteClass !== 'default') {
    const label = generateFallbackLabel(noteClass);
    // Fail-loud here (not inside the shared generateFallbackLabel): a
    // fallback here specifically means an unmapped *note type*, and without
    // this warning a missing mapping is indistinguishable from a deliberate
    // English label (R5-3). generateFallbackLabel is also reused for
    // exercise-title fallbacks, where this note-type-specific message would
    // be misleading.
    console.warn(
      `cnxml-render: unmapped note type "${noteClass}" (book ${BOOK_SLUG}) → fell back to "${label}"`
    );
    return label;
  }
  return null;
}

function translateTitle(title) {
  const trimmed = title.trim();
  return TITLE_TRANSLATIONS[trimmed] || title;
}

// H3 item 1 (docs/decisions/2026-11-08-h3-four-form-rulings-chemistry.md): a
// para-title whose SOURCE title is one of these renders as the house value in
// TITLE_TRANSLATIONS, whatever the MT made of it. Keyed on the read-only source
// by para id, never on the translated text, which varies with the MT run (16
// forms of this heading in chemistry's September MT). Matched ignoring case and
// a trailing full stop, because OpenStax's source also writes "Check your
// Learning" and "Check Your Learning.". Only titles [USER] has ruled belong here.
const SOURCE_KEYED_TITLES = new Map([['check your learning', 'Check Your Learning']]);

/**
 * The house value for a para-title, looked up by its source title.
 * @param {string|undefined} sourceTitle - The para's title in the English source
 * @returns {string|null} The house value, or null when the source title is not source-keyed
 */
function sourceKeyedTitle(sourceTitle) {
  if (!sourceTitle) return null;
  const key = SOURCE_KEYED_TITLES.get(sourceTitle.trim().replace(/\.$/, '').toLowerCase());
  return (key && TITLE_TRANSLATIONS[key]) || null;
}

/**
 * Map each para id in a source CNXML document to the title that leads that para.
 * Reads only open tags and an immediately following `<title>`, so a para nested
 * in another element is found too. The attribute span is quote-aware (§C115).
 * @param {string} sourceCnxml - The module's English source CNXML
 * @returns {Map<string, string>} para id → leading title text
 */
function sourceParaTitles(sourceCnxml) {
  const titles = new Map();
  const pattern = new RegExp(`<para\\b(${TAG_ATTR_SPAN})>\\s*<title>([\\s\\S]*?)<\\/title>`, 'g');
  for (const m of sourceCnxml.matchAll(pattern)) {
    const { id } = parseAttributes(m[1]);
    if (id) titles.set(id, m[2]);
  }
  return titles;
}

// A CNXML <title> may contain inline markup (<emphasis>, <sub>, <sup>, <m:math>).
// The old /<title>([^<]+)<\/title>/ pattern used `[^<]+`, which stops at the first
// child tag, so it silently failed on such titles — the WS5 residual example
// corruption (title leaked as literal text, and the next plain-text para-title
// wrongly became the example <h4>). Match the LEADING <title>…</title>
// non-greedily so the inner markup is captured whole.
const LEADING_TITLE_RE = /^\s*<title>([\s\S]*?)<\/title>\s*/;
function matchLeadingTitle(content) {
  const m = content.match(LEADING_TITLE_RE);
  if (!m) return { title: null, rest: content };
  return { title: m[1], rest: content.replace(LEADING_TITLE_RE, '') };
}

// =====================================================================
// CONFIGURATION
// =====================================================================

const DEFAULT_BOOKS_DIR = 'books/efnafraedi-2e';
let BOOKS_DIR = DEFAULT_BOOKS_DIR;
let BOOK_SLUG = 'efnafraedi-2e';

// The reader site's host, for text a reader must be able to type (a printed
// PDF shows a link's text, not its href). Links themselves stay root-relative.
// The site has moved host before (efnafraedi.app → namsbokasafn.is).
const READER_SITE_HOST = 'namsbokasafn.is';

// Item 9/D3: active publication track for os-embed sidecar preference and
// the run's translated/fallback tally. Sticky module global, defaulting to
// 'mt-preview': renderCnxmlToHtml() only reassigns it when options.track is
// provided (see the `if (options.track)` guard below), and the CLI's main()
// sets it once from args.track at the top of the run. This is deliberate —
// main()'s six internal renderCnxmlToHtml call sites (per-module,
// end-of-chapter, summary, compiled exercises, answer key) all omit
// options.track and depend on that one CLI-set value persisting across all
// of them for the rest of the run. External in-process callers (e.g. the
// server's live-preview renderModule(), which is not part of a main() run
// and has no other opportunity to set the track once) MUST pass
// options.track explicitly on every call — the sticky global does not know
// which caller "owns" it. Non-gating by design — an EN fallback is counted
// and reported, never a failure (organic ships all-EN today).
let RENDER_TRACK = 'mt-preview';
const OS_EMBED_STATS = { translated: 0, fallback: 0, staleSidecar: 0 };
let BOOKS_DIR_TEST_OVERRIDE = null;

/**
 * Point the module's book-dir state at a test fixture tree, or restore it.
 * Unified seam (item 9 + item 10 reconciliation, post-#291 rebase):
 * `BOOKS_DIR_TEST_OVERRIDE` remains resolveOsEmbed's dedicated channel
 * (item 9 — `BOOKS_DIR_TEST_OVERRIDE || BOOKS_DIR`), while `BOOKS_DIR` itself
 * is also reassigned so every other consumer (translatedCnxmlPath,
 * extractAnswerKey, renderCnxmlToHtml's output-dir joins, etc. — item 10)
 * sees the fixture too. Falls back to DEFAULT_BOOKS_DIR on a falsy `dir` so
 * item 9's `_setBooksDirForTest(null)` afterEach restores a real path
 * instead of leaving BOOKS_DIR null for later path resolution.
 * @param {string|null} dir
 */
function _setBooksDirForTest(dir) {
  BOOKS_DIR_TEST_OVERRIDE = dir;
  BOOKS_DIR = dir || DEFAULT_BOOKS_DIR;
  // The reverse image map is per-book-dir and cached; a fixture tree that is
  // created, populated and pointed at inside one beforeEach would otherwise be
  // read against a map built for the previous tree.
  IMAGE_REVERSE_MAP = null;
  IMAGE_REVERSE_MAP_DIR = null;
  // H1: a fixture tree's media sizes its images; the default tree stays unsized
  // in tests, so goldens rendered from the real book do not depend on media/.
  if (dir) configureImageMediaDirs();
  else setImageMediaDirs([]);
}

/**
 * H1 (register §C201): the media dirs `<img width/height>` is read from, in
 * copyChapterImages' precedence, so the size comes from the published file.
 * B1b: and how a translated copy finds its original (the inverse of inject's swap),
 * read lazily through imageReverseMap, which is per book dir.
 */
function configureImageMediaDirs() {
  setImageMediaDirs(
    [path.join(BOOKS_DIR, '01-source', 'media'), path.join(BOOKS_DIR, 'media')].filter((d) =>
      fs.existsSync(d)
    )
  );
  setTranslatedImageOriginals((basename) => imageReverseMap().get(basename));
}
function _getOsEmbedStatsForTest() {
  return { ...OS_EMBED_STATS };
}
function _resetOsEmbedStatsForTest() {
  OS_EMBED_STATS.translated = 0;
  OS_EMBED_STATS.fallback = 0;
  OS_EMBED_STATS.staleSidecar = 0;
}

// =====================================================================
// HELPER FUNCTIONS
// =====================================================================

/**
 * Look up exercise content for an os-embed reference: the translated sidecar
 * for the active track when present (item 9/D3), else the EN source cache —
 * counted as a fallback, never a failure.
 *
 * Stale-sidecar guard (final review I2): a sidecar's `source_uid` pins it to
 * the EN exercise it was assembled from (exercise-assemble.js). If the EN
 * cache has since been re-fetched/re-numbered, the sidecar's translated text
 * no longer corresponds to the current source exercise — using it would
 * silently show mistranslated content under the right nickname. Detected
 * when BOTH `sidecar.source_uid` and `en.uid` are present and truthy and
 * they differ; the EN version is used instead, counted separately
 * (non-gating, same posture as a plain fallback). Reads EN first so the
 * comparison is available even on the translated-sidecar path — this is the
 * one extra read the guard costs; the single-loader (`readExercise`)
 * structure is otherwise unchanged.
 * Returns { stimulus, questions, solutionsPublic } or null if not cached.
 */
function resolveOsEmbed(nickname) {
  const base = BOOKS_DIR_TEST_OVERRIDE || BOOKS_DIR;
  const readExercise = (p) => {
    if (!p || !fs.existsSync(p)) return null;
    try {
      const exercise = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return {
        stimulus: exercise.stimulus_html || '',
        questions: (exercise.questions || []).map((q) => ({
          id: q.id,
          stem: q.stem_html || '',
          solutions: (q.collaborator_solutions || []).map((s) => s.content_html || ''),
        })),
        solutionsPublic: exercise.solutions_are_public || false,
        uid: exercise.uid || exercise.source_uid || null,
      };
    } catch {
      return null;
    }
  };

  const en = readExercise(safeJoin(path.join(base, '01-source', 'exercises'), `${nickname}.json`));
  const translated = readExercise(
    safeJoin(path.join(base, '03-translated', RENDER_TRACK, 'exercises'), `${nickname}.json`)
  );
  if (translated) {
    if (en && en.uid && translated.uid && translated.uid !== en.uid) {
      OS_EMBED_STATS.staleSidecar++;
      return en;
    }
    OS_EMBED_STATS.translated++;
    return translated;
  }
  if (en) OS_EMBED_STATS.fallback++;
  return en;
}

/**
 * Format chapter for use in directory paths.
 * @param {number|string} chapter - Chapter number or "appendices"
 * @returns {string} Formatted chapter string (e.g., "ch01", "appendices")
 */
function formatChapterDir(chapter) {
  if (chapter === 'appendices') {
    return 'appendices';
  }
  return `ch${String(chapter).padStart(2, '0')}`;
}

/**
 * Format chapter for use in output paths (without "ch" prefix).
 * @param {number|string} chapter - Chapter number or "appendices"
 * @returns {string} Formatted chapter string (e.g., "01", "appendices")
 */
function formatChapterOutput(chapter) {
  if (chapter === 'appendices') {
    return 'appendices';
  }
  return String(chapter).padStart(2, '0');
}

/**
 * Normalize an <image src=...> value to a vefur-absolute URL.
 *
 * Handles three input shapes:
 *   "../../media/foo.jpg"   — canonical CNXML form
 *   "foo.jpg" or "sub/x.jpg" — bare filename (occurs in some sources where
 *                              the path prefix was dropped, e.g. inside
 *                              commented-out solution blocks)
 *   "/…" or "http(s)://…"   — already absolute, returned unchanged
 */
function normalizeImageSrc(src, bookSlug, chapterStr) {
  if (!src) return src;
  if (/^(https?:)?\//.test(src)) return src;
  const basename = src.startsWith('../../media/')
    ? src.replace('../../media/', '')
    : src.includes('/')
      ? src.split('/').pop()
      : src;
  return `/content/${bookSlug}/chapters/${chapterStr}/images/media/${basename}`;
}

// The sidecar module is CommonJS (both tools/ and server/ consume it); this file is ESM.
const { readSidecar, effectiveState, COMPOSER_VERSION } = createRequire(import.meta.url)(
  './lib/figure-text-sidecar.cjs'
);

/**
 * outputName -> originalImage, i.e. the EXACT inverse of the swap
 * cnxml-inject's applyImageBasenameSwaps performed. Cached per book dir: this
 * is read once per BOOKS_DIR rather than once per figure. A change of book dir
 * invalidates it via the stored-dir check (main() reassigns BOOKS_DIR
 * directly); _setBooksDirForTest clears it outright, because a fixture tree can
 * be created and populated AFTER the dir is set but before the first render.
 */
let IMAGE_REVERSE_MAP = null;
let IMAGE_REVERSE_MAP_DIR = null;

function imageReverseMap() {
  if (IMAGE_REVERSE_MAP && IMAGE_REVERSE_MAP_DIR === BOOKS_DIR) return IMAGE_REVERSE_MAP;
  const map = new Map();
  for (const entry of loadImageBasenameMap(BOOKS_DIR)) {
    // outputName is unique per book (verified across every committed
    // image-mapping.json), so the inverse is well defined.
    map.set(entry.outputName, entry.originalImage);
  }
  IMAGE_REVERSE_MAP = map;
  IMAGE_REVERSE_MAP_DIR = BOOKS_DIR;
  return map;
}

/**
 * The basename a figure's sidecar is keyed on: always the ENGLISH one.
 *
 * 🔴 This function exists because the renderer's input is 03-translated/ —
 * cnxml-inject's output — while every other side of the seam keys on the
 * English name: listModuleFigures derives it from 02-structure/ (extracted
 * from 01-source), and applyApprovedFigureEdits writes
 * figure-text/<English basename>.is.json. Deriving the key straight from the
 * rendered src therefore asked for `<name>_IS.is.json` and matched a sidecar
 * on exactly ZERO translated figures — the badge could only ever appear on a
 * figure that had NO translated image at all, the precise inverse of the
 * intent.
 *
 * ⚠️ The `_IS` suffix is deliberately NOT written here. It is an enforceable
 * value owned by tools/generate-image-mapping.js's DEFAULT_SUFFIX and pinned
 * against the committed corpus by its own test; per CLAUDE.md it is read from
 * its owner, never restated. Inverting the mapping needs no knowledge of the
 * suffix at all, and stays correct if the suffix ever changes or if a future
 * entry renames an image by some other rule.
 *
 * A src with no mapping entry was never swapped, so its own basename already
 * IS the English one — that is the fallback, and it is what makes untranslated
 * figures (the large majority) behave exactly as before.
 *
 * @param {string} figSrc - image src as it appears in 03-translated CNXML
 * @returns {string} the English basename to look the sidecar up under
 */
function sidecarBasenameForSrc(figSrc) {
  const filename = figSrc.includes('/') ? figSrc.split('/').pop() : figSrc;
  return imageReverseMap().get(filename) || path.basename(figSrc, path.extname(figSrc));
}

const EMITTED_REVIEW_STATES = new Set(['mt-preview', 'flagged']);

/**
 * Attribute marking a figure whose Icelandic text is not yet approved.
 *
 * Only the states a READER needs warning about are emitted. 'approved' emits
 * nothing: a badge on finished work is noise, and an absent attribute is the
 * correct default for the ~1,100 figures that have no sidecar at all.
 *
 * @param {string} state - from effectiveState()
 * @returns {string} '' or ' data-figure-review="..."'
 */
function figureReviewAttr(state) {
  return EMITTED_REVIEW_STATES.has(state) ? ` data-figure-review="${state}"` : '';
}

/**
 * Build path to a translated CNXML file.
 *
 * Faithful is an overlay over the complete mt-preview baseline. When a faithful
 * module hasn't been reviewed yet, fall back to its mt-preview CNXML so chapter
 * rollups (Samantekt/Lykilhugtök/Lykilformúlur/Æfingar/Svarlykill) cover the
 * whole chapter instead of just the reviewed sections (#1). Per-module section
 * pages iterate the faithful module list directly, so they always hit a real
 * faithful file and never trigger this fallback — only rollup/chapter-wide reads
 * (driven by the union `allModules`) reach unreviewed modules.
 *
 * @param {string} track - Publication track (mt-preview, faithful, localized)
 * @param {string} chapterDir - Formatted chapter directory (e.g., "ch01", "appendices")
 * @param {string} moduleId - Module ID (e.g., "m68724")
 * @returns {string} Path to translated CNXML file
 */
function translatedCnxmlPath(track, chapterDir, moduleId) {
  const primary = path.join(BOOKS_DIR, '03-translated', track, chapterDir, `${moduleId}.cnxml`);
  if (track === 'faithful' && !fs.existsSync(primary)) {
    const fallback = path.join(
      BOOKS_DIR,
      '03-translated',
      'mt-preview',
      chapterDir,
      `${moduleId}.cnxml`
    );
    if (fs.existsSync(fallback)) return fallback;
  }
  return primary;
}

/**
 * Load equation text translation dictionary for a book.
 * Returns entries sorted longest-first for correct matching priority.
 * @param {string} book - Book name (e.g., 'efnafraedi')
 * @returns {Array<[string, string]>|null} Sorted [english, icelandic] pairs, or null
 */
function loadEquationTextDictionary(book) {
  const dictPath = path.join('books', book, 'glossary', 'equation-text.json');
  try {
    const data = JSON.parse(fs.readFileSync(dictPath, 'utf-8'));
    const entries = Object.entries(data.translations);
    // Sort longest-first to avoid partial matches (e.g., "mass of substance" before "mass")
    entries.sort((a, b) => b[0].length - a[0].length);
    return entries;
  } catch {
    return null;
  }
}

/**
 * Build a lookup of element ids that live in the book's appendices, each mapped
 * to its appendix letter + output basename. resolveCrossModuleHref consults it
 * to resolve a chapter→appendix cross-reference — which the chapter-scoped
 * `chapterIdToModule` can't see, because appendices render in a separate pass —
 * to the appendix landing URL (A1). Cheap: a handful of appendix modules,
 * scanned once per render. The letter formula (1→A) matches vefur's
 * `generate-toc.js`; keep the two in sync (shared contract).
 * @param {string} book - Book slug
 * @param {string} track - Publication track
 * @returns {{idMap: Map<string,{letter:string,basename:string}>, moduleLetters: Map<string,string>}}
 */
function buildAppendixIdMap(book, track) {
  const map = new Map();
  const moduleLetters = new Map();
  let appendixSections;
  try {
    appendixSections = buildModuleSections(book, 'appendices');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { idMap: map, moduleLetters }; // book has no appendices
    }
    throw err; // corrupt structure JSON / anything else: fail loud (R4-12)
  }
  for (const [moduleId, info] of Object.entries(appendixSections)) {
    if (moduleId.startsWith('_') || !info || info.section == null) continue;
    const n = parseInt(info.section, 10);
    if (!Number.isFinite(n) || n < 1 || n > 26) continue;
    const letter = String.fromCharCode(64 + n); // 1→A — matches vefur generate-toc.js
    moduleLetters.set(moduleId, letter);
    const basename = `appendices-${info.section}-${info.slug}`;
    let cnxmlPath = path.join(
      'books',
      book,
      '03-translated',
      track,
      'appendices',
      `${moduleId}.cnxml`
    );
    if (!fs.existsSync(cnxmlPath) && track === 'faithful') {
      cnxmlPath = path.join(
        'books',
        book,
        '03-translated',
        'mt-preview',
        'appendices',
        `${moduleId}.cnxml`
      );
    }
    if (!fs.existsSync(cnxmlPath)) continue;
    const cnxml = fs.readFileSync(cnxmlPath, 'utf-8');
    const idPattern = /\sid="([^"]+)"/g;
    let m;
    while ((m = idPattern.exec(cnxml)) !== null) {
      if (!map.has(m[1])) map.set(m[1], { letter, basename });
    }
  }
  return { idMap: map, moduleLetters };
}

/**
 * Roll back the files written during a render pass after a mid-pass failure.
 * For each file, restore its newest `.backup.<ts>` (the pre-overwrite copy
 * safeWrite made), or delete it if it was brand-new this pass (no backup).
 * Best-effort per file — a render must never destroy previously-published
 * pages on a partial failure (QA §0.2 / remediation Unit 0).
 * @param {string[]} writtenFiles - Absolute paths written this pass
 * @returns {{restored:number, deleted:number}}
 */
function rollbackWrittenFiles(writtenFiles) {
  let restored = 0;
  let deleted = 0;
  for (const f of writtenFiles) {
    try {
      const dir = path.dirname(f);
      const prefix = `${path.basename(f)}.backup.`;
      const backups = fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .filter((name) => name.startsWith(prefix))
            .sort() // ISO-ish timestamp suffix sorts chronologically
        : [];

      if (backups.length > 0) {
        // Restore the most recent backup (this pass's pre-overwrite copy)
        const newest = path.join(dir, backups[backups.length - 1]);
        fs.renameSync(newest, f); // restore + consume the backup atomically
        restored++;
      } else if (fs.existsSync(f)) {
        fs.unlinkSync(f);
        deleted++;
      }
    } catch {
      /* best-effort rollback */
    }
  }
  return { restored, deleted };
}

/**
 * §C145 ② — no bracket marker may reach an emitted HTML page.
 *
 * 🔴 A LITERAL `[[type:…]]` IN PUBLISHED HTML IS ALWAYS A DEFECT, AND UNTIL NOW
 * NOTHING ON THIS SIDE COULD SEE ONE. The inject-side gate is the first line;
 * this is the second, and it is the one that matters when inject is bypassed,
 * when a module's CNXML was committed past a red fidelity manifest, or when the
 * corruption is of a shape inject's gate did not yet know. ⑰'s
 * `[[term:tala Avogadros …` was committed on 2026-09-06 and rendered onto a
 * prepared reader page; verification found it eleven days later, and the
 * render's own `terms: 3/3 <dfn id> carry data-en` line reported success in the
 * same run, because its denominator shrinks with the loss.
 *
 * The predicate is shared with the inject gate (`tools/lib/marker-residue.js`),
 * opener-only, with the same case-sensitive `MATH:`/`MEDIA:` carve-out — so the
 * two gates cannot drift, and this one cannot refuse a placeholder shape the
 * pipeline maintains on purpose (`term-text.js` keeps `[[MATH:n]]` for
 * `flattenMarkersToText` to resolve).
 *
 * ⚠️ Measured 2026-09-17 over every tracked page under `books/*<!---->/05-publication/`:
 * ONE hit corpus-wide — `[[b:]]` on microbiology `5-4-thorungar.html`, a
 * withheld book. So this refuses nothing that renders today in either kept
 * book, and a microbiology ch05 re-render WILL refuse until that module is
 * re-injected. That is the gate working, not a regression.
 *
 * @param {string} html - the page about to be written
 * @param {string} outputPath - named in the error, so the refusal is actionable
 */
function assertNoMarkerResidueHtml(html, outputPath) {
  const residue = findMarkerResidue(html);
  if (residue.length) {
    throw new Error(
      `Marker residue in rendered HTML for ${path.basename(outputPath)}: ` +
        `${residue.length} marker(s) reached the page — readers would see it. ` +
        `Re-inject the module (and check its translation-errors.json entry) before publishing.` +
        `\n${describeMarkerResidue(residue)}`
    );
  }
}

/**
 * 🔴 §C145 ② PRE-FLIGHT — REFUSE BEFORE THE SWEEP, NOT AFTER. ORDERING IS THE
 * WHOLE POINT, AND GETTING IT WRONG COSTS READER PAGES.
 *
 * A full-chapter render `unlinkSync`s EVERY `.html` in the chapter directory —
 * and every `.backup.*` with it — before it renders anything. So at write time
 * there is no "previously published page" for a refused module to fall back to,
 * and `rollbackWrittenFiles` has no backup left to restore: it DELETES. A gate
 * that fired only at write time would therefore destroy a whole chapter's pages
 * to stop one bad module, and a refused ROLLUP would leave the directory empty.
 * ▶ **The repair must not cost more than the defect.** Reading the inputs first
 * costs nothing and refuses while the published tree is still intact.
 *
 * ⚠️ A `--module` run does NOT sweep (`if (!args.module)` guards it), so its
 * write-time refusal was always harmless — the previous page really does stay.
 * This protects the full-chapter path: the per-chapter loop's Step 4 and every
 * chapter-level publish route.
 *
 * ⚠️ One bad module refuses the WHOLE chapter render. That is deliberate and it
 * matches the inject gate, which aborts its whole `--chapter` batch: the
 * alternative is excluding the module from a sweep that deletes by directory
 * listing rather than by module id, which cannot be done safely.
 *
 * Measured 2026-09-17: 161 committed modules across both kept books, 0 refusals.
 *
 * @param {string[]} modules - module ids this render would publish
 * @param {string} track
 * @param {string} chapterDir
 */
function assertNoMarkerResidueInInputs(modules, track, chapterDir) {
  const offenders = [];
  for (const moduleId of modules) {
    let cnxml;
    try {
      cnxml = fs.readFileSync(translatedCnxmlPath(track, chapterDir, moduleId), 'utf-8');
    } catch {
      continue; // a missing input is the render loop's own error to report, not this gate's
    }
    const hits = findMarkerResidue(cnxml);
    if (hits.length) offenders.push({ moduleId, hits });
  }
  if (offenders.length === 0) return;
  const detail = offenders
    .map((o) => `  ${o.moduleId}:\n${describeMarkerResidue(o.hits, { max: 3 })}`)
    .join('\n');
  throw new Error(
    `Marker residue in the CNXML this render would publish — ${offenders.length} module(s). ` +
      `NOTHING was deleted or written. Re-inject the module(s) before rendering; if the inject ` +
      `refuses them too, that refusal is this same defect at its source.\n${detail}`
  );
}

/**
 * The ONE place this tool writes an HTML page. Every `write*` function funnels
 * here so a gate cannot be forgotten by an eighth writer; that property is
 * pinned by `tools/__tests__/marker-residue-render-gate.test.js`.
 *
 * This is the LAST line, not the first — `assertNoMarkerResidueInInputs` above
 * refuses before anything is deleted. This one catches residue the renderer
 * itself could introduce, and residue in a rollup assembled from several
 * modules. Its failure shapes:
 *  - a MODULE page throws into `main()`'s per-module `catch (moduleErr)`, which
 *    skips that module, names it and sets `process.exitCode = 1`. On a
 *    `--module` run its previously published page stays; on a full-chapter run
 *    the sweep has already removed it, which is exactly what the pre-flight
 *    exists to prevent reaching;
 *  - a ROLLUP page throws into the chapter-wide catch → `rollbackWrittenFiles`,
 *    which restores from this pass's backups where they exist and otherwise
 *    deletes.
 *
 * @param {string} outputPath
 * @param {string} html
 * @param {number|string} chapter - for the backup log line
 * @returns {string} outputPath
 */
function writeHtmlPage(outputPath, html, chapter) {
  assertNoMarkerResidueHtml(html, outputPath);
  const placeholders = countPlaceholderMarkers(html);
  if (placeholders.math || placeholders.media) {
    // Non-gating by design — the carve-out is shared with the inject gate — but
    // NOT silent: an unresolved positional placeholder on a published page is a
    // defect the gates deliberately do not refuse, so it must at least be said.
    console.error(
      `  ⚠️  ${path.basename(outputPath)}: ${placeholders.math} [[MATH:n]] and ` +
        `${placeholders.media} [[MEDIA:n]] placeholder(s) reached the page (not gated — see §C145)`
    );
  }
  // H4 (register §C201): a word mixing Latin and Cyrillic letters reads right
  // and is wrong (search misses it). Warn-only for now: the one known word sits
  // in the MT layers, which only a ruled HAND REPAIR may change.
  const mixed = findMixedScriptWords(html);
  if (mixed.length) {
    console.error(
      `  ⚠️  ${path.basename(outputPath)}: ${mixed.length} word(s) mix Latin and Cyrillic ` +
        `letters: ${[...new Set(mixed)].slice(0, 10).join(', ')} (not gated — see §C201 H4)`
    );
  }
  const backup = safeWrite(outputPath, html);
  if (backup) logBackup(BOOK_SLUG, chapter, 'render', outputPath, backup);
  return outputPath;
}

// Module sections are built dynamically from structure + segment files
// via buildModuleSections() — see tools/lib/module-sections.js

// =====================================================================
// ARGUMENT PARSING
// =====================================================================

function parseCliArgs(args) {
  return parseArgs(args, [
    BOOK_OPTION,
    CHAPTER_OPTION,
    MODULE_OPTION,
    { name: 'track', flags: ['--track'], type: 'string', default: 'mt-preview' },
    { name: 'lang', flags: ['--lang'], type: 'string', default: 'is' },
  ]);
}

function printHelp() {
  console.log(`
cnxml-render.js - Render CNXML to semantic HTML

Part of the Extract-Translate-Inject pipeline for OpenStax content translation.
Produces publication-ready HTML with preserved IDs and MathJax SVG equations.

Usage:
  node tools/cnxml-render.js --chapter <num> [--module <id>]
  node tools/cnxml-render.js --chapter appendices

Options:
  --chapter <num|appendices>  Chapter number or "appendices"
  --module <id>      Specific module ID (default: all in chapter)
  --track <name>     Publication track: mt-preview, faithful (default: mt-preview)
  --lang <code>      Output language code (default: is)
  --verbose          Show detailed progress
  -h, --help         Show this help

Input:
  03-translated/<track>/chNN/<module>.cnxml    Translated CNXML

Output:
  05-publication/<track>/chapters/NN/<section>.html    Publication HTML

Examples:
  node tools/cnxml-render.js --chapter 5
  node tools/cnxml-render.js --chapter 5 --module m68724 --track faithful
`);
}

// =====================================================================
// HTML DOCUMENT BUILDING
// =====================================================================

/**
 * Filter module sections, excluding intro (section '0') and metadata keys.
 * Key guard is placed first to avoid accessing info.section on _-prefixed metadata.
 * Tolerates a null/falsy `info` value (item 10/P0-3, m4): such an entry is
 * excluded rather than throwing on `info.section`, even though today's call
 * site only ever populates real section objects — defensive-only.
 * @param {Object} moduleSections - Object with section data
 * @returns {Array} Array of [key, info] entries after filtering
 */
function filterOutlineEntries(moduleSections) {
  return Object.entries(moduleSections).filter(
    // item 10/P0-3: tolerate a null info value (excluded, not thrown) — the
    // call site only populates section objects today; this is defense.
    ([key, info]) => !key.startsWith('_') && info && info.section !== '0'
  );
}

/**
 * Class-WORD match for class="unnumbered" (R4-2). Unlike a substring/exact-string
 * check, this correctly matches multi-class forms like class="column-header
 * unnumbered" and correctly rejects near-miss substrings like class="unnumbered-foo".
 * Every numbering pre-scan routes through scanBlocks() below, which applies this word-match uniformly (item 10/RV-3).
 * @param {string} attrs - raw attribute string of an opening tag
 * @returns {boolean}
 */
function hasUnnumberedClass(attrs) {
  const m = /class="([^"]*)"/.exec(attrs || '');
  return m ? m[1].split(/\s+/).includes('unnumbered') : false;
}

/**
 * Shared numbering/extraction pre-scan (item 10 / RV-3): find every <tagName …>
 * opening tag, capture its full attr string wherever the id sits (the old
 * per-pass regexes required id-first and silently missed organic's class-first
 * figures and physics' type=-first exercises), and flag class="unnumbered" via
 * the word-match. Flag, not filter: chapter-wide callers must keep registering
 * EVERY id in the link registry (addId) even when numbering skips it — a
 * filtering helper would silently break link resolution for skipped elements.
 * Id-less matches are dropped (numbering and the registry are both id-keyed).
 *
 * @param {string} cnxml
 * @param {string} tagName - element localName, e.g. 'figure'
 * @returns {{id: string, attrs: string, index: number, unnumbered: boolean}[]}
 */
function scanBlocks(cnxml, tagName) {
  const out = [];
  // §C115 — quote-aware: a raw `>` in an attribute would end the span early and
  // hand a truncated `attrs` string to the id/class reads below.
  const re = new RegExp(`<${tagName}\\b(${TAG_ATTR_SPAN})>`, 'g');
  let m;
  while ((m = re.exec(cnxml)) !== null) {
    const attrs = m[1];
    const idMatch = attrs.match(/id="([^"]+)"/);
    if (!idMatch) continue;
    out.push({ id: idMatch[1], attrs, index: m.index, unnumbered: hasUnnumberedClass(attrs) });
  }
  return out;
}

/**
 * Format a numbered-element label (table / figure / example / equation).
 * Normal chapters get "chapter.n"; appendix modules get a per-letter,
 * per-module-reset "LetterN" (R4-3 and its figure/example/equation siblings),
 * e.g. "B3". Falls back to "appendices.n" defensively if an appendix module
 * has no resolved letter (should not happen in practice).
 * @param {string|number} chapter
 * @param {string|null} letter
 * @param {number} counter
 * @returns {string}
 */
function formatElementNumber(chapter, letter, counter) {
  return chapter === 'appendices' && letter ? `${letter}${counter}` : `${chapter}.${counter}`;
}

/**
 * Build complete HTML document from CNXML.
 * @param {string} cnxml - CNXML content
 * @param {Object} options - Render options
 * @returns {Object} { html, pageData }
 */
function renderCnxmlToHtml(cnxml, options = {}) {
  const verbose = options.verbose || false;
  const lang = options.lang || 'is';
  const chapter = options.chapter;
  const moduleId = options.moduleId;

  // D6: honor a per-call book config so inline AND server renders resolve
  // per-book note labels instead of the module-global default. No-op for the
  // CLI path, which sets these globals in main() and passes no options.bookConfig.
  if (options.bookConfig) {
    BOOK_CONFIG = options.bookConfig;
    NOTE_TYPE_LABELS = options.bookConfig.noteTypeLabels || {};
    // The server path never runs main()'s loadBookConfig, so without this its
    // title map stayed empty and no house title could resolve there.
    TITLE_TRANSLATIONS = options.bookConfig.titleTranslations || {};
  }

  // D4: accept a caller-supplied map (test path, server preview path, future callers).
  // CLI path loads it in main() via loadEmbedMapping(BOOK_SLUG).
  // Server preview path (renderService.js) now loads it via loadEmbedMapping(book)
  // and passes it as options.embedMap, so the module global is never left empty
  // for a book that has a committed embed-mapping.json.
  if (options.embedMap) EMBED_MAP = options.embedMap;

  // Item 9/D3: honor a per-call publication track so resolveOsEmbed prefers
  // that track's translated exercise sidecar over the EN source cache.
  // Conditional by design: RENDER_TRACK is a sticky module global. main()'s
  // six internal renderCnxmlToHtml call sites (per-module, end-of-chapter,
  // summary, compiled exercises ×2, answer key) all omit options.track and
  // rely on the global main() set once from args.track at the top of the
  // CLI run — an unconditional reset here would stamp it back to the
  // 'mt-preview' default on the very first such internal call, silently
  // defeating --track faithful (or any non-default CLI track). Any new
  // in-process entry point (e.g. the server's live-preview renderModule())
  // MUST pass options.track explicitly on every call — it cannot rely on
  // this sticky default.
  if (options.track) RENDER_TRACK = options.track;

  // Parse CNXML
  const doc = parseCnxmlDocument(cnxml);
  const title = options.titleOverride || doc.title;

  // Pre-scan: collect all figure IDs and assign numbers (item 10/RV-3: shared
  // scanner — attrs-anywhere so class-first figures are found; unnumbered
  // figures no longer consume a slot).
  const figureNumbers = new Map();
  let figCounter = 0;
  for (const fig of scanBlocks(cnxml, 'figure')) {
    if (fig.unnumbered) continue;
    figCounter++;
    figureNumbers.set(fig.id, `${chapter}.${figCounter}`);
  }

  // Pre-scan: collect all table IDs and assign numbers. Skip class="unnumbered"
  // tables (R4-2) so they don't consume a slot in the shared counter.
  const tableNumbers = new Map();
  let tableCounter = 0;
  for (const tbl of scanBlocks(cnxml, 'table')) {
    if (tbl.unnumbered) continue;
    tableCounter++;
    tableNumbers.set(tbl.id, `${chapter}.${tableCounter}`);
  }

  // Pre-scan: collect numbered equation IDs (item 10/P0-2: word-match skip via
  // the shared scanner — multi-class forms like class="foo unnumbered" are now
  // skipped, closing the fragility E7 fixed for tables).
  const equationNumbers = new Map();
  let eqCounter = 0;
  for (const eq of scanBlocks(cnxml, 'equation')) {
    if (eq.unnumbered) continue;
    eqCounter++;
    equationNumbers.set(eq.id, `${chapter}.${eqCounter}`);
  }

  // Context for rendering
  const context = {
    chapter,
    bookSlug: BOOK_SLUG,
    embedMap: EMBED_MAP,
    moduleId,
    // THIS module's id → English map, for data-en on <dfn> (tools/lib/term-english-map.js).
    // 🔴 Supplied by the CALLER, never loaded here: BOOKS_DIR is a bare relative
    // literal set only in main(), and renderService.js calls this in-process with
    // cwd=server/, where 'books/…' resolves to server/books/… and misses for every
    // book. Same reason options.embedMap exists — see its comment above.
    termEnglish: options.termEnglish || null,
    // THIS module's English source (01-source), for source-keyed para-titles (H3
    // item 1). Supplied by the caller for the same reason as termEnglish; absent →
    // every para-title renders as translated, as before.
    sourceParaTitles: options.sourceCnxml ? sourceParaTitles(options.sourceCnxml) : null,
    equations: [],
    terms: {},
    figures: [],
    figureNumbers, // Map of figure ID -> "Chapter.Number" (this module only)
    tableNumbers, // Map of table ID -> "Chapter.Number" (this module only)
    equationNumbers, // Map of equation ID -> "Chapter.Number" (this module only)
    chapterFigureNumbers: options.chapterFigureNumbers || figureNumbers, // chapter-wide
    chapterTableNumbers: options.chapterTableNumbers || tableNumbers, // chapter-wide
    chapterEquationNumbers: options.chapterEquationNumbers || equationNumbers, // chapter-wide
    chapterExampleNumbers: options.chapterExampleNumbers || new Map(), // chapter-wide
    chapterExerciseNumbers: options.chapterExerciseNumbers || new Map(), // chapter-wide
    chapterSectionTitles: options.chapterSectionTitles || new Map(), // section ID -> title
    chapterIdToModule: options.chapterIdToModule || new Map(), // elementId -> moduleId[]
    appendixIdMap: options.appendixIdMap || new Map(), // appendix elementId -> { letter, basename } (A1)
    appendixModuleLetters: options.appendixModuleLetters || new Map(), // appendix moduleId -> letter (piece 2)
    relocatedIds: options.relocatedIds || new Map(), // elementId -> compiled-page basename (#3)
    currentPageBasename: options.currentPageBasename || null, // set when rendering a compiled page (#3)
    moduleSections: options.moduleSections || {}, // for cross-module href resolution
    crossModuleSections: options.crossModuleSections || null, // fallback used by answer-key etc.
    verbose, // propagate verbose flag for link warnings
    equationTextDictionary: options.equationTextDictionary || null, // equation text translations
    excludeSections: options.excludeSections !== false, // Allow disabling section exclusion
    includeSolutions: options.includeSolutions || false, // Only show solutions on answer key pages
    figureCounter: 0,
    footnoteCounter: 0,
    exampleCounter: 0,
    equationCounter: 0,
    exerciseCounter: 0, // Add exercise counter
    undispatchedBlocks: [], // Loud seam: block elements no dispatch map handled
  };

  // Render content
  const contentHtml = renderContent(doc.rawContent, context, verbose);

  // Get section info from dynamically built module sections
  const moduleSections = options.moduleSections || {};
  const sectionInfo = moduleSections[moduleId] || { section: '0', titleEn: title };
  // Appendices have no section number (vefur zeroes it — its contentLoader
  // says "Appendices don't have section numbers"): emit "" so the <title> is
  // the clean title and page-data `section` is empty, not the raw "appendices.N".
  const sectionNumber = chapter === 'appendices' ? '' : `${chapter}.${sectionInfo.section}`;

  // Build page data
  const pageData = {
    moduleId,
    chapter,
    section: sectionNumber,
    title,
    equations: context.equations,
    terms: context.terms,
    // Learning objectives as structured data (same source as the rendered
    // .learning-objectives block). Lets vefur drive objective tracking without
    // scraping HTML; empty array when the module declares no abstract.
    objectives: (doc.metadata.abstract && doc.metadata.abstract.items) || [],
    _renderStats: context.renderStats || { equations: 0, success: 0, failures: [] },
  };

  // Build chapter outline for intro pages (not end-of-chapter sections)
  const isIntro =
    (sectionInfo.section === '0' || doc.documentClass === 'introduction') &&
    !options.isEndOfChapter;
  let chapterOutline = null;
  if (isIntro && moduleSections) {
    chapterOutline = filterOutlineEntries(moduleSections)
      .sort((a, b) => Number(a[1].section) - Number(b[1].section))
      .map(([, info]) => {
        const section = `${chapter}.${info.section}`;
        // Absolute reader URL (e.g. /efnafraedi-2e/kafli/01/1-1-foo/), built
        // through the same helper as cross-module xrefs. Relative hrefs broke
        // here because the intro page is served at a trailing-slash URL
        // (trailingSlash='always' in vefur), making sections resolve as
        // subpages of the intro instead of siblings.
        const basename = `${section.replace('.', '-')}-${info.slug}`;
        return {
          section,
          title: info.titleIs || info.titleEn,
          slug: info.slug,
          href: buildCrossModuleHref(`${basename}.html`, null, context),
        };
      });

    // Add translated chapter title to page data
    if (moduleSections._chapterTitle) {
      pageData.chapterTitle = moduleSections._chapterTitle;
    }
  }

  // H2 (register §C201): an introduction's abstract is the chapter's outline,
  // not learning objectives. Readers were offered section titles to tick off
  // as objectives, and ch01's outline carried OpenStax's PDF test module. The
  // outline is emitted from the real sections (the nav below, which holds no
  // test module) under its own key, and the abstract is not rendered as
  // "Námsmarkmið". A test pins that no introduction carries objectives.
  // Gated on a real outline, not on isIntro alone: a module rendered without
  // section info defaults to section '0', and its objectives must stay.
  const outlineReplacesAbstract = Boolean(isIntro && chapterOutline && chapterOutline.length > 0);
  if (outlineReplacesAbstract) {
    pageData.objectives = [];
    pageData.chapterOutline = chapterOutline.map(({ section, title: t, href }) => ({
      section,
      title: t,
      href,
    }));
  }

  // Build HTML document
  const html = buildHtmlDocument({
    title,
    lang,
    content: contentHtml,
    pageData,
    sectionNumber,
    isIntro,
    abstract: outlineReplacesAbstract ? null : doc.metadata.abstract,
    context, // Pass context for footnotes rendering
    chapterOutline,
  });

  return { html, pageData, undispatchedBlocks: context.undispatchedBlocks };
}

/**
 * Escape a JSON string for safe embedding inside a <script> block.
 *
 * The page-data JSON carries translated titles/terms; a value containing
 * "</script>" (or any "<") would otherwise close the
 * <script type="application/json"> element early and inject markup into the
 * published page. Escaping "<" as "<" keeps the JSON valid and inert.
 */
function escapeJsonForScript(jsonStr) {
  return jsonStr.replace(/</g, '\\u003c');
}

/**
 * Build complete HTML document.
 */
function buildHtmlDocument(options) {
  const {
    title,
    lang,
    content,
    pageData,
    sectionNumber,
    isIntro,
    abstract,
    context,
    chapterOutline,
  } = options;

  const lines = [];

  lines.push('<!DOCTYPE html>');
  lines.push(`<html lang="${lang}">`);
  lines.push('<head>');
  lines.push('  <meta charset="UTF-8">');
  lines.push('  <meta name="viewport" content="width=device-width, initial-scale=1.0">');
  lines.push(`  <title>${escapeHtml(sectionNumber ? `${sectionNumber} ${title}` : title)}</title>`);
  lines.push('  <link rel="stylesheet" href="/styles/content.css">');
  lines.push('</head>');
  lines.push('<body>');

  // Article wrapper
  lines.push(
    `  <article class="cnx-module${isIntro ? ' introduction' : ''}" data-module-id="${escapeAttr(pageData.moduleId)}">`
  );

  // Header with title and learning objectives
  lines.push('    <header>');
  lines.push(`      <h1 id="title">${escapeHtml(title)}</h1>`);

  // Learning objectives (from abstract). An introduction with an outline passes
  // no abstract: there it is the chapter outline, which the nav shows (H2).
  if (abstract && abstract.items && abstract.items.length > 0) {
    lines.push('      <div class="learning-objectives">');
    lines.push('        <h2>Námsmarkmið</h2>');
    if (abstract.intro) {
      lines.push(`        <p>${escapeHtml(abstract.intro)}</p>`);
    }
    lines.push('        <ul>');
    for (const item of abstract.items) {
      lines.push(`          <li>${escapeHtml(item)}</li>`);
    }
    lines.push('        </ul>');
    lines.push('      </div>');
  }

  lines.push('    </header>');

  // Main content — for intro pages, insert chapter outline after splash figure
  lines.push('    <main>');
  if (isIntro && chapterOutline && chapterOutline.length > 0) {
    // Insert chapter outline after the first </figure> (the splash image)
    const figureEndIdx = content.indexOf('</figure>');
    if (figureEndIdx !== -1) {
      const insertPos = figureEndIdx + '</figure>'.length;
      const beforeOutline = content.slice(0, insertPos);
      const afterOutline = content.slice(insertPos);

      lines.push(beforeOutline);
      lines.push('      <nav class="chapter-outline">');
      lines.push('        <h2>Yfirlit kafla</h2>');
      lines.push('        <ul>');
      for (const item of chapterOutline) {
        lines.push(
          `          <li><a href="${item.href}">${item.section} ${escapeHtml(item.title)}</a></li>`
        );
      }
      lines.push('        </ul>');
      lines.push('      </nav>');
      lines.push(afterOutline);
    } else {
      // No splash figure found — put outline before all content
      lines.push('      <nav class="chapter-outline">');
      lines.push('        <h2>Yfirlit kafla</h2>');
      lines.push('        <ul>');
      for (const item of chapterOutline) {
        lines.push(
          `          <li><a href="${item.href}">${item.section} ${escapeHtml(item.title)}</a></li>`
        );
      }
      lines.push('        </ul>');
      lines.push('      </nav>');
      lines.push(content);
    }
  } else {
    lines.push(content);
  }
  lines.push('    </main>');

  // Footnotes section (if any)
  if (context && context.footnotes && context.footnotes.length > 0) {
    lines.push(renderFootnotesSection(context));
  }

  lines.push('  </article>');

  // Page data script (strip internal fields prefixed with _)
  const publicPageData = Object.fromEntries(
    Object.entries(pageData).filter(([key]) => !key.startsWith('_'))
  );
  lines.push(`  <script type="application/json" id="page-data">`);
  lines.push(escapeJsonForScript(JSON.stringify(publicPageData, null, 2)));
  lines.push('  </script>');

  lines.push('</body>');
  lines.push('</html>');

  return lines.join('\n');
}

// =====================================================================
// CONTENT RENDERING
// =====================================================================

/**
 * Render CNXML content to HTML.
 * Preserves document order by interleaving sections and top-level content.
 */
function renderContent(content, context, _verbose) {
  const lines = renderChildrenInDocumentOrder(content, context, {
    excludeSections: context.excludeSections,
    sectionLevel: 2,
  });

  // Process glossary (always at end)
  const glossaryMatch = content.match(/<glossary>([\s\S]*?)<\/glossary>/);
  if (glossaryMatch) {
    lines.push(renderGlossary(glossaryMatch[1], context));
  }

  return lines.join('\n');
}

/**
 * Render the direct children of a content block (sections + loose elements)
 * in document order. Returns one rendered HTML string per child.
 *
 * Shared by renderContent (top-level content) and renderSection (nested
 * sections), so both preserve document order the same way.
 */
function renderChildrenInDocumentOrder(content, context, { excludeSections, sectionLevel }) {
  // Sections to exclude from main content (they have their own pages)
  // Loaded from book config — varies by book (e.g., Biology uses multiple-choice, critical-thinking)
  let EXCLUDED_SECTION_CLASSES = BOOK_CONFIG
    ? [...BOOK_CONFIG.excludedSectionClasses]
    : ['summary', 'key-equations', 'exercises'];

  // If sectionExercises is 'both', keep section-exercises inline (don't exclude them)
  if (BOOK_CONFIG && BOOK_CONFIG.sectionExercises === 'both') {
    EXCLUDED_SECTION_CLASSES = EXCLUDED_SECTION_CLASSES.filter(
      (cls) => cls !== 'section-exercises'
    );
  }

  const sectionHandler = (section, ctx) => {
    const sectionClass = section.attributes.class || '';
    // Only exclude sections if excludeSections flag is true (default).
    // When rendering standalone sections, excludeSections is false.
    const shouldExclude =
      excludeSections && EXCLUDED_SECTION_CLASSES.some((cls) => sectionClass.includes(cls));
    if (shouldExclude) return '';
    return renderSection(section, ctx, sectionLevel);
  };

  // Direct-children DOM walk (Track C leaf-seam promoted to section level).
  // The corpus vocabulary of direct <content>/<section> children is closed
  // (11 block tags; title/label are consumed by renderSection; comments are
  // skipped by the walk); anything else lands in the loud seam. No hoistTags
  // option → default hoist-all, matching the old strip cascade where every
  // block type was pulled out of a top-level <para> and rendered after it.
  try {
    return renderBlockChildrenInOrder(content, context, {
      section: sectionHandler,
      figure: renderFigure,
      note: renderNote,
      quote: renderQuote,
      example: renderExample,
      exercise: renderExercise,
      table: renderTable,
      media: renderMedia,
      list: renderList,
      equation: renderEquation,
      para: renderPara,
    });
  } catch (err) {
    // xmldom 0.9 throws ParseError on malformed XML. Fail loud with module
    // identity; the CLI loop converts this to a per-module skip + exit 1.
    throw new Error(
      `CNXML parse failed for module ${context.moduleId || '(unknown)'}: ${err.message}`
    );
  }
}

/**
 * Render a section element.
 */
function renderSection(section, context, level) {
  const lines = [];
  const id = section.id || null;
  const className = section.attributes.class || null;

  lines.push(
    `<section${id ? ` id="${escapeAttr(id)}"` : ''}${className ? ` class="${escapeAttr(className)}"` : ''}>`
  );

  // Extract and render title. [\s\S]*? (not [^<]+) so a section <title> carrying
  // inline markup (<sub>/<em>/math) is captured whole and not leaked — same bug
  // class fixed for examples via matchLeadingTitle. h-level already renders markup
  // via processInlineContent, so this is output-neutral for plain titles.
  const titleMatch = section.content.match(/<title>([\s\S]*?)<\/title>/);
  if (titleMatch) {
    lines.push(`  <h${level}>${processInlineContent(titleMatch[1], context)}</h${level}>`);
  }

  // Remove title from content
  const contentWithoutTitle = section.content.replace(/<title>[\s\S]*?<\/title>/, '');

  // Render children (loose content + nested subsections) in document order.
  // excludeSections:false preserves the prior behaviour of rendering all nested
  // subsections; sectionLevel deepens the heading for nested sections (capped at 6).
  lines.push(
    ...renderChildrenInDocumentOrder(contentWithoutTitle, context, {
      excludeSections: false,
      sectionLevel: Math.min(level + 1, 6),
    })
  );

  lines.push('</section>');
  return lines.join('\n');
}

/**
 * Render a paragraph.
 */
function renderPara(para, context) {
  const id = para.id || null;
  const processedContent = processInlineContent(para.content, context);
  return `<p${id ? ` id="${escapeAttr(id)}"` : ''}>${processedContent}</p>`;
}

/**
 * Render a figure.
 */
function renderFigure(figure, context) {
  const id = figure.id || null;

  const lines = [];
  const className = figure.attributes.class || null;

  // Get figure number from chapter-wide map for data attribute
  const compositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
  const figNum =
    id && context.chapterFigureNumbers
      ? context.chapterFigureNumbers.get(compositeKey) || context.chapterFigureNumbers.get(id)
      : null;

  // Figure review state for the badge. Read BEFORE the attrs array is built, because
  // the <figure> open tag is pushed below and the image src is not parsed until later.
  let reviewAttr = '';
  const figImage = figure.content.match(new RegExp(`<image(${TAG_ATTR_SPAN})/?>`));
  if (figImage) {
    const figSrc = parseAttributes(figImage[1]).src || '';
    if (figSrc) {
      // NOT path.basename(figSrc): this src is POST-inject and may already
      // carry the translated variant's name. See sidecarBasenameForSrc.
      const figBasename = sidecarBasenameForSrc(figSrc);
      // BOOKS_DIR is already `books/<slug>` — there is no books-root variable here.
      const sidecar = readSidecar(BOOKS_DIR, figBasename);
      // A figure with NO sidecar has no translated version at all — it is the
      // plain English OpenStax figure, and there is nothing to badge.
      // effectiveState(null, ...) maps to 'mt-preview', which is the right
      // answer for a figure that HAS a sidecar and no approval yet, but
      // conflating "no sidecar" with "unapproved sidecar" here would badge
      // every one of the ~1,500 untranslated figures in the corpus.
      if (sidecar) {
        reviewAttr = figureReviewAttr(
          effectiveState(sidecar, sidecar.blocks || {}, COMPOSER_VERSION)
        );
      }
    }
  }

  // Build attributes array (like exercise pattern)
  const attrs = [];
  if (id) attrs.push(`id="${escapeAttr(id)}"`);
  if (className) attrs.push(`class="${escapeAttr(className)}"`);
  if (figNum) attrs.push(`data-figure-number="${figNum}"`);
  if (reviewAttr) attrs.push(reviewAttr.trim());

  lines.push(`<figure ${attrs.join(' ')}>`);

  // §C155 — the figure's own <title>, above the image.
  //
  // Nothing rendered this, so the text reached readers IN NO LANGUAGE — not an
  // English leak, a loss (verified on organic ch06/m00081: `MECHANISM` absent from
  // the rendered HTML). 75 figures carry one; 61 of organic's 69 are the single word
  // `MECHANISM`, OpenStax's mechanism-box heading.
  //
  // ⚠️ A BARE <h4>, MATCHING renderNote's TITLE, BECAUSE CLASS NAMES ARE A CROSS-REPO
  // CONTRACT. vefur's content.css styles `figcaption`, `.figure-label` and
  // `.note-type` and has no `.figure-title`, so a new class here would render
  // unstyled until a coordinated vefur change shipped (CLAUDE.md § Cross-repo CSS
  // contract). An <h4> is styled by the existing heading rules on arrival.
  //
  // 🔴 firstDirectChildTitle, not a bare /<title>…<\/title>/: depth-blind matching
  // would render a nested <subfigure>'s title as the figure's own. processInlineContent
  // because a title may carry <emphasis>/<sub>/<sup> — the same treatment the caption
  // below gets, and the reason renderNote stopped using `[^<]+` for its own title.
  const figTitle = firstDirectChildTitle(figure.content);
  if (figTitle && figTitle.inner.trim()) {
    lines.push(`  <h4>${processInlineContent(figTitle.inner, context)}</h4>`);
  }

  // Extract media/image
  // §C115 — quote-aware. THIS IS THE READER-VISIBLE ONE: `mediaAttrs.alt` below
  // becomes the published `<img alt>`, so a truncated open tag here publishes
  // `alt=""` — which tells a screen reader "decorative, skip" and is WORSE than
  // leaving the English text in place.
  const mediaMatch = figure.content.match(
    new RegExp(`<media(${TAG_ATTR_SPAN})>([\\s\\S]*?)<\\/media>`)
  );
  if (mediaMatch) {
    const mediaAttrs = parseAttributes(mediaMatch[1]);
    const mediaContent = mediaMatch[2];

    // D4: render <iframe> embeds (PhET/YouTube) as resolved responsive iframes
    const iframeMatch = mediaContent.match(/<iframe([^>]*)\/?>/);
    if (iframeMatch) {
      const a = parseAttributes(iframeMatch[1]);
      lines.push(
        renderEmbedHtml({
          embedSrc: a.src || '',
          width: a.width || '',
          height: a.height || '',
          title: (mediaAttrs.alt || '').replace(/[_-]+/g, ' '),
          embedMap: context.embedMap || EMBED_MAP,
        })
      );
    } else {
      const imageMatch = mediaContent.match(/<image([^>]*)\/?>(?:<\/image>)?/);
      if (imageMatch) {
        const imageAttrs = parseAttributes(imageMatch[1]);
        const src = imageAttrs.src || '';
        // Use absolute path for vefur content serving
        const chapterStr = formatChapterOutput(context.chapter);
        const normalizedSrc = normalizeImageSrc(src, BOOK_SLUG, chapterStr);
        const alt = mediaAttrs.alt || '';

        // Decode-then-escape at the serialize→escapeAttr seam: the depth-aware
        // walk hands renderers a re-serialized node, so `alt` arrives already
        // entity-encoded (e.g. `&gt;`). escapeAttr alone would re-encode the `&`
        // → `&amp;gt;` (double-encode). decodeEntities is idempotent on values
        // with no entities, so byte-identical for plain alt text. (P0-1 C1/C2)
        lines.push(
          `  <img src="${escapeAttr(normalizedSrc)}" alt="${escapeAttr(decodeEntities(alt))}"${imageSizeAttrs(normalizedSrc)} loading="lazy">`
        );
      }
    }
  }

  // Extract caption
  const captionMatch = figure.content.match(/<caption>([\s\S]*?)<\/caption>/);
  if (captionMatch) {
    const captionContent = processInlineContent(captionMatch[1], context);
    // Add figure number if available (composite key for cross-module uniqueness)
    const capCompositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
    const figNum =
      id && context.chapterFigureNumbers
        ? context.chapterFigureNumbers.get(capCompositeKey) || context.chapterFigureNumbers.get(id)
        : null;
    if (figNum) {
      lines.push(
        `  <figcaption><span class="figure-label">Mynd ${figNum}</span> ${captionContent}</figcaption>`
      );
    } else {
      lines.push(`  <figcaption>${captionContent}</figcaption>`);
    }
  }

  lines.push('</figure>');
  return lines.join('\n');
}

/**
 * Render a standalone media element (not inside a figure).
 * Produces a simple img wrapped in a div.
 */
function renderMedia(media, context) {
  const id = media.id || null;
  const className = media.attributes.class || null;
  const alt = media.attributes.alt || '';

  // D4: render <iframe> embeds (PhET/YouTube) as resolved responsive iframes
  const iframeMatch = media.content.match(/<iframe([^>]*)\/?>/);
  if (iframeMatch) {
    const a = parseAttributes(iframeMatch[1]);
    return renderEmbedHtml({
      embedSrc: a.src || '',
      width: a.width || '',
      height: a.height || '',
      title: alt.replace(/[_-]+/g, ' '),
      embedMap: context.embedMap || EMBED_MAP,
    });
  }

  // Extract image src from content
  const imageMatch = media.content.match(/<image([^>]*)\/?>(?:<\/image>)?/);
  let normalizedSrc = '';
  if (imageMatch) {
    const imageAttrs = parseAttributes(imageMatch[1]);
    const src = imageAttrs.src || '';
    const chapterStr = formatChapterOutput(context.chapter);
    normalizedSrc = normalizeImageSrc(src, BOOK_SLUG, chapterStr);
  }

  const classValue = className ? `media-inline ${className}` : 'media-inline';
  // B1b/B1c: a standalone media takes OpenStax's width when it is a translated copy or an
  // untranslated raster (image-dimensions.js).
  return `<div${id ? ` id="${escapeAttr(id)}"` : ''} class="${escapeAttr(classValue)}">\n  <img src="${escapeAttr(normalizedSrc)}" alt="${escapeAttr(alt)}"${inlineMediaSizeAttrs(normalizedSrc, className)} loading="lazy">\n</div>`;
}

/**
 * Render a note.
 * Renders paragraphs and figures in document order to preserve content flow.
 */
/**
 * Render a container's block children in document order via a DOM walk
 * (Track C leaf-seam). Replaces fragile global string-position sorting: walks
 * the parsed CNXML in source order and dispatches each block element to the
 * caller-supplied renderer, so ordering is correct by construction (no
 * `indexOf` collapse for id-less elements, no `id="X"`/`target-id="X"` collision).
 *
 * HTML emission stays in the existing string renderers — only traversal/ordering
 * moves to DOM. A block nested inside a <para> is HOISTED: renderPara drops its
 * block children, so the walk descends into paras and emits their nested
 * list/figure/media after the para (preserving prior behavior). Figures/lists/
 * media are leaves here — their own renderers handle their internals.
 *
 * A block nested inside a <para> is HOISTED out and rendered after the para
 * (renderPara does not strip block children, so they would otherwise leak as raw
 * CNXML). Which child types hoist is configurable via `options.hoistTags`:
 * notes hoist every block; examples hoist only <list> (their figures/equations
 * render inline via renderPara). Children NOT hoisted stay inside the para.
 *
 * @param {string} content - CNXML fragment (a container's inner content)
 * @param {object} context - Render context passed through to each renderer
 * @param {Record<string, function(object, object): string>} dispatch
 *   Map of block localName → renderer(elementObject, context) → HTML string.
 * @param {object} [options]
 * @param {string[]} [options.hoistTags] - localNames to hoist out of a <para>
 *   and render after it. Defaults to every key in `dispatch`.
 * @returns {string[]} Rendered HTML strings, one per emitted block, in order
 */
// Tags that legitimately appear as element children inside a container but are
// handled outside the block seam (container metadata) or are inline content that
// flows within text — NOT silently-dropped block content. Excluded from the
// loud-seam record so the diagnostic carries signal (a real undispatched block
// like <equation>/<table>/<figure>) not noise.
//
// Derived from the canonical HANDLED_INLINE (tools/lib/handled-tags.js) so the
// probe and renderer cannot silently disagree on what counts as inline (D2).
// Deliberate deltas, membership frozen by handled-tags-shared.test.js:
//   − 'space': a bare <space/> at the block seam has always been recorded;
//     kept out to preserve behavior exactly.
//   + title/label/caption/meta: container metadata handled by each container's
//     own renderer, not the block dispatch.
const LOUD_SEAM_IGNORE = new Set(
  [...HANDLED_INLINE].filter((t) => t !== 'space').concat(['title', 'label', 'caption', 'meta'])
);

// Tags allowed to remain inline inside a <list><item> body after renderItemBody
// extracts its block children — a narrower question than HANDLED_INLINE, hence
// a deliberate superset of LOUD_SEAM_IGNORE, not a canonical classification.
//
// ⚠️ 'span' IS NOW REDUNDANT HERE and is KEPT ON PURPOSE. §C118 ⑬ added it to
// HANDLED_INLINE, so it already arrives via LOUD_SEAM_IGNORE (the union dedups —
// size is still 16). It stays spelled out because this set answers its own
// question: should HANDLED_INLINE ever lose 'span', a <span> must still be
// allowed inline in a list item, and deleting it here would silently couple that
// to the canonical set. Removing it is behaviour-neutral TODAY and not later.
const ITEM_INLINE_OK = new Set([...LOUD_SEAM_IGNORE, 'para', 'space', 'image', 'span']);

function renderBlockChildrenInOrder(content, context, dispatch, options = {}) {
  const out = [];
  const { root } = parseCnxmlFragment(content);
  const hoistTags = options.hoistTags || Object.keys(dispatch);

  // Process one block element: render it via its dispatcher. For a <para>, first
  // detach the block children flagged for hoisting (so renderPara does not emit
  // them as raw CNXML), then render those after the para, in source order. Other
  // block types are leaves: their own renderers emit their descendants.
  const processBlock = (node) => {
    const name = node.localName;
    if (!dispatch[name]) {
      // Loud seam: record (don't silently drop) a block element no dispatcher
      // handles, so a future dispatch-map gap is visible instead of a silent
      // content loss. Output is unchanged — the element is still not emitted.
      if (!LOUD_SEAM_IGNORE.has(name) && context.undispatchedBlocks) {
        context.undispatchedBlocks.push({
          tag: name,
          id: (node.getAttribute && node.getAttribute('id')) || null,
        });
      }
      return;
    }

    if (name === 'para') {
      const hoisted = Array.from(node.childNodes).filter(
        (c) => c.nodeType === 1 && hoistTags.includes(c.localName)
      );
      for (const child of hoisted) node.removeChild(child);
      const obj = extractElements(serializeCnxmlFragment(node), 'para')[0];
      if (obj) {
        const html = dispatch.para(obj, context);
        if (html) out.push(html);
      }
      for (const child of hoisted) processBlock(child);
      return;
    }

    // extractNestedElements cannot match a self-closing element (the serializer
    // emits <tag/> for empty nodes); extractElements handles that form. The
    // fallback only fires when the nested-aware scan found nothing, i.e. the
    // element is empty — so extractElements' same-tag truncation cannot bite.
    const serialized = serializeCnxmlFragment(node);
    const obj = extractNestedElements(serialized, name)[0] || extractElements(serialized, name)[0];
    if (obj) {
      const html = dispatch[name](obj, context);
      if (html) out.push(html);
    }
  };

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 1) processBlock(child);
  }
  return out;
}

/**
 * §C160 — give each bare top-level `<m:math>` in a note body its own `<para>`.
 *
 * Chemistry ch04's "Svar:" answer notes (m68709, m68710) hold their answer as bare math
 * separated by `<newline/>`, with no `<para>`: 4 notes, 6 equations. `math` is inline
 * content, so `renderBlockChildrenInOrder` — which dispatches block children and whose
 * loud seam deliberately ignores inline tags — dropped every one of them, silently, and
 * the page showed an empty answer box. Wrapping here renders each through `renderPara`
 * as its own line, which is the source's layout; the `<newline/>` that separated them
 * would otherwise be an undispatched block, so a separator that follows bare math goes.
 *
 * A render-time wrap, never a content change: the CNXML on disk is untouched. A note
 * with no bare math is returned unchanged, byte for byte.
 * @param {string} content note body without its <title>
 * @returns {string}
 */
function wrapBareMathInParas(content) {
  if (!/<m:math\b/.test(content)) return content;
  const { doc, root } = parseCnxmlFragment(content);
  let wrapped = false;
  let lastWasBareMath = false;
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType !== 1) continue;
    if (child.localName === 'math') {
      const para = doc.createElementNS(CNXML_NS, 'para');
      root.replaceChild(para, child);
      para.appendChild(child);
      wrapped = true;
      lastWasBareMath = true;
    } else if (child.localName === 'newline' && lastWasBareMath) {
      root.removeChild(child);
    } else {
      lastWasBareMath = false;
    }
  }
  if (!wrapped) return content;
  return Array.from(root.childNodes)
    .map((n) => serializeCnxmlFragment(n))
    .join('');
}

function renderNote(note, context, extraClass = '') {
  const lines = [];
  const id = note.id || null;
  const noteClass = note.attributes.class || 'default';
  const classAttr = `note note-${escapeAttr(noteClass)}${
    extraClass ? ` ${escapeAttr(extraClass)}` : ''
  }`;

  lines.push(`<aside${id ? ` id="${escapeAttr(id)}"` : ''} class="${classAttr}">`);

  // Note type label (e.g., "Chemistry in Everyday Life", "Link to Learning")
  const typeLabel = getNoteTypeLabel(noteClass);
  if (typeLabel) {
    lines.push(`  <p class="note-type">${escapeHtml(typeLabel)}</p>`);
  }

  // Title. [\s\S]*? (not [^<]+) so a note <title> with inline markup is captured
  // whole and not leaked (same bug class fixed for examples). Dormant on current
  // chem note titles ("Svar:"/"Answer:") but hardens for biology (species/sub/sup);
  // the h4 already renders markup via processInlineContent — output-neutral today.
  const titleMatch = note.content.match(/<title>([\s\S]*?)<\/title>/);
  if (titleMatch) {
    lines.push(`  <h4>${processInlineContent(translateTitle(titleMatch[1]), context)}</h4>`);
  }

  // Render block children (paras, figures, lists, standalone media) in document
  // order via the DOM seam. Standalone <media> not wrapped in a <figure> — e.g.
  // the "Check Your Learning" answer image — is handled because the walk visits
  // it as its own block child (figures render their own media, so no double-count).
  const contentWithoutTitle = wrapBareMathInParas(
    note.content.replace(/<title>[\s\S]*?<\/title>/, '')
  );
  const blocks = renderBlockChildrenInOrder(contentWithoutTitle, context, {
    para: renderPara,
    figure: renderFigure,
    list: renderList,
    media: renderMedia,
    // A direct-child <equation> in a note (between paras) was silently dropped
    // before this dispatcher existed (m68849 lost 2 reaction equations).
    equation: renderEquation,
    // A <table> in a note — direct child or nested in a <para> — must render via
    // renderTable, not leak raw <row>/<entry> through renderPara. renderNote
    // passes no hoistTags, so it defaults to Object.keys(dispatch): adding table
    // here both dispatches it and hoists it out of a para (F1b).
    table: renderTable,
  });
  for (const block of blocks) {
    lines.push(`  ${block}`);
  }

  lines.push('</aside>');
  return lines.join('\n');
}

/**
 * Render a <quote> (§C179) — [USER] ruling 2026-09-22.
 *
 * `<blockquote class="cnx-callout">`, with the class styled in namsbokasafn-vefur's
 * `static/styles/content.css` (the cross-repo CSS contract). A bare `<blockquote>`
 * would already indent on browser defaults; the class is what gets OpenStax's
 * boxed presentation, which is what these are: named-rule callouts — Markovnikov's
 * rule, the Hammond postulate.
 *
 * ⚠️ WITHOUT A HANDLER HERE THE BLOCK WALK'S LOUD SEAM FIRES, and that is the
 * correct behaviour rather than a hazard — `<quote>` reached neither HANDLED_INLINE
 * nor HANDLED_BLOCK, and it stayed silent only because the injector dropped the
 * wrapper before render ever saw one. Teaching inject to preserve it without
 * teaching render to draw it would have turned a silent loss into a loud failure.
 *
 * The child dispatch is deliberately NARROW — para and list. Every corpus instance
 * wraps a single `<para>`; a figure or table inside a quote would hit the seam and
 * say so, which is the outcome to want from a 4-element population.
 */
function renderQuote(quote, context) {
  const id = quote.id || null;
  const blocks = renderBlockChildrenInOrder(quote.content, context, {
    para: renderPara,
    list: renderList,
  });
  const lines = [`<blockquote${id ? ` id="${escapeAttr(id)}"` : ''} class="cnx-callout">`];
  for (const block of blocks) lines.push(`  ${block}`);
  lines.push('</blockquote>');
  return lines.join('\n');
}

/**
 * Render an example.
 *
 * OpenStax CNXML examples have a specific structure where:
 * - The example title is in the FIRST paragraph's <title> child
 * - Subsequent paragraphs may have section titles (Solution, Check Your Learning)
 * - All content should be rendered in document order
 */
function renderExample(example, context) {
  const lines = [];
  const id = example.id || null;

  // Use chapter-wide example number if available, otherwise fall back to per-module counter
  const exCompositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
  const chapterExNum =
    id && context.chapterExampleNumbers
      ? context.chapterExampleNumbers.get(exCompositeKey) || context.chapterExampleNumbers.get(id)
      : null;
  context.exampleCounter = (context.exampleCounter || 0) + 1;
  const exampleNumber = chapterExNum || `${context.chapter}.${context.exampleCounter}`;

  // Build attributes array (like exercise pattern)
  const attrs = [];
  if (id) attrs.push(`id="${escapeAttr(id)}"`);
  attrs.push('class="example"');
  if (exampleNumber) attrs.push(`data-example-number="${exampleNumber}"`);

  lines.push(`<aside ${attrs.join(' ')}>`);

  // Extract all paragraphs to find the example title from the FIRST one with a title
  const allParas = extractElements(example.content, 'para');
  let exampleTitle = null;

  // 🔴 §C82 L143/L144 — A DIRECT-CHILD <title> IS THE EXAMPLE'S OWN TITLE, AND
  // THIS IS THE THIRD SITE OF THE SAME PRECEDENCE DEFECT. Extract and inject
  // were fixed first; without this leg the example half of that fix is
  // READER-INVISIBLE, which was measured rather than suspected: 102 organic
  // example titles reached the injected CNXML and **0** reached the rendered
  // HTML, because this function resolved the heading by the same para-donation
  // heuristic and rendered "Strategy" (chemistry, whose titles really do live
  // in the first para, was 300/300/300 throughout).
  //
  // The block walk cannot save it either — there is no `title` handler in
  // renderBlockChildrenInOrder and the loud-seam guard whitelists 'title' as
  // "handled by each container's own renderer", which was untrue of this one.
  //
  // ⚠️ Chemistry is unreachable through this branch: it has ZERO <title>
  // elements parented by <example> (0 of 301, measured over all 149 modules).
  //
  // ⚠️ OWNERSHIP, NOT EXISTENCE — the same predicate buildExampleDom uses. A
  // self-closing or empty `<title/>` is a direct-child ELEMENT that carries no
  // title, and `firstDirectChildTitle` deliberately reports it (so the raw and
  // DOM primitives agree). Treating it as ownership would leave `exampleTitle`
  // empty while suppressing the para scan, and the standalone fallback below
  // would then re-match a paragraph's heading — the donation defect restored by
  // its own fix. 0 organic examples carry an empty title today; that is luck,
  // and this predicate is what makes it not matter.
  const directTitle = firstDirectChildTitle(example.content);
  const titleIsDirectChild = Boolean(directTitle && directTitle.inner.trim());
  if (titleIsDirectChild) {
    exampleTitle = directTitle.inner;
  }

  for (const para of allParas) {
    if (titleIsDirectChild) break;
    // The leading <title> may carry inline markup (E<sub>a</sub>); matchLeadingTitle
    // captures it whole — the old [^<]+ pattern skipped such titles and fell through
    // to the next plain-text para-title.
    const { title } = matchLeadingTitle(para.content);
    if (title) {
      exampleTitle = title;
      break;
    }
  }

  // Fallback: first standalone <title> anywhere in the example content.
  if (!exampleTitle) {
    const standaloneTitle = example.content.match(/<title>([\s\S]*?)<\/title>/);
    if (standaloneTitle) {
      exampleTitle = standaloneTitle[1];
    }
  }

  // Example header with number and title
  lines.push(`  <p class="example-label">Dæmi ${exampleNumber}</p>`);
  if (exampleTitle) {
    lines.push(`  <h4>${processInlineContent(exampleTitle, context)}</h4>`);
  }

  // Render block children in document order via the DOM seam. A top-level walk
  // means a figure that is a direct child of the example dispatches to
  // renderFigure, while a figure nested in a para is rendered inline by
  // renderPara — so the old `isInsidePara` xref-collision guard is retired (the
  // DOM distinguishes structurally). Only <list> is hoisted out of paras
  // (matching the prior list-strip); figures/equations/media stay inline.
  let exampleTitleStripped = false;

  const paraHandler = (para, ctx) => {
    // matchLeadingTitle handles a <title> that carries inline markup; the old
    // [^<]+ pattern left such a title un-stripped, leaking it as literal text.
    const { title, rest } = matchLeadingTitle(para.content);
    let paraTitle = null;
    let contentWithoutTitle = para.content;

    if (title) {
      // ⚠️ A direct-child title was never IN a para, so nothing may be stripped
      // from one on its account — and the equality test below must not run,
      // because comparing two independently-editable strings is exactly what
      // CLAUDE.md forbids as a decision procedure.
      if (!titleIsDirectChild && !exampleTitleStripped && exampleTitle && title === exampleTitle) {
        // The example title — already rendered as the <h4> header; strip it.
        contentWithoutTitle = rest;
        exampleTitleStripped = true;
      } else {
        // A section title (e.g. "Lausn", "Athugaðu þekkingu") — render as a heading.
        paraTitle = title;
        contentWithoutTitle = rest;
      }
    }

    const parts = [];
    if (paraTitle) {
      // processInlineContent (not escapeHtml) so a para-title carrying inline
      // markup renders it; plain titles ("Lausn", "Svar") are unchanged.
      // A source-keyed title (H3 item 1) wins over the translated one.
      const houseTitle =
        para.id && ctx.sourceParaTitles
          ? sourceKeyedTitle(ctx.sourceParaTitles.get(para.id))
          : null;
      parts.push(
        `<p class="para-title"><strong>${processInlineContent(houseTitle || translateTitle(paraTitle), ctx)}</strong></p>`
      );
    }
    if (contentWithoutTitle.trim()) {
      parts.push(renderPara({ ...para, content: contentWithoutTitle }, ctx));
    }
    return parts.join('\n  ');
  };

  const noteHandler = (note, ctx) => {
    // A classless note inside a worked example is the "Check Your Learning"
    // answer; tag it so the reader can hide it behind a "Sýna svar" toggle.
    const answerClass = note.attributes && !note.attributes.class ? 'check-knowledge-answer' : '';
    return renderNote(note, ctx, answerClass);
  };

  const blocks = renderBlockChildrenInOrder(
    example.content,
    context,
    {
      para: paraHandler,
      note: noteHandler,
      list: renderList,
      equation: renderEquation,
      figure: renderFigure,
      media: renderMedia,
      // A <table> that is a direct child of the example renders in place here
      // (the depth-aware walk itemizes it once, at this container — m68793
      // tables 12.31/12.32).
      table: renderTable,
      // 🔴 §C179 — WITHOUT THIS LINE A QUOTE INSIDE AN <example> LOSES ITS PROSE
      // ENTIRELY, AND IT DID. Measured on ch13/m00155, whose <quote> is the only
      // one of the corpus's 4 that is nested: its three paras (the ¹³C NMR data
      // the preceding sentence promises with "…has the following spectral data:")
      // reached the rendered page NOT AT ALL — the example jumped straight from
      // that sentence to the Strategy heading. Identical on origin/main, so this
      // is a PRE-EXISTING loss this item closes, not a regression it caused.
      //
      // ⚠️ IT WAS ALMOST SHIPPED AS "verified fine", and the probe is why: a
      // check for the quote's text found it and passed, because the SAME WORDS
      // appear in a nearby figure's `alt`. The value was present; the element was
      // not. ▶ Key a presence check on the ELEMENT ID, never on prose that can
      // legitimately occur elsewhere on the page.
      quote: renderQuote,
    },
    // Hoist block-level <equation> out of a <para> so it renders ONCE as a
    // centered display block, not as a cramped inline <span class="math-inline">
    // copy at its natural position. CNXML <equation> is block-level; the inline
    // render was a renderPara artifact that, combined with the old position-sort's
    // separate block, produced a visible duplicate (verified live on
    // namsbokasafn.is, ch14 Dæmi 14.4/14.5).
    //
    // §C149 — 'figure' added 2026-09-18. See the note above renderExercise's
    // identical list for the whole account; both sites had the same omission.
    { hoistTags: ['list', 'equation', 'figure', 'table'] }
  );
  for (const block of blocks) {
    lines.push(`  ${block}`);
  }

  lines.push('</aside>');
  return lines.join('\n');
}

/**
 * Render an exercise.
 */
function renderExercise(exercise, context) {
  const lines = [];
  const id = exercise.id || null;

  // Use pre-assigned number from chapter-wide map if available (like figures/tables)
  // This ensures sequential numbering across compiled exercises sections
  const exerCompositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
  let exerciseNumber;
  if (
    id &&
    context.chapterExerciseNumbers &&
    (context.chapterExerciseNumbers.has(exerCompositeKey) || context.chapterExerciseNumbers.has(id))
  ) {
    exerciseNumber =
      context.chapterExerciseNumbers.get(exerCompositeKey) ||
      context.chapterExerciseNumbers.get(id);
  } else {
    // Fallback: increment counter for exercises without pre-assigned numbers
    context.exerciseCounter++;
    exerciseNumber = context.exerciseCounter;
    if (id && context.chapterExerciseNumbers) {
      context.chapterExerciseNumbers.set(id, exerciseNumber);
    }
  }

  // Build attributes for eoc-exercise (end-of-chapter exercise)
  // Extract just the exercise number (without chapter prefix) for display
  // e.g., "2.1" -> "1", or if no dot, use as-is
  const displayNumber = exerciseNumber.toString().includes('.')
    ? exerciseNumber.toString().split('.')[1]
    : exerciseNumber.toString();

  const attrs = [];
  if (id) attrs.push(`id="${escapeAttr(id)}"`);
  attrs.push('class="eoc-exercise"');
  attrs.push(`data-exercise-id="${escapeAttr(id || '')}"`);
  attrs.push(`data-exercise-number="${displayNumber}"`);
  // Ground-truth answer signal for the reader: true iff this exercise will have
  // an `.answer-entry` on the answer-key page. Uses the SAME predicate as the
  // answer-key generator (`<solution id="…">` present) so the two never diverge.
  // The reader keys "Sjá svar" off this, NOT off number parity (which drifts in
  // ch12–17 — see docs/handoffs/2026-07-01-exercise-answer-has-answer-signal.md).
  const hasAnswer = /<solution\s+id="[^"]*">/.test(exercise.content || '');
  attrs.push(`data-has-answer="${hasAnswer}"`);

  lines.push(`<div ${attrs.join(' ')}>`);

  // Render problem/solution section content (paras, media, figures, lists) in
  // document order via the DOM seam. Only <list> is hoisted out of a <para>
  // (matching the prior list-strip); figures render inline via renderPara.
  function renderSectionContent(sectionContent) {
    const blocks = renderBlockChildrenInOrder(
      sectionContent,
      context,
      {
        para: renderPara,
        media: renderMedia,
        figure: renderFigure,
        list: renderList,
        equation: renderEquation,
        // A <table> in a problem/solution — direct child or nested in a <para> —
        // renders via renderTable instead of leaking raw <row>/<entry> through
        // renderPara (F1b). Hoisted below so a para-nested table is detached.
        table: renderTable,
      },
      // Hoist block-level <equation> out of a <para> so it renders once as a
      // centered display block (parity with renderExample). A direct-child
      // <equation> of <problem>/<solution> also needs the dispatcher above —
      // without it the DOM seam skipped the node entirely and dropped the
      // equation (e.g. m68670's density formula d = m/V).
      //
      // 🔴 §C149 — 'figure' ADDED 2026-09-18. `figure` was in the dispatch map above
      // but NOT here, so a para-nested <figure> was never detached: renderPara emitted
      // it INSIDE the <p>, raw, with its CNXML <caption> untransformed. `<figure>` is
      // not permitted in a `<p>`, so a browser closes the paragraph early and treats
      // the `</p>` as stray. Live on chemistry `10-exercises.html` exercise 23
      // (m68764): readers saw `(heimild: Cory Zanker)` as body text AND
      // `<caption>(credit: Cory Zanker)</caption>` — the same credit twice, in two
      // languages, because an HTML parser drops a stray `<caption>` tag but keeps its
      // text.
      //
      // ⚠️ BOTH CALL SITES HAD THE OMISSION, and the register only guessed the second
      // might. renderExample's identical list is fixed in the same change: organic has
      // 10 para-nested example figures (4 of them on the PUBLISHED ch03), chemistry 1
      // exercise figure. The register recorded "chemistry 1, organic 0" — true of
      // CAPTIONED figures only, and a BARE figure in a `<p>` is equally invalid markup.
      //
      // 🔴 'media' IS DELIBERATELY NOT HOISTED, AND THE CENSUS IS WHY. `<img>` IS
      // permitted inside a `<p>`, so a para-nested <media> is not a defect — and
      // chemistry alone has 204 of them in exercises plus 6 in examples. Hoisting
      // media would move every one of those images out of its paragraph: a large,
      // reader-visible layout change with no measured defect behind it. Decide this
      // one from the corpus, not from symmetry with `figure`.
      { hoistTags: ['list', 'equation', 'figure', 'table'] }
    );
    for (const block of blocks) {
      lines.push(`    ${block}`);
    }
  }

  // Problem
  const problemMatch = exercise.content.match(/<problem([^>]*)>([\s\S]*?)<\/problem>/);
  if (problemMatch) {
    const problemId = parseAttributes(problemMatch[1]).id;
    const problemContent = problemMatch[2];

    // Check for os-embed exercise reference
    const osEmbedMatch = problemContent.match(/url="#exercise\/([^"]+)"/);
    if (osEmbedMatch) {
      const resolved = resolveOsEmbed(osEmbedMatch[1]);
      if (resolved) {
        lines.push(`  <div${problemId ? ` id="${escapeAttr(problemId)}"` : ''} class="problem">`);
        if (resolved.stimulus) {
          lines.push(`    <p>${resolved.stimulus}</p>`);
        }
        const partLabels = ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)', '(g)', '(h)'];
        for (let i = 0; i < resolved.questions.length; i++) {
          const q = resolved.questions[i];
          const label =
            resolved.questions.length > 1
              ? `<strong>${partLabels[i] || '(' + (i + 1) + ')'}</strong> `
              : '';
          lines.push(`    <div class="exercise-part">${label}${q.stem}</div>`);
        }
        lines.push('  </div>');

        // Render solutions if public
        if (resolved.solutionsPublic && resolved.questions.some((q) => q.solutions.length > 0)) {
          lines.push('  <div class="solution">');
          for (let i = 0; i < resolved.questions.length; i++) {
            const q = resolved.questions[i];
            if (q.solutions.length > 0) {
              const label =
                resolved.questions.length > 1
                  ? `<strong>${partLabels[i] || '(' + (i + 1) + ')'}</strong> `
                  : '';
              lines.push(`    <p>${label}${q.solutions[0]}</p>`);
            }
          }
          lines.push('  </div>');
        }

        lines.push('</div>');
        return lines.join('\n');
      }
    }

    // Normal rendering (no os-embed or not resolved)
    lines.push(`  <div${problemId ? ` id="${escapeAttr(problemId)}"` : ''} class="problem">`);
    renderSectionContent(problemContent);
    lines.push('  </div>');
  }

  // Solution (only render if context.includeSolutions is true, e.g., for answer key pages)
  const solutionMatch = exercise.content.match(/<solution([^>]*)>([\s\S]*?)<\/solution>/);
  if (solutionMatch && context.includeSolutions) {
    const solutionId = parseAttributes(solutionMatch[1]).id;
    lines.push(`  <div${solutionId ? ` id="${escapeAttr(solutionId)}"` : ''} class="solution">`);
    renderSectionContent(solutionMatch[2]);
    lines.push('  </div>');
  }

  lines.push('</div>');
  return lines.join('\n');
}

/**
 * Render a table.
 */
function renderTable(table, context) {
  const lines = [];
  const id = table.id || null;

  const className = table.attributes.class || null;

  // Get table number from chapter-wide map for data attribute (composite key for cross-module uniqueness)
  const tblCompositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
  const tableNum =
    id && context.chapterTableNumbers
      ? context.chapterTableNumbers.get(tblCompositeKey) || context.chapterTableNumbers.get(id)
      : null;

  // Build attributes array (like exercise pattern)
  const attrs = [];
  if (id) attrs.push(`id="${escapeAttr(id)}"`);
  if (className) attrs.push(`class="${escapeAttr(className)}"`);
  if (tableNum) attrs.push(`data-table-number="${tableNum}"`);
  // §C126 #4 — THE SUMMARY REACHES THE PAGE HERE, OR NOWHERE. Until this line no
  // render path emitted it (0 of 278 committed pages), so a translated summary
  // would have been bought and discarded (§C89's shape). `data-summary` is
  // exactly what OpenStax's own published HTML carries (measured 2026-09-23 on
  // chemistry 1.5 and on a Key Equations page) — parity with the gold. It is NOT
  // announced by screen readers; exposing it to assistive tech is a separate
  // decision (register §C126 #4).
  // ⚠️ decode-then-escape, as for media `alt` and `data-latex`: the value arrives
  // entity-encoded from CNXML, and escape-only would double-encode `&amp;`.
  // ⚠️ AFTER `id`: tests assert `<table id="…"` as a prefix.
  const summary = table.attributes.summary;
  if (summary && summary.trim()) {
    attrs.push(`data-summary="${escapeAttr(decodeEntities(summary))}"`);
  }

  lines.push(`<table ${attrs.join(' ')}>`);

  // 🔴 §C82 L143/L144 — THE TABLE'S OWN <title> REACHES THE READER HERE, OR
  // NOWHERE. Measured 2026-08-31 by sentinel: before this, renderTable emitted
  // a <caption> holding ONLY the synthesised "Tafla N" label, so organic's 70
  // source table titles — 70 DISTINCT prose headings — were rendered nowhere,
  // and organic ch03's five published captions carried 0 title bytes.
  //
  // ⚠️ The drop was SILENT BY CONSTRUCTION: the loud-seam guard whitelists
  // 'title' as container metadata "handled by each container's own renderer",
  // which was simply untrue of this renderer.
  //
  // One <caption> per table is all HTML permits, so the title joins the label
  // inside it rather than becoming a second element.
  //
  // ⚠️ `.table-title` is a NEW class and has NO rule in ../namsbokasafn-vefur's
  // content.css — but "unstyled" is the wrong word for what that means, and an
  // earlier version of this comment said it. The span INHERITS
  // `article.cnx-module table caption` (content.css:593), which sets
  // `caption-side: bottom`, so the table's own heading renders BELOW the table
  // in the caption's type — where OpenStax puts it above. The text reaches the
  // reader either way, which is this change's purpose; the placement is a
  // cross-repo styling decision that belongs to vefur, not a blocker here.
  //
  // Measured safe against the render-fidelity shape baseline: over organic
  // ch03 (the only chapter that baseline covers) not one counted bucket moves —
  // figure/img/table/ul/ol/li/em/strong/div.equation/a[href] are identical
  // before and after, because `span.table-title` is in no bucket and ch03's
  // five table titles carry no markup that would land in one.
  // ⚠️ Same ownership predicate. Measured: without the `.trim()`, organic's two
  // empty-titled tables (m00124, m00126) rendered
  // `<span class="table-title"></span>` AND — because a truthy title forces the
  // caption — two captions that carry no `Tafla N` label at all, i.e. an empty
  // caption element where there had been none.
  const tableTitleHit = firstDirectChildTitle(table.content);
  const tableTitleHtml =
    tableTitleHit && tableTitleHit.inner.trim()
      ? `<span class="table-title">${processInlineContent(tableTitleHit.inner, context)}</span>`
      : '';
  if (tableNum || tableTitleHtml) {
    const label = tableNum ? `<span class="table-label">Tafla ${tableNum}</span>` : '';
    lines.push(
      `  <caption>${label}${label && tableTitleHtml ? ' ' : ''}${tableTitleHtml}</caption>`
    );
  }

  // Process tgroup
  const tgroupMatch = table.content.match(/<tgroup[^>]*>([\s\S]*?)<\/tgroup>/);
  if (tgroupMatch) {
    const tgroupContent = tgroupMatch[1];

    // Header
    const theadMatch = tgroupContent.match(/<thead[^>]*>([\s\S]*?)<\/thead>/);
    if (theadMatch) {
      lines.push('  <thead>');
      const rows = extractElements(theadMatch[1], 'row');
      for (const row of rows) {
        lines.push(`    <tr>${renderTableCells(row.content, context, true)}</tr>`);
      }
      lines.push('  </thead>');
    }

    // Body
    const tbodyMatch = tgroupContent.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
    if (tbodyMatch) {
      lines.push('  <tbody>');
      const rows = extractElements(tbodyMatch[1], 'row');
      for (const row of rows) {
        lines.push(`    <tr>${renderTableCells(row.content, context, false)}</tr>`);
      }
      lines.push('  </tbody>');
    }

    // Footer. 🔴 §C154 — THIS BRANCH DID NOT EXIST, SO EVERY <tfoot> ROW WAS DROPPED
    // SILENTLY. Measured 2026-09-17 over `01-source` for both kept books: exactly one
    // <tfoot> corpus-wide (organic appendices m00016, 1 row, 1 entry) — and what it
    // holds is a FOOTNOTE, "ᵃPrincipal groups are listed in order of decreasing
    // priority…", while the table's own title carries `[[xref:[[sup:a]]|para-00014]]`
    // pointing at it. Dropping the footer therefore left a dangling superscript
    // reference with nothing to refer to.
    //
    // ⚠️ IT WAS EXTRACTED AND TRANSLATED FIRST (`SEG:m00016:entry:para-00014`), so the
    // MT was bought for text no reader could ever see — the translate-then-discard
    // shape of §C89 and §C148, in a third place.
    //
    // ⚠️ NO COUNT COULD SEE IT: a dropped row is not present to be counted, and an
    // id-matched oracle reports a missing id as an ANCHOR gap, not a content loss. It
    // surfaced only because a PREDICTED para census (50) disagreed with the measured
    // render (49) by one, and the one was this module.
    //
    // <tfoot> is emitted AFTER <tbody>: HTML5 permits it only as the table's last
    // child (HTML4's before-tbody order is obsolete), and browsers render it at the
    // bottom either way. Its entries are data cells, not headers.
    const tfootMatch = tgroupContent.match(/<tfoot[^>]*>([\s\S]*?)<\/tfoot>/);
    if (tfootMatch) {
      lines.push('  <tfoot>');
      const rows = extractElements(tfootMatch[1], 'row');
      for (const row of rows) {
        lines.push(`    <tr>${renderTableCells(row.content, context, false)}</tr>`);
      }
      lines.push('  </tfoot>');
    }
  }

  lines.push('</table>');
  return lines.join('\n');
}

/**
 * Render table cells.
 */
function renderTableCells(rowContent, context, isHeader) {
  const cells = [];
  const entries = extractElements(rowContent, 'entry');

  for (const entry of entries) {
    const tag = isHeader ? 'th' : 'td';
    const attrs = entry.attributes;

    let attrStr = '';
    if (attrs.namest && attrs.nameend) {
      const colspan = calculateColspan(attrs.namest, attrs.nameend);
      if (colspan > 1) attrStr += ` colspan="${colspan}"`;
    }
    if (attrs.morerows) {
      const rowspan = parseInt(attrs.morerows, 10) + 1; // morerows="5" means 6 total rows
      attrStr += ` rowspan="${rowspan}"`;
    }
    if (attrs.align) {
      attrStr += ` style="text-align: ${escapeAttr(attrs.align)}"`;
    }

    const content = renderEntryBody(entry.content, context);
    cells.push(`<${tag}${attrStr}>${content}</${tag}>`);
  }

  return cells.join('');
}

// Tags allowed to remain inline inside an <entry> body after renderEntryBody has
// dispatched its block children. Same question ITEM_INLINE_OK answers for list
// items, asked of a table cell, so it is derived from it rather than re-listed —
// minus 'para', which renderEntryBody now dispatches and which must therefore be
// LOUD if one ever survives the dispatch.
//
// ⚠️ 'media'/'image'/'iframe' ARE INLINE HERE AND THAT IS A REAL DIFFERENCE FROM
// ITEM_INLINE_OK, NOT AN OVERSIGHT. renderItemBody SWAPS <media> out to a
// placeholder before its own seam scan, so the tag is gone by the time it looks;
// a cell does not swap — processInlineContent's <media><image> and <media><iframe>
// handlers consume them IN PLACE, and 274 entries corpus-wide depend on that. A
// set copied from ITEM_INLINE_OK without 'media' therefore reports every one of
// them as an undispatched block. ▶ A seam's ignore-set is only meaningful next to
// the dispatch that precedes it; two seams with different dispatch need different
// sets.
const ENTRY_INLINE_OK = new Set([...ITEM_INLINE_OK, 'media', 'iframe'].filter((t) => t !== 'para'));

/**
 * Render a table cell's mixed content: inline text interleaved with direct-child
 * <para> blocks.
 *
 * 🔴 §C146 — A <para> CHILD OF AN <entry> USED TO REACH PUBLISHED HTML VERBATIM.
 * `renderTableCells` called processInlineContent directly, and that function has no
 * <para> case, so the tag leaked while its INNER content rendered correctly — the
 * shape that makes it read as a styling bug rather than a renderer gap. Measured
 * 2026-09-17 over `01-source` for both kept books: 50 such paras in 5 modules, of
 * which 25 were live on published pages (chemistry ch04 m68710 ×18, ch17 m68824 ×6,
 * organic ch03 m00032 ×1) and 25 latent (organic ch26 m00327 ×24, appendices m00016
 * ×1). `<para>` is not HTML and vefur's content.css has no rule for it, so the ion
 * lists in chemistry's solubility table ran together instead of stacking.
 *
 * ⚠️ NO LOUD SEAM COULD HAVE SEEN THIS. The renderer's loud-seam guard fires inside
 * renderBlockChildrenInOrder; a table cell never reached that walk at all, so there
 * was no dispatcher to be missing from. The seam record below closes that — it is
 * DIAGNOSTIC ONLY (context.undispatchedBlocks is returned by renderCnxmlToHtml and
 * read by render-oracle-check and tests; nothing fails a render on it), so a future
 * block type in a cell becomes visible without becoming a refusal.
 *
 * ⚠️ AND AN ID-MATCHED ORACLE READ IT AS A PASS. The leaked `<para id="nh4">` still
 * carries its id, so render-oracle-check found the id present in our HTML and
 * reported no gap. Never cite a clean oracle run as evidence against this class.
 *
 * Deliberately NOT the <br>-between-adjacent-paras idiom renderItemBody uses: that
 * is byte-parity with a former list-item join. A cell has no prior behaviour to
 * preserve, and `article.cnx-module p { margin: 10px 0 }` with `vertical-align: top`
 * on the cell already stacks <p> correctly — no vefur change is needed.
 *
 * An entry with no direct-child <para> must render BYTE-IDENTICALLY to before; that
 * is what the corpus diff in test-results/ checks.
 */
function renderEntryBody(content, context) {
  const paras = extractElements(content, 'para');

  // Loud seam FIRST, over the WHOLE cell minus the paras this function dispatches.
  //
  // 🔴 THREE THINGS HERE ARE DELIBERATE, AND THE FIRST DRAFT GOT ALL THREE WRONG —
  // in a way that made the seam claim coverage it did not have, in three documents.
  //   ① It runs UNCONDITIONALLY. The draft scanned inside a `paras.length > 0`
  //      branch, so a cell with NO para was never examined — which is exactly the
  //      shape of the one real candidate in the corpus (organic m00046's <figure>
  //      entry, no para). The detector was blind to the only thing it was written
  //      for, and a corpus run reported a clean zero.
  //   ② It scans the whole cell, not the tail. The draft scanned `rest`, the text
  //      AFTER the last para, so anything before or between paras was invisible.
  //   ③ 'media' is in ENTRY_INLINE_OK. See the note on that set: a cell renders
  //      <media> IN PLACE rather than swapping it out, so omitting it reports 274
  //      legitimate entries as undispatched blocks.
  // ▶ A NULL FROM A DETECTOR IS WORTH NOTHING UNTIL YOU HAVE SHOWN THE DETECTOR
  // REACHES THE CASE. Measured after the fix: it fires on exactly 1 cell
  // corpus-wide (m00046's figure), alongside renderList-item's known <quote> in
  // m00155 — two live positive controls, where there had been one and a false zero.
  if (context.undispatchedBlocks) {
    let leftover = content;
    for (const p of paras) leftover = leftover.replace(p.fullMatch, ' ');
    const leftoverTag = /<([a-z][\w-]*)[\s/>]/g;
    let m;
    while ((m = leftoverTag.exec(leftover)) !== null) {
      if (!ENTRY_INLINE_OK.has(m[1])) {
        context.undispatchedBlocks.push({ tag: m[1], id: null, location: 'renderTableCells' });
      }
    }
  }

  if (paras.length === 0) return processInlineContent(content, context);

  // Render each para at its position; inline runs between and around them keep
  // their place in the flow (the mechanism renderItemBody proved).
  const parts = [];
  let rest = content;
  for (const p of paras) {
    const idx = rest.indexOf(p.fullMatch);
    if (idx === -1) continue;
    const before = rest.slice(0, idx);
    if (before.trim()) parts.push(processInlineContent(before, context));
    parts.push(renderPara(p, context));
    rest = rest.slice(idx + p.fullMatch.length);
  }
  if (rest.trim()) parts.push(processInlineContent(rest, context));

  return parts.join('');
}

/**
 * Calculate colspan from column names.
 */
function calculateColspan(namest, nameend) {
  const startMatch = namest.match(/c?(\d+)/);
  const endMatch = nameend.match(/c?(\d+)/);
  if (startMatch && endMatch) {
    return parseInt(endMatch[1]) - parseInt(startMatch[1]) + 1;
  }
  return 1;
}

/**
 * Render a list item's mixed content: inline text interleaved with block
 * children (nested list, figure, table, media, equation) either as direct
 * item children or nested inside an item <para> — the two depths the corpus
 * carries.
 *
 * Blocks are swapped for NUL-delimited placeholders IN PLACE (preserving
 * their position in the text flow — the mechanism proven by the former
 * equation-only branch), the remaining text renders through the existing
 * para/<br> and inline paths, then placeholders are substituted with each
 * block's rendered HTML. Extraction order (list → figure → table → media →
 * equation) keeps each pass blind to content an earlier pass already owns
 * (a figure-wrapped <media> stays the figure's; blocks inside a nested list
 * belong to its own renderList recursion).
 */
function renderItemBody(content, context) {
  let working = content;
  const placeholders = [];

  const swap = (elements, renderer) => {
    for (const el of elements) {
      if (!el.fullMatch) continue;
      const idx = working.indexOf(el.fullMatch);
      if (idx === -1) {
        // fullMatch no longer present (should not happen — swaps preserve all
        // other bytes). Record loudly rather than lose content silently.
        if (context.undispatchedBlocks) {
          context.undispatchedBlocks.push({
            tag: 'unswappable',
            id: el.id || null,
            location: 'renderList-item',
          });
        }
        continue;
      }
      const ph = `\u0000BLOCK_${placeholders.length}\u0000`;
      working = working.slice(0, idx) + ph + working.slice(idx + el.fullMatch.length);
      placeholders.push({ ph, html: renderer(el, context) });
    }
  };

  swap(extractNestedElements(working, 'list'), (el, ctx) => renderList(el, ctx));
  swap(extractNestedElements(working, 'figure'), renderFigure);
  swap(extractNestedElements(working, 'table'), renderTable);
  swap(extractNestedElements(working, 'media'), renderMedia);
  swap(extractElements(working, 'equation'), renderEquation);

  // Loud seam for block-shaped elements we do not dispatch in items (e.g. quote).
  // Inline elements and item metadata are expected here and stay in the text flow.
  if (context.undispatchedBlocks) {
    const leftoverTag = /<([a-z][\w-]*)[\s/>]/g;
    let m;
    while ((m = leftoverTag.exec(working)) !== null) {
      if (!ITEM_INLINE_OK.has(m[1])) {
        context.undispatchedBlocks.push({ tag: m[1], id: null, location: 'renderList-item' });
      }
    }
  }

  // Paras: render each at its position; '<br>' only between ADJACENT paras
  // (byte-parity with the former pure-para join); text/placeholders between or
  // around paras render inline at their natural position.
  const paras = extractElements(working, 'para');
  let rendered;
  if (paras.length > 0) {
    const parts = []; // strings (inline runs) and {para: html} objects
    let rest = working;
    for (const p of paras) {
      const idx = rest.indexOf(p.fullMatch);
      if (idx === -1) continue;
      const before = rest.slice(0, idx);
      if (before.trim()) parts.push(processInlineContent(before, context));
      parts.push({ para: processInlineContent(p.content, context) });
      rest = rest.slice(idx + p.fullMatch.length);
    }
    if (rest.trim()) parts.push(processInlineContent(rest, context));
    rendered = '';
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i];
      if (i > 0 && typeof cur === 'object' && typeof parts[i - 1] === 'object') {
        rendered += '<br>';
      }
      rendered += typeof cur === 'object' ? cur.para : cur;
    }
  } else {
    rendered = processInlineContent(working, context);
  }

  // A FUNCTION replacement: a string one expands `$&`/`$'`/`` $` ``/`$$` inside
  // the block's own HTML, so a table summary carrying `$&` came back holding this
  // placeholder (found by §C126's sentinel once §C185 ⑤ put a table in an item).
  for (const { ph, html } of placeholders) {
    rendered = rendered.replace(ph, () => html);
  }
  return rendered;
}

/**
 * Render a list.
 */
function renderList(list, context) {
  const lines = [];
  const id = list.id || null;
  const listType = list.attributes['list-type'] || 'bulleted';
  const tag = listType === 'enumerated' ? 'ol' : 'ul';
  const bulletStyle = list.attributes['bullet-style'];

  let styleAttr = '';
  if (bulletStyle === 'bullet') styleAttr = ' style="list-style-type: disc"';
  else if (bulletStyle === 'open-circle') styleAttr = ' style="list-style-type: circle"';

  const numberStyle = list.attributes['number-style'];
  if (listType === 'enumerated') {
    if (numberStyle === 'lower-alpha') styleAttr = ' style="list-style-type: lower-alpha"';
    else if (numberStyle === 'upper-alpha') styleAttr = ' style="list-style-type: upper-alpha"';
    else if (numberStyle === 'lower-roman') styleAttr = ' style="list-style-type: lower-roman"';
    else if (numberStyle === 'upper-roman') styleAttr = ' style="list-style-type: upper-roman"';
  }

  const classAttr = list.attributes.class ? ` class="${escapeAttr(list.attributes.class)}"` : '';
  lines.push(`<${tag}${id ? ` id="${escapeAttr(id)}"` : ''}${classAttr}${styleAttr}>`);

  const items = extractNestedElements(list.content, 'item');
  for (const item of items) {
    const itemId = item.id ? ` id="${escapeAttr(item.id)}"` : '';
    lines.push(`  <li${itemId}>${renderItemBody(item.content, context)}</li>`);
  }

  lines.push(`</${tag}>`);
  return lines.join('\n');
}

/**
 * Render an equation.
 */
function renderEquation(eq, context) {
  const id = eq.id || null;
  const isUnnumbered = eq.attributes.class === 'unnumbered';

  // Extract MathML
  const mathMatch = eq.content.match(/<m:math[^>]*>[\s\S]*?<\/m:math>/);
  if (!mathMatch) {
    // Track render failure: no MathML found
    if (!context.renderStats) context.renderStats = { equations: 0, success: 0, failures: [] };
    context.renderStats.equations++;
    context.renderStats.failures.push({ id, reason: 'no-mathml' });
    return `<div${id ? ` id="${escapeAttr(id)}"` : ''} class="equation">${eq.content}</div>`;
  }

  let localizedMathml = localizeNumbersInMathML(mathMatch[0]);
  localizedMathml = localizeMathMLText(localizedMathml, context.equationTextDictionary);
  const latex = translateLatexText(
    convertMathMLToLatex(localizedMathml),
    context.equationTextDictionary
  );

  // Track equation
  context.equations.push({ id, latex });

  // Render MathML directly via MathJax (lossless — no MathML→LaTeX conversion needed for visual)
  const mathHtml = renderMathML(localizedMathml, true);

  // Validate render result
  if (!context.renderStats) context.renderStats = { equations: 0, success: 0, failures: [] };
  context.renderStats.equations++;

  const renderFailed =
    !mathHtml ||
    mathHtml.trim() === '' ||
    mathHtml.includes('merror') ||
    mathHtml.includes('data-mjx-error');

  if (renderFailed) {
    context.renderStats.failures.push({
      id,
      reason: !mathHtml ? 'empty-result' : 'mathjax-error',
      latex: latex.substring(0, 80),
    });
  } else {
    context.renderStats.success++;
  }

  // Decode-then-escape at the serialize→escapeAttr seam (same fix as media alt):
  // the depth-aware walk serializes the equation node, so `latex` — derived from
  // the re-serialized MathML — arrives with entity-encoded operators (e.g. `&gt;`).
  // escapeAttr alone would re-encode the `&` → `&amp;gt;`, breaking vefur's
  // "Afrita LaTeX" copy button. decodeEntities is idempotent on entity-free
  // values, so byte-identical for latex without `<`/`>`/`&`. (P0-1 C1/C2)
  const eqContent = `<span class="mathjax-display" data-latex="${escapeAttr(decodeEntities(latex))}">${mathHtml}</span>`;
  const numberSpan = isUnnumbered ? '' : '<span class="equation-number"></span>';

  // Get equation number from chapter-wide map for numbered equations only
  const eqCompositeKey = context.moduleId ? `${context.moduleId}:${id}` : id;
  const eqNum =
    !isUnnumbered && id && context.chapterEquationNumbers
      ? context.chapterEquationNumbers.get(eqCompositeKey) || context.chapterEquationNumbers.get(id)
      : null;

  // Build attributes array
  const attrs = [];
  if (id) attrs.push(`id="${escapeAttr(id)}"`);
  attrs.push(`class="equation${isUnnumbered ? ' unnumbered' : ''}"`);
  if (eqNum) attrs.push(`data-equation-number="${eqNum}"`);

  return `<div ${attrs.join(' ')}>${eqContent}${numberSpan}</div>`;
}

/**
 * Render glossary.
 */
function renderGlossary(content, context) {
  const lines = [];
  lines.push('<section class="glossary">');
  lines.push('  <h2>Orðalisti</h2>');
  lines.push('  <dl>');

  const definitions = extractNestedElements(content, 'definition');
  for (const def of definitions) {
    const id = def.id || null;
    // Use [\s\S]*? so terms containing <m:math> children are captured.
    const termMatch = def.content.match(/<term>([\s\S]*?)<\/term>/);
    const meaningMatch = def.content.match(/<meaning[^>]*>([\s\S]*?)<\/meaning>/);

    if (termMatch && meaningMatch) {
      const termInner = termMatch[1].trim();
      const termHtml = processInlineContent(termInner, context);
      const meaning = processInlineContent(meaningMatch[1], context);

      // Plain-text key for context.terms (used by reader for tooltips)
      const termKey = stripTags(termInner).trim();
      context.terms[termKey] = stripTags(meaningMatch[1]).trim();

      lines.push(`    <dt${id ? ` id="${escapeAttr(id)}"` : ''}>${termHtml}</dt>`);
      lines.push(`    <dd>${meaning}</dd>`);
    }
  }

  lines.push('  </dl>');
  lines.push('</section>');
  return lines.join('\n');
}

// =====================================================================
// FILE I/O
// =====================================================================

/**
 * Find modules to process.
 */
function findChapterModules(chapter, track, moduleId = null) {
  const chapterDir = formatChapterDir(chapter);
  const translatedDir = path.join(BOOKS_DIR, '03-translated', track, chapterDir);

  if (!fs.existsSync(translatedDir)) {
    throw new Error(`Translated directory not found: ${translatedDir}`);
  }

  if (moduleId) {
    const cnxmlPath = path.join(translatedDir, `${moduleId}.cnxml`);
    if (!fs.existsSync(cnxmlPath)) {
      throw new Error(`Translated CNXML not found: ${cnxmlPath}`);
    }
    return [moduleId];
  }

  const files = fs.readdirSync(translatedDir).filter((f) => f.endsWith('.cnxml'));
  return files.map((f) => f.replace('.cnxml', '')).sort();
}

/**
 * Ensure output directory exists.
 */
function ensureOutputDir(chapter, track) {
  const chapterStr = formatChapterOutput(chapter);
  const outputDir = path.join(BOOKS_DIR, '05-publication', track, 'chapters', chapterStr);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Also ensure images directory
  const imagesDir = path.join(outputDir, 'images');
  if (!fs.existsSync(imagesDir)) {
    fs.mkdirSync(imagesDir, { recursive: true });
  }

  return outputDir;
}

/**
 * Generate output filename.
 */
function getOutputFilename(moduleId, chapter, moduleSections) {
  const sectionInfo = moduleSections?.[moduleId];
  if (sectionInfo) {
    return `${chapter}-${sectionInfo.section}-${sectionInfo.slug}.html`;
  }
  return `${moduleId}.html`;
}

/**
 * Write output HTML.
 */
function writeOutput(chapter, moduleId, track, html, moduleSections) {
  const outputDir = ensureOutputDir(chapter, track);
  const filename = getOutputFilename(moduleId, chapter, moduleSections);
  const outputPath = path.join(outputDir, filename);
  writeHtmlPage(outputPath, html, chapter);
  return outputPath;
}

/**
 * Copy referenced images from source media to publication directory.
 */
function copyChapterImages(chapter, track, _verbose) {
  const chapterStr = formatChapterOutput(chapter);
  // Search the canonical OpenStax media dir first, then the book-level media
  // dir that holds Icelandic-localized figure variants (e.g. *_is.jpg). The
  // latter is where injection's image-localization map points figures, so its
  // files must be published too (handoff #5).
  const sourceMediaDirs = [
    path.join(BOOKS_DIR, '01-source', 'media'),
    path.join(BOOKS_DIR, 'media'),
  ].filter((d) => fs.existsSync(d));
  const chapterDir = path.join(BOOKS_DIR, '05-publication', track, 'chapters', chapterStr);
  const targetMediaDir = path.join(chapterDir, 'images', 'media');

  if (sourceMediaDirs.length === 0) {
    console.error(
      `Warning: No source media directory found (${path.join(BOOKS_DIR, '01-source', 'media')} or ${path.join(BOOKS_DIR, 'media')})`
    );
    return;
  }

  if (!fs.existsSync(targetMediaDir)) {
    fs.mkdirSync(targetMediaDir, { recursive: true });
  }

  // Scan rendered HTML files to find all referenced image filenames.
  // This is more robust than prefix matching — it copies exactly the
  // files that the HTML actually references, regardless of naming convention.
  const referencedFiles = new Set();
  const imgSrcPattern = /src="\/content\/[^"]*\/images\/media\/([^"]+)"/g;

  const htmlFiles = fs.readdirSync(chapterDir).filter((f) => f.endsWith('.html'));
  for (const htmlFile of htmlFiles) {
    const content = fs.readFileSync(path.join(chapterDir, htmlFile), 'utf-8');
    let match;
    while ((match = imgSrcPattern.exec(content)) !== null) {
      referencedFiles.add(decodeURIComponent(match[1]));
    }
  }

  let copied = 0;
  let missing = 0;
  for (const file of referencedFiles) {
    const dest = safeJoin(targetMediaDir, file);
    if (!dest) {
      console.error(`Warning: Skipping unsafe image filename: ${file}`);
      continue;
    }
    // First source dir that has the file wins (01-source/media, then media/).
    let src = null;
    for (const dir of sourceMediaDirs) {
      const candidate = safeJoin(dir, file);
      if (candidate && fs.existsSync(candidate)) {
        src = candidate;
        break;
      }
    }
    if (src) {
      fs.copyFileSync(src, dest);
      copied++;
    } else {
      console.error(`Warning: Referenced image not found in source: ${file}`);
      missing++;
    }
  }

  console.log(
    `Images: Copied ${copied} files to ${targetMediaDir}${missing ? ` (${missing} missing from source)` : ''}`
  );
}

// =====================================================================
// MAIN
// =====================================================================

// =====================================================================
// END-OF-CHAPTER SECTION RENDERING
// =====================================================================

/**
 * Get end-of-chapter section definitions from book config.
 * Filters out exercise types (they are handled by the compiled exercise extractor).
 * Returns only non-exercise end-of-chapter sections for standalone page rendering.
 */
function getEndOfChapterSections() {
  if (!BOOK_CONFIG) {
    // Fallback for testing without config loaded
    return {
      summary: { titleIs: 'Samantekt', titleEn: 'Key Concepts and Summary', slug: 'summary' },
      glossary: { titleIs: 'Lykilhugtök', titleEn: 'Key Terms', slug: 'key-terms' },
    };
  }
  // Return only non-exercise sections (exercises are compiled separately)
  const result = {};
  for (const [cls, cfg] of Object.entries(BOOK_CONFIG.endOfChapterSections)) {
    if (!cfg.exerciseType) {
      result[cls] = cfg;
    }
  }
  return result;
}

/**
 * Extract end-of-chapter sections from CNXML.
 * Returns array of { class, content, title } objects.
 */
function extractEndOfChapterSections(cnxml) {
  const sections = [];
  const endOfChapterSections = getEndOfChapterSections();

  for (const [sectionClass, config] of Object.entries(endOfChapterSections)) {
    // Special handling for glossary - look for <glossary> element instead of <section class="glossary">
    if (sectionClass === 'glossary') {
      const glossaryPattern = /<glossary>([\s\S]*?)<\/glossary>/g;
      let glossaryMatch;
      while ((glossaryMatch = glossaryPattern.exec(cnxml)) !== null) {
        // Wrap glossary in a section element with title for consistent rendering
        const wrappedContent = `<section class="glossary">
  <title>${config.titleIs}</title>
  ${glossaryMatch[0]}
</section>`;

        sections.push({
          class: sectionClass,
          content: wrappedContent,
          title: config.titleEn,
          titleIs: config.titleIs,
          slug: config.slug,
        });
      }
      continue;
    }

    // Match sections with this class
    const pattern = new RegExp(
      `<section\\s+[^>]*class="${sectionClass}"[^>]*>([\\s\\S]*?)<\\/section>`,
      'g'
    );
    let match;
    while ((match = pattern.exec(cnxml)) !== null) {
      const sectionContent = match[1];

      // Extract title if present. [\s\S]*? (not [^<]+) for the same markup-title
      // bug class; here the value is a fallback that titleIs overrides downstream,
      // so it is not reader-facing, but kept consistent.
      const titleMatch = sectionContent.match(/<title>([\s\S]*?)<\/title>/);
      const title = titleMatch ? titleMatch[1] : config.titleEn;

      sections.push({
        class: sectionClass,
        content: match[0], // Full section XML
        title,
        titleIs: config.titleIs,
        slug: config.slug,
      });
    }
  }

  return sections;
}

/**
 * Render an end-of-chapter section as a standalone HTML page.
 */
function renderEndOfChapterSection(section, context) {
  const { renderCnxmlToHtml } = context;

  // Wrap section in minimal CNXML document structure for rendering
  const cnxmlDoc = `<?xml version="1.0"?>
<document xmlns="http://cnx.rice.edu/cnxml">
  <content>
    ${section.content}
  </content>
</document>`;

  // Render using existing render function
  // Set excludeSections: false to prevent the section from being skipped
  // Override title with configured Icelandic title
  // Set isEndOfChapter to suppress the chapter outline (which is for intro pages only)
  const { html } = renderCnxmlToHtml(cnxmlDoc, {
    ...context.options,
    excludeSections: false,
    titleOverride: section.titleIs,
    isEndOfChapter: true,
  });

  return html;
}

/**
 * Write end-of-chapter section HTML to file.
 */
function writeEndOfChapterSection(chapter, section, track, html) {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Use single-digit naming for consistency with ch1-5
  const filename = `${chapter}-${section.slug}.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

// =====================================================================
// KEY EQUATIONS COMPILATION
// =====================================================================

/**
 * Extract key equations from explicit <section class="key-equations"> sections
 * across all modules in a chapter.
 * Returns array of { mathml, moduleId, sectionId }
 */
function extractKeyEquations(chapter, modules, track) {
  const chapterDir = formatChapterDir(chapter);
  const equations = [];

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);

    if (!fs.existsSync(modulePath)) {
      continue;
    }

    const cnxml = fs.readFileSync(modulePath, 'utf-8');

    // Find all <section class="key-equations"> sections
    const sectionPattern = /<section\s+[^>]*class="key-equations"[^>]*>([\s\S]*?)<\/section>/g;
    let sectionMatch;

    while ((sectionMatch = sectionPattern.exec(cnxml)) !== null) {
      const sectionContent = sectionMatch[1];
      const sectionId = sectionMatch[0].match(/id="([^"]+)"/)?.[1] || '';

      // Extract content from table rows in this section
      // Pattern: <row><entry>CONTENT</entry></row>
      // Content can be MathML or inline HTML (emphasis, sub, sup tags)
      const rowPattern = /<row>\s*<entry>([\s\S]*?)<\/entry>\s*<\/row>/g;
      let rowMatch;

      while ((rowMatch = rowPattern.exec(sectionContent)) !== null) {
        const entryContent = rowMatch[1].trim();

        // Only add non-empty entries
        if (entryContent) {
          equations.push({
            mathml: entryContent, // Keep the name 'mathml' for consistency, but it may contain HTML
            moduleId,
            sectionId,
          });
        }
      }
    }
  }

  return equations;
}

/**
 * Render key equations as HTML table.
 */
function renderKeyEquations(chapter, equations, equationTextDictionary, appendixResolution) {
  const lines = [];
  const context = {
    ...appendixResolution,
    chapter,
    bookSlug: BOOK_SLUG,
    embedMap: EMBED_MAP,
    figures: {},
    tables: {},
    examples: {},
    terms: {},
    footnotes: [],
    equationTextDictionary,
  };

  lines.push('<section class="key-equations">');

  if (equations.length === 0) {
    lines.push('  <p>Engar lykiljöfnur í þessum kafla.</p>');
  } else {
    lines.push('  <table class="key-equations-table unnumbered unstyled">');
    lines.push('    <tbody>');

    for (const eq of equations) {
      let renderedMath;

      // Check if this is MathML (starts with <m:math>) or inline HTML/CNXML
      if (eq.mathml.trim().startsWith('<m:math')) {
        // Entry may contain multiple <m:math> blocks (e.g., equation + units).
        // Render each separately since MathJax requires a single root element.
        const mathBlocks = eq.mathml.match(/<m:math[\s\S]*?<\/m:math>/g) || [];
        const parts = [];
        let remaining = eq.mathml;
        for (const block of mathBlocks) {
          const idx = remaining.indexOf(block);
          if (idx > 0) {
            const textBefore = remaining.substring(0, idx).trim();
            if (textBefore) parts.push(processInlineContent(textBefore, context));
          }
          let localizedBlock = localizeNumbersInMathML(block);
          localizedBlock = localizeMathMLText(localizedBlock, equationTextDictionary);
          parts.push(renderMathML(localizedBlock, true));
          remaining = remaining.substring(idx + block.length);
        }
        if (remaining.trim()) {
          parts.push(processInlineContent(remaining.trim(), context));
        }
        renderedMath = parts.join(' ');
      } else {
        // Process inline CNXML content (e.g., <emphasis>, <sub>, <sup>)
        renderedMath = processInlineContent(eq.mathml, context);
      }

      lines.push('      <tr>');
      lines.push(`        <td>${renderedMath}</td>`);
      lines.push('      </tr>');
    }

    lines.push('    </tbody>');
    lines.push('  </table>');
  }

  lines.push('</section>');

  return lines.join('\n');
}

/**
 * Write key equations HTML to file.
 */
function writeKeyEquations(chapter, track, html) {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const filename = `${chapter}-key-equations.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

// =====================================================================
// CHAPTER GLOSSARY COMPILATION
// =====================================================================

/**
 * Extract glossary definitions from all modules in a chapter.
 * Returns array of { id, term, meaningContent, moduleId } sorted alphabetically (Icelandic).
 */
function extractChapterGlossary(chapter, modules, track) {
  const chapterDir = formatChapterDir(chapter);
  const definitions = [];

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);

    if (!fs.existsSync(modulePath)) {
      continue;
    }

    const cnxml = fs.readFileSync(modulePath, 'utf-8');

    const glossaryMatch = cnxml.match(/<glossary>([\s\S]*?)<\/glossary>/);
    if (!glossaryMatch) continue;

    const defs = extractNestedElements(glossaryMatch[1], 'definition');
    for (const def of defs) {
      // Use [\s\S]*? so terms containing <m:math> or <emphasis> children are captured.
      const termMatch = def.content.match(/<term>([\s\S]*?)<\/term>/);
      const meaningMatch = def.content.match(/<meaning[^>]*>([\s\S]*?)<\/meaning>/);

      if (termMatch && meaningMatch) {
        definitions.push({
          id: def.id || null,
          term: stripTags(termMatch[1]).trim(), // plain text for sort / termsMap key
          termContent: termMatch[1].trim(), // raw inner HTML for rendering
          meaningContent: meaningMatch[1],
          moduleId,
        });
      }
    }
  }

  // Sort alphabetically using Icelandic collation
  const collator = new Intl.Collator('is');
  definitions.sort((a, b) => collator.compare(a.term, b.term));

  return definitions;
}

/**
 * Render compiled glossary as HTML definition list.
 */
function renderCompiledGlossary(chapter, definitions, context) {
  const lines = [];

  lines.push('<section class="glossary">');

  if (definitions.length === 0) {
    lines.push('  <p>Engin lykilhugtök í þessum kafla.</p>');
  } else {
    lines.push('  <dl>');

    for (const def of definitions) {
      const termHtml = processInlineContent(def.termContent || def.term, context);
      const meaning = processInlineContent(def.meaningContent, context);
      // data-en keyed on the DEFINITION's own module. glossaryContext is
      // chapter-wide and carries no moduleId, but every def does (stamped by
      // extractChapterGlossary), and definition ids are unique within a chapter,
      // so this join is unambiguous.
      // 🔴 The lookup lives HERE and not inside processInlineContent: this page
      // emits <dt>, never <dfn>, so routing it through the inline path would emit
      // ZERO data-en on the key-terms page while every module page looked correct
      // — a partial success that reads as a success.
      const defMap =
        def.id && context && context.termEnglishByModule
          ? context.termEnglishByModule.get(def.moduleId)
          : null;
      const defEn = defMap && typeof defMap[def.id] === 'string' ? defMap[def.id] : '';
      const enAttr = defEn ? ` data-en="${escapeAttr(defEn)}"` : '';
      lines.push(`    <dt${def.id ? ` id="${escapeAttr(def.id)}"` : ''}${enAttr}>${termHtml}</dt>`);
      lines.push(`    <dd>${meaning}</dd>`);
    }

    lines.push('  </dl>');
  }

  lines.push('</section>');

  return lines.join('\n');
}

/**
 * Write compiled glossary HTML to file.
 */
function writeCompiledGlossary(chapter, track, html) {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const filename = `${chapter}-key-terms.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

// =====================================================================
// SECTION SUMMARY COMPILATION
// =====================================================================

/**
 * Extract section summaries from all modules in a chapter.
 * Returns array of { moduleId, sectionNumber, sectionTitle, summaryContent }
 */
function extractSectionSummaries(chapter, modules, moduleSections, track) {
  const chapterDir = formatChapterDir(chapter);
  const summariesByModule = [];

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);

    if (!fs.existsSync(modulePath)) {
      continue;
    }

    const cnxml = fs.readFileSync(modulePath, 'utf-8');

    // Extract summary section (avoid end-of-chapter summary by looking for non-EOC summaries)
    // Section summaries are within the main content, not at the end as separate sections
    const summaryPattern = /<section\s+[^>]*class="summary"[^>]*>([\s\S]*?)<\/section>/g;
    let summaryMatch;
    let foundSummary = false;

    while ((summaryMatch = summaryPattern.exec(cnxml)) !== null) {
      const summaryContent = summaryMatch[0]; // Full section tag

      // Skip if this looks like an end-of-chapter summary (usually the last module)
      // Section summaries have specific IDs and are in the middle of modules
      // We can distinguish by checking if there are other sections after this one
      const remainingContent = cnxml.substring(summaryMatch.index + summaryMatch[0].length);
      const hasMoreSections = /<section/.test(remainingContent);

      // Only include if this is likely a section summary (not EOC summary)
      // Section summaries typically come before other sections like key-equations, exercises
      if (hasMoreSections || !foundSummary) {
        const sectionInfo = moduleSections[moduleId];
        if (sectionInfo) {
          summariesByModule.push({
            moduleId,
            sectionNumber: `${chapter}.${sectionInfo.section}`,
            sectionTitle: sectionInfo.titleIs || sectionInfo.titleEn || '',
            summaryContent,
          });
          foundSummary = true;
          break; // Only take the first summary from each module
        }
      }
    }
  }

  return summariesByModule;
}

/**
 * Render compiled summary HTML (matching chapters 1-5 format).
 * Takes summaries from all sections and compiles them into one page.
 */
function renderCompiledSummary(chapter, summariesByModule, context) {
  const lines = [];

  lines.push('<!DOCTYPE html>');
  lines.push('<html lang="is">');
  lines.push('<head>');
  lines.push('  <meta charset="UTF-8">');
  lines.push('  <meta name="viewport" content="width=device-width, initial-scale=1.0">');
  lines.push(`  <title>Kafli ${chapter} - Samantekt</title>`);
  lines.push('  <link rel="stylesheet" href="/styles/content.css">');
  lines.push('</head>');
  lines.push('<body>');
  lines.push('  <article class="chapter-resource summary">');
  lines.push('    <header>');
  lines.push('      <h1>Samantekt</h1>');
  lines.push('    </header>');
  lines.push('    <main>');

  for (const summary of summariesByModule) {
    // Render the summary section content
    const { html } = context.renderCnxmlToHtml(
      `<?xml version="1.0"?><document xmlns="http://cnx.rice.edu/cnxml"><content>${summary.summaryContent}</content></document>`,
      { ...context.options, excludeSections: false }
    );

    // Extract just the section content (remove wrapper HTML)
    const sectionMatch = html.match(/<section[\s\S]*?<\/section>/);
    if (sectionMatch) {
      let sectionHtml = sectionMatch[0];

      // Replace the section class and add module ID
      sectionHtml = sectionHtml.replace(
        /<section([^>]*)class="summary"([^>]*)>/,
        `<section class="summary-section" id="summary-${summary.moduleId}">`
      );

      // Replace the h2 title with section number + title
      // If there's only one summary for the whole chapter (e.g., organic chemistry),
      // it's a chapter-wide summary — use generic header instead of section-specific
      if (summariesByModule.length === 1) {
        sectionHtml = sectionHtml.replace(/<h2[^>]*>.*?<\/h2>/, '');
      } else {
        sectionHtml = sectionHtml.replace(
          /<h2[^>]*>.*?<\/h2>/,
          `<h2>${summary.sectionNumber} ${summary.sectionTitle}</h2>`
        );
      }

      lines.push('      ' + sectionHtml);
    }
  }

  lines.push('    </main>');
  lines.push('  </article>');
  lines.push('</body>');
  lines.push('</html>');

  return lines.join('\n');
}

/**
 * Write compiled summary HTML to file.
 */
function writeCompiledSummary(chapter, track, html) {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Use single-digit naming for consistency with ch1-5
  const filename = `${chapter}-summary.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

// =====================================================================
// SECTION EXERCISES EXTRACTION AND RENDERING
// =====================================================================

/**
 * Extract exercise sections from all modules in a chapter.
 * Supports multiple exercise types per book (Chemistry has 'exercises',
 * Biology has 'multiple-choice'/'critical-thinking'/'visual-exercise',
 * Microbiology has 6 different types).
 *
 * Returns object keyed by exercise class:
 * {
 *   'multiple-choice': [{ moduleId, sectionNumber, sectionTitle, exercisesContent }, ...],
 *   'critical-thinking': [{ moduleId, sectionNumber, sectionTitle, exercisesContent }, ...],
 * }
 */
function extractSectionExercises(chapter, modules, moduleSections, track) {
  const chapterDir = formatChapterDir(chapter);

  // Determine which exercise section classes to look for
  const exerciseClasses = BOOK_CONFIG ? getExerciseSectionClasses(BOOK_SLUG) : [];
  // Fallback: always include 'exercises' for Chemistry-style books
  if (exerciseClasses.length === 0) {
    exerciseClasses.push('exercises');
  }

  const exercisesByType = {};
  for (const cls of exerciseClasses) {
    exercisesByType[cls] = [];
  }

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);
    if (!fs.existsSync(modulePath)) continue;

    const cnxml = fs.readFileSync(modulePath, 'utf-8');
    const sectionInfo = moduleSections[moduleId];
    if (!sectionInfo || sectionInfo.section === '0') continue;

    for (const exerciseClass of exerciseClasses) {
      const pattern = new RegExp(
        `<section\\s+[^>]*class="${exerciseClass}"[^>]*>[\\s\\S]*?<\\/section>`,
        'g'
      );
      let match;
      while ((match = pattern.exec(cnxml)) !== null) {
        exercisesByType[exerciseClass].push({
          moduleId,
          sectionNumber: `${chapter}.${sectionInfo.section}`,
          sectionTitle: sectionInfo.titleIs || sectionInfo.titleEn || '',
          exercisesContent: match[0],
          exerciseClass,
        });
        break; // Only take the first match per module per type
      }
    }
  }

  return exercisesByType;
}

/**
 * Check if exercise types in a book use separate slugs (separate files per type)
 * vs a single shared slug (combined file).
 *
 * @param {object} exercisesByType - Object keyed by exercise class
 * @returns {boolean} true if types should be rendered as separate files
 */
function exerciseTypesHaveSeparateSlugs(exercisesByType) {
  const slugs = new Set();
  for (const exerciseClass of Object.keys(exercisesByType)) {
    const cfg = BOOK_CONFIG?.endOfChapterSections?.[exerciseClass];
    if (cfg?.slug) slugs.add(cfg.slug);
  }
  return slugs.size > 1;
}

/**
 * Build a map of element ids that get relocated off their source module's
 * section page into a compiled end-of-chapter exercises page. The exercise
 * sections (and every id inside them — exercise/problem/solution/para ids) are
 * stripped from the module's section page and rendered onto `N-exercises`
 * (or `N-<type-slug>` for books with separate exercise files). Without this,
 * cross-references to that content resolve to the now-stripped section page and
 * 404 as dead anchors (handoff #3).
 *
 * Mirrors extractSectionExercises' classification (same class set, first-match
 * per module, section!=='0' guard) and writeCompiledExercises' slug choice so
 * the basenames match the files actually written.
 *
 * @returns {Map<string,string>} elementId → compiled page basename (e.g. "5-exercises")
 */
function buildRelocatedExerciseIds(chapter, modules, moduleSections, track) {
  const relocated = new Map();
  const chapterDir = formatChapterDir(chapter);

  const exerciseClasses = BOOK_CONFIG ? getExerciseSectionClasses(BOOK_SLUG) : [];
  if (exerciseClasses.length === 0) exerciseClasses.push('exercises');

  // Separate-slug books write one file per type; combined books share a single
  // "exercises" file. Match exerciseTypesHaveSeparateSlugs / writeCompiledExercises.
  const slugSet = new Set();
  for (const cls of exerciseClasses) {
    const cfg = BOOK_CONFIG?.endOfChapterSections?.[cls];
    if (cfg?.slug) slugSet.add(cfg.slug);
  }
  const separateSlugs = slugSet.size > 1;

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);
    if (!fs.existsSync(modulePath)) continue;
    const sectionInfo = moduleSections[moduleId];
    if (!sectionInfo || sectionInfo.section === '0') continue;

    const cnxml = fs.readFileSync(modulePath, 'utf-8');
    for (const exerciseClass of exerciseClasses) {
      const pattern = new RegExp(
        `<section\\s+[^>]*class="${exerciseClass}"[^>]*>[\\s\\S]*?<\\/section>`,
        'g'
      );
      const match = pattern.exec(cnxml); // first match only — mirrors extractSectionExercises
      if (!match) continue;

      const cfg = BOOK_CONFIG?.endOfChapterSections?.[exerciseClass];
      const slug = separateSlugs ? cfg?.slug || exerciseClass : 'exercises';
      const basename = `${chapter}-${slug}`;

      for (const m of match[0].matchAll(/\sid="([^"]+)"/g)) {
        relocated.set(m[1], basename);
      }
    }
  }

  return relocated;
}

/**
 * Render a single exercise type as a standalone page.
 * Used when exercise types have separate slugs (e.g., microbiology).
 *
 * @param {number} chapter - Chapter number
 * @param {string} exerciseClass - Exercise class name (e.g., 'multiple-choice')
 * @param {Array} exercisesForType - Array of module exercises for this type
 * @param {Map} chapterExerciseNumbers - Exercise numbering map
 * @param {object} context - Render context
 * @returns {string} Full HTML document for this exercise type
 */
function renderSingleTypeExercises(
  chapter,
  exerciseClass,
  exercisesForType,
  chapterExerciseNumbers,
  context
) {
  const typeConfig = BOOK_CONFIG?.endOfChapterSections?.[exerciseClass];
  const typeTitle = typeConfig?.titleIs || generateFallbackLabel(exerciseClass);
  const slug = typeConfig?.slug || exerciseClass;

  const lines = [];
  lines.push('<!DOCTYPE html>');
  lines.push('<html lang="is">');
  lines.push('<head>');
  lines.push('  <meta charset="UTF-8">');
  lines.push('  <meta name="viewport" content="width=device-width, initial-scale=1.0">');
  lines.push(`  <title>Kafli ${chapter} - ${typeTitle}</title>`);
  lines.push('  <link rel="stylesheet" href="/styles/content.css">');
  lines.push('</head>');
  lines.push('<body>');
  lines.push(
    `  <article class="chapter-resource exercises" data-exercise-type="${exerciseClass}">`
  );
  lines.push('    <header>');
  lines.push(`      <h1>${typeTitle}</h1>`);
  lines.push('    </header>');
  lines.push('    <main>');

  for (const exercises of exercisesForType) {
    const { html } = renderCnxmlToHtml(
      `<?xml version="1.0"?><document xmlns="http://cnx.rice.edu/cnxml"><content>${exercises.exercisesContent}</content></document>`,
      {
        ...context,
        verbose: false,
        lang: 'is',
        chapter,
        moduleId: exercises.moduleId,
        // Renders onto this type's standalone N-<slug> page (#3).
        currentPageBasename: `${chapter}-${slug}`,
        chapterExerciseNumbers,
        excludeSections: false,
        includeSolutions: false,
      }
    );

    const sectionMatch = html.match(/<section[\s\S]*?<\/section>/);
    if (sectionMatch) {
      let sectionHtml = sectionMatch[0];

      // Remove the original section title
      sectionHtml = sectionHtml.replace(/<h2[^>]*>[\s\S]*?<\/h2>/, '');

      // Replace the section class and add module info.
      // NOTE (R5-4): unlike renderCompiledExercises' identical-looking emit,
      // this one is intentionally NOT type-suffixed. This function only ever
      // renders ONE exerciseClass per call, each to its OWN standalone file
      // (the "separate slugs" path, e.g. microbiology) — so the bare id is
      // already unique within its document; there is no `hasMultipleTypes`
      // in scope here, and there is no sibling-duplicate-id to fix.
      const classRegex = new RegExp(`<section([^>]*)class="${exerciseClass}"([^>]*)>`);
      sectionHtml = sectionHtml.replace(
        classRegex,
        `<section class="exercises-section" id="exercises-${exercises.moduleId}" data-section="${exercises.sectionNumber}">`
      );

      // Add section title as h2 (top-level heading under the page h1)
      const titleHtml = `      <h2>${exercises.sectionNumber} ${exercises.sectionTitle}</h2>\n`;
      sectionHtml = sectionHtml.replace(/<section([^>]*)>/, `$&\n${titleHtml}`);

      lines.push(sectionHtml);
    }
  }

  lines.push('    </main>');
  lines.push('  </article>');
  lines.push('');
  lines.push('  <script type="application/json" id="page-data">');
  lines.push(
    escapeJsonForScript(`{
  "moduleId": "${chapter}-${slug}",
  "chapter": ${chapter},
  "section": "${chapter}.0",
  "title": "${typeTitle}",
  "equations": [],
  "terms": {}
}`)
  );
  lines.push('  </script>');
  lines.push('</body>');
  lines.push('</html>');

  return lines.join('\n');
}

/**
 * Render compiled exercises HTML.
 * Supports both single-type (Chemistry: 'exercises') and multi-type
 * (Biology/Microbiology: 'multiple-choice', 'critical-thinking', etc.).
 *
 * For multi-type books, each exercise type gets its own subsection with heading.
 *
 * @param {number} chapter - Chapter number
 * @param {object} exercisesByType - Object keyed by exercise class, each an array of module exercises
 * @param {Map} chapterExerciseNumbers - Exercise numbering map
 * @param {object} context - Render context
 */
function renderCompiledExercises(chapter, exercisesByType, chapterExerciseNumbers, context) {
  const lines = [];

  lines.push('<!DOCTYPE html>');
  lines.push('<html lang="is">');
  lines.push('<head>');
  lines.push('  <meta charset="UTF-8">');
  lines.push('  <meta name="viewport" content="width=device-width, initial-scale=1.0">');
  lines.push(`  <title>Kafli ${chapter} - Æfingar í lok kafla</title>`);
  lines.push('  <link rel="stylesheet" href="/styles/content.css">');
  lines.push('</head>');
  lines.push('<body>');
  lines.push('  <article class="chapter-resource exercises">');
  lines.push('    <header>');
  lines.push('      <h1>Æfingar í lok kafla</h1>');
  lines.push('    </header>');
  lines.push('    <main>');

  // Get ordered list of exercise types that have content
  const exerciseTypes = Object.entries(exercisesByType).filter(
    ([, exercises]) => exercises.length > 0
  );
  const hasMultipleTypes = exerciseTypes.length > 1;

  // Footnote bodies live in a separate <section class="footnotes"> that
  // renderCnxmlToHtml appends AFTER the exercise <section>. The single-section
  // slice below keeps the marker but drops that body, so collect the bodies
  // here and re-emit them once before </article> (otherwise the in-text
  // footnote refs become dead anchors — efnafraedi-2e 7/12-exercises).
  const footnoteItems = [];

  for (const [exerciseClass, exercisesForType] of exerciseTypes) {
    // Add type heading for multi-type books
    if (hasMultipleTypes) {
      const typeConfig = BOOK_CONFIG?.endOfChapterSections?.[exerciseClass];
      const typeTitle = typeConfig?.titleIs || generateFallbackLabel(exerciseClass);
      lines.push(`    <section class="exercise-type-group" data-exercise-type="${exerciseClass}">`);
      lines.push(`      <h2 class="exercise-type-heading">${typeTitle}</h2>`);
    }

    for (const exercises of exercisesForType) {
      // Render the exercises section content
      const { html } = renderCnxmlToHtml(
        `<?xml version="1.0"?><document xmlns="http://cnx.rice.edu/cnxml"><content>${exercises.exercisesContent}</content></document>`,
        {
          ...context,
          verbose: false,
          lang: 'is',
          chapter,
          moduleId: exercises.moduleId,
          // This content renders onto the combined N-exercises page, not the
          // source module's section page — so body refs (figures, sections)
          // resolve cross-page while sibling exercise refs stay same-page (#3).
          currentPageBasename: `${chapter}-exercises`,
          chapterExerciseNumbers,
          excludeSections: false,
          includeSolutions: false,
        }
      );

      // Salvage any footnote bodies before slicing out the exercise section
      // (they render in a trailing <section class="footnotes"> that the slice
      // would otherwise discard).
      const footnotesMatch = html.match(/<section class="footnotes">[\s\S]*?<\/section>/);
      if (footnotesMatch) {
        const itemPattern = /<li id="[^"]*"[\s\S]*?<\/li>/g;
        let liMatch;
        while ((liMatch = itemPattern.exec(footnotesMatch[0])) !== null) {
          footnoteItems.push(liMatch[0]);
        }
      }

      // Extract just the section content (remove wrapper HTML)
      const sectionMatch = html.match(/<section[\s\S]*?<\/section>/);
      if (sectionMatch) {
        let sectionHtml = sectionMatch[0];

        // Remove the original section title (we'll add our own with section number)
        sectionHtml = sectionHtml.replace(/<h2[^>]*>[\s\S]*?<\/h2>/, '');

        // Replace the section class and add module info
        const classRegex = new RegExp(`<section([^>]*)class="${exerciseClass}"([^>]*)>`);
        sectionHtml = sectionHtml.replace(
          classRegex,
          // Multi-type books (e.g. biology) compile several exercise classes
          // into this ONE file; a module with sections of more than one type
          // would otherwise emit sibling <section id="exercises-<moduleId>">
          // wrappers with the same id (invalid HTML, R5-4). Suffix with the
          // exercise class only when there's more than one type in play —
          // single-type books (chemistry) keep the legacy bare id
          // byte-identically (their compiled pages are already published).
          `<section class="exercises-section" id="exercises-${exercises.moduleId}${hasMultipleTypes ? `-${exerciseClass}` : ''}" data-section="${exercises.sectionNumber}">`
        );

        // For single-type books, add section title as h3; for multi-type, use h3 under the type h2
        const headingTag = hasMultipleTypes ? 'h3' : 'h2';
        const titleHtml = `      <${headingTag}>${exercises.sectionNumber} ${exercises.sectionTitle}</${headingTag}>\n`;
        sectionHtml = sectionHtml.replace(/<section([^>]*)>/, `$&\n${titleHtml}`);

        lines.push(sectionHtml);
      }
    }

    if (hasMultipleTypes) {
      lines.push('    </section>');
    }
  }

  lines.push('    </main>');

  if (footnoteItems.length > 0) {
    lines.push('<section class="footnotes">');
    lines.push('  <h2>Neðanmálsgreinar</h2>');
    lines.push('  <ol class="footnotes-list">');
    for (const item of footnoteItems) lines.push(`    ${item}`);
    lines.push('  </ol>');
    lines.push('</section>');
  }

  lines.push('  </article>');
  lines.push('');
  lines.push(`  <script type="application/json" id="page-data">`);
  lines.push(
    escapeJsonForScript(`{
  "moduleId": "${chapter}-exercises",
  "chapter": ${chapter},
  "section": "${chapter}.0",
  "title": "Æfingar í lok kafla",
  "equations": [],
  "terms": {}
}`)
  );
  lines.push('  </script>');
  lines.push('</body>');
  lines.push('</html>');

  return lines.join('\n');
}

/**
 * Write compiled exercises HTML to file.
 * @param {number} chapter - Chapter number
 * @param {string} track - Track name ('faithful' or 'mt-preview')
 * @param {string} html - HTML content
 * @param {string} [slug='exercises'] - Filename slug (e.g., 'exercises', 'multiple-choice')
 */
function writeCompiledExercises(chapter, track, html, slug = 'exercises') {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Use single-digit naming for consistency with ch1-5
  const filename = `${chapter}-${slug}.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

// =====================================================================
// ANSWER KEY EXTRACTION AND RENDERING
// =====================================================================

/**
 * Extract all solutions from exercises across all chapter modules.
 * Returns array of { moduleId, sectionTitle, answers: [{ id, number, content }] }
 */
function extractAnswerKey(chapter, modules, moduleSections, track) {
  const chapterDir = formatChapterDir(chapter);
  const answersByModule = [];
  let exerciseNumber = 0;

  for (const moduleId of modules) {
    const modulePath = translatedCnxmlPath(track, chapterDir, moduleId);

    if (!fs.existsSync(modulePath)) {
      continue;
    }

    const cnxml = fs.readFileSync(modulePath, 'utf-8');
    const moduleAnswers = [];

    // Extract all exercises with solutions (item 10/RV-3: attrs-anywhere via
    // scanBlocks, so a type=-first exercise like <exercise type="…" id="…">
    // is no longer silently dropped from the answer key). Body slice keeps
    // today's semantics: the first `</exercise>` after the opening tag.
    for (const exr of scanBlocks(cnxml, 'exercise')) {
      exerciseNumber++;
      const openEnd = cnxml.indexOf('>', exr.index) + 1;
      const closeIdx = cnxml.indexOf('</exercise>', openEnd);
      if (closeIdx === -1) continue;
      const exerciseContent = cnxml.slice(openEnd, closeIdx);

      const solutionMatch = exerciseContent.match(/<solution\s+id="[^"]*">([\s\S]*?)<\/solution>/);
      if (solutionMatch) {
        moduleAnswers.push({ id: exr.id, number: exerciseNumber, content: solutionMatch[1] });
      }
    }

    // Only add module if it has answers
    if (moduleAnswers.length > 0) {
      const sectionInfo = moduleSections[moduleId];
      const sectionTitle = sectionInfo
        ? `${chapter}.${sectionInfo.section} ${sectionInfo.titleIs}`
        : `Module ${moduleId}`;

      answersByModule.push({
        moduleId,
        sectionTitle,
        answers: moduleAnswers,
      });
    }
  }

  return answersByModule;
}

/**
 * Render answer key HTML.
 */
function renderAnswerKey(chapter, answersByModule, context) {
  const { renderCnxmlToHtml } = context;
  const chapterStr = formatChapterOutput(chapter);

  let html = `<!DOCTYPE html>
<html lang="is">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Kafli ${chapter} - Svör við æfingum</title>
  <link rel="stylesheet" href="/styles/content.css">
</head>
<body>
  <article class="chapter-resource answer-key">
    <header>
      <h1>Svör við æfingum</h1>
    </header>
    <main>
`;

  for (const module of answersByModule) {
    html += `      <section class="answers-section">
        <h2>${module.sectionTitle}</h2>
        <div class="answers-list">
`;

    for (const answer of module.answers) {
      // Wrap solution content in minimal CNXML document for rendering
      const cnxmlDoc = `<?xml version="1.0"?>
<document xmlns="http://cnx.rice.edu/cnxml">
  <content>
    ${answer.content}
  </content>
</document>`;

      // Render solution content to HTML
      const { html: answerHtml } = renderCnxmlToHtml(cnxmlDoc, context.options);

      // Extract just the content (remove wrapper tags)
      const contentMatch = answerHtml.match(/<main>([\s\S]*?)<\/main>/);
      const answerContent = contentMatch ? contentMatch[1].trim() : answerHtml;

      html += `          <div class="answer-entry" id="${answer.id}" data-exercise-id="${answer.id}" data-exercise-number="${answer.number}">
            ${answerContent}
          </div>
`;
    }

    html += `        </div>
      </section>
`;
  }

  const answerKeyPageData = escapeJsonForScript(`{
  "moduleId": "${chapterStr}-answer-key",
  "chapter": ${chapter},
  "section": "${chapter}.0",
  "title": "Svör við æfingum",
  "equations": [],
  "terms": {}
}`);
  html += `    </main>
  </article>
  <script type="application/json" id="page-data">
${answerKeyPageData}
  </script>
</body>
</html>
`;

  return html;
}

/**
 * Write answer key HTML to file.
 */
function writeAnswerKey(chapter, track, html) {
  const chapterStr = formatChapterOutput(chapter);
  const trackDir = track === 'faithful' ? 'faithful' : 'mt-preview';
  const outputDir = path.join(BOOKS_DIR, '05-publication', trackDir, 'chapters', chapterStr);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Use single-digit naming for consistency with ch1-5
  const filename = `${chapter}-answer-key.html`;
  const outputPath = path.join(outputDir, filename);

  writeHtmlPage(outputPath, html, chapter);

  return outputPath;
}

/**
 * Key-terms fallback items (item 10/#22): newer-OpenStax books (organic) have
 * no per-module <glossary>; the chapter key-terms page is built from
 * <section class="key-terms"> link items. Appendix-document links route
 * through resolveCrossModuleHref (→ /vidauki/{letter}/[#target]); every other
 * link keeps the pre-existing section-URL construction byte-identical
 * (characterized by test — the resolver's general path is NOT adopted here to
 * avoid changing organic's working URLs).
 * @param {string} sectionInner - inner content of the key-terms <section>
 * @param {{sectionSlugFor: (moduleId: string) => string, bookSlug: string,
 *          chapterStr: string, appendixResolution: object}} opts
 * @returns {string[]} rendered <li> lines
 */
function buildKeyTermsItems(sectionInner, opts) {
  const items = extractNestedElements(sectionInner, 'item');
  const termLines = [];
  for (const item of items) {
    const linkMatch = item.content.match(
      /<link\s+document="([^"]+)"(?:\s+target-id="([^"]+)")?[^>]*>([^<]+)<\/link>/
    );
    if (linkMatch) {
      const termText = linkMatch[3].trim();
      const linkModuleId = linkMatch[1];
      const linkTargetId = linkMatch[2] || null;
      const resolved = resolveCrossModuleHref(linkModuleId, linkTargetId, {
        ...opts.appendixResolution,
        moduleId: linkModuleId,
      });
      if (resolved.href && resolved.href.includes('/vidauki/')) {
        termLines.push(
          `<li><a href="${escapeAttr(resolved.href)}">${escapeHtml(termText)}</a></li>`
        );
      } else {
        const sectionSlug = opts.sectionSlugFor(linkModuleId);
        termLines.push(
          `<li><a href="/content/${opts.bookSlug}/chapters/${opts.chapterStr}/${sectionSlug}.html">${escapeHtml(termText)}</a></li>`
        );
      }
    } else {
      const plainText = item.content.replace(/<[^>]+>/g, '').trim();
      if (plainText) termLines.push(`<li>${escapeHtml(plainText)}</li>`);
    }
  }
  return termLines;
}

/**
 * The `<main>` block that replaces the static table on a book's periodic-table
 * appendix page (`book-config.json` `specialModules` → 'periodic-table'): a
 * button to the interactive table plus a plain-text fallback link.
 *
 * The fallback is the only line the PDFs show (vefur's print.css hides the
 * button), so its text is the full site address; vefur's print renderer turns
 * the root-relative href into an absolute one.
 *
 * @param {string} bookSlug - The book's slug; the interactive table lives at `/<bookSlug>/lotukerfi/`
 *   (the hrefs end in a slash, §C308; the visible address stays as a reader would type it).
 * @param {string[]} preservedIds - Element ids from the replaced content, kept as empty
 *   anchors so cross-references into the page (e.g. "viðauka A") still resolve.
 * @returns {string} The `<main>…</main>` HTML.
 */
function buildPeriodicTableMain(bookSlug, preservedIds) {
  const anchors = preservedIds
    .map((id) => `<span id="${id}" class="preserved-anchor"></span>`)
    .join('');
  return `<main>
${anchors}
<div style="text-align: center; padding: 2rem;">
  <h2>Gagnavirkt lotukerfi frumefna</h2>
  <p style="font-size: 1.1rem; margin: 1.5rem 0;">
    Skoðaðu gagnavirkt lotukerfi okkar þar sem þú getur séð nákvæmar upplýsingar um öll frumefni.
  </p>
  <a href="/${bookSlug}/lotukerfi/" class="periodic-table-link" style="display: inline-block; padding: 1rem 2rem; background-color: #0066cc; color: white; text-decoration: none; border-radius: 4px; font-size: 1.1rem; margin-top: 1rem;">
    Opna gagnavirka lotukerfið
  </a>
  <p style="margin-top: 2rem; color: #666;">
    <em>Einnig er hægt að nálgast lotukerfið beint á: <a href="/${bookSlug}/lotukerfi/">${READER_SITE_HOST}/${bookSlug}/lotukerfi</a></em>
  </p>
</div>
</main>`;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));

  // §C210: help and --book come BEFORE anything that reads the book. The config
  // load used to run first, so with no --book it reached path.join(null) and
  // crashed with a raw TypeError instead of printing usage or naming --book.
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  requireBook(args);

  BOOK_SLUG = args.book;
  BOOKS_DIR = `books/${args.book}`;
  RENDER_TRACK = args.track || 'mt-preview';
  configureImageMediaDirs();

  // Load book-specific rendering config
  BOOK_CONFIG = getBookRenderConfig(BOOK_SLUG);
  NOTE_TYPE_LABELS = BOOK_CONFIG.noteTypeLabels;
  TITLE_TRANSLATIONS = BOOK_CONFIG.titleTranslations;
  EMBED_MAP = loadEmbedMapping(BOOK_SLUG);

  if (args.chapter == null) {
    // NB: `== null` (not `!args.chapter`) so chapter 0 (the preface / ch00) is valid.
    console.error('Error: --chapter is required');
    printHelp();
    process.exit(1);
  }

  try {
    const modules = findChapterModules(args.chapter, args.track, args.module);
    const chapterDir = formatChapterDir(args.chapter);
    const chapterStr = formatChapterOutput(args.chapter);

    // ZERO-OWN-MODULES GUARD (chemistry faithful retirement, Decision 1, ruled
    // 2026-10-03) — before the pre-flight and the sweep, so a refusal deletes and
    // writes nothing. findChapterModules throws when the track's chapter directory
    // is ABSENT but returns [] when it exists and holds no .cnxml (e.g. only a
    // gitignored `*.cnxml.backup.*`, which `git rm -r` leaves behind). A
    // full-chapter render would then sweep 05-publication/<track>/chapters/NN/
    // and, for faithful, rebuild every rollup from mt-preview CNXML (the union
    // below) and rewrite rollups-complete — re-enabling vefur's overlay for a
    // retired track. --module renders (Vista + Birta) are untouched: their module
    // is checked to exist above, so they always have one of their own.
    if (!args.module && modules.length === 0) {
      throw new Error(
        `Refusing a full-chapter render (track ${args.track}, chapter ${args.chapter}): ` +
          `${path.join(BOOKS_DIR, '03-translated', args.track, chapterDir)} exists but holds ` +
          `no .cnxml module of its own. Rendering it would rebuild the published chapter ` +
          `without any ${args.track} input. NOTHING was deleted or written. ` +
          `To render it, inject this track's modules first; for a retired track, remove ` +
          `the leftover directory instead (it holds only backups).`
      );
    }

    // §C145 ② PRE-FLIGHT — before the sweep below deletes every .html and every
    // .backup.* in the chapter directory. A refusal here costs nothing; the same
    // refusal after the sweep costs the chapter its published pages.
    assertNoMarkerResidueInInputs(modules, args.track, chapterDir);

    // §C9 — snapshot filename → module id BEFORE anything is deleted or written. This is
    // the only moment both the old and the new file sets are knowable, and for a full-chapter
    // render it MUST precede the sweep below, which unlinks every .html and would otherwise
    // destroy the old→new information permanently.
    const outputDir = path.join(BOOKS_DIR, '05-publication', args.track, 'chapters', chapterStr);
    const preRenderSnapshot = snapshotModuleIds(outputDir);

    // Clean stale HTML files before rendering (full chapter only, not single-module).
    // Also sweep editor/pipeline artifacts (safeWrite `.backup.*`, stray `.pre-fix-*`,
    // `.bak`, leftover `.tmp.*`) so they never accumulate in — or get synced from —
    // the publication directory (handoff #9).
    if (!args.module) {
      if (fs.existsSync(outputDir)) {
        const all = fs.readdirSync(outputDir);
        const html = all.filter((f) => f.endsWith('.html'));
        const artifacts = all.filter((f) => isPublicationArtifact(f));
        for (const f of [...html, ...artifacts]) {
          fs.unlinkSync(path.join(outputDir, f));
        }
        if (html.length > 0) {
          console.log(`Cleaned ${html.length} existing HTML file(s) from ${chapterStr}/`);
        }
        if (artifacts.length > 0) {
          console.log(`Cleaned ${artifacts.length} stale artifact file(s) from ${chapterStr}/`);
        }
      }
    }

    // Build module sections map from structure + segment files
    const moduleSections = buildModuleSections(BOOK_SLUG, args.chapter);

    // Per-module English term maps for data-en. Loaded once per chapter; the
    // loader keys on each manifest's own moduleId, so a wrong-module map is
    // REFUSED rather than joined — `term-0000N` restarts in every module, so a
    // mis-keyed map hits with wrong English rather than missing (§C82 L144).
    const termEnglish = loadChapterTermEnglish(BOOK_SLUG, formatChapterDir(args.chapter));

    // Appendix id → { letter, basename } lookup, so a chapter→appendix cross-ref
    // resolves to the appendix landing URL (A1). moduleLetters is built for every
    // chapter — the appendices pass itself consumes it for per-letter table
    // numbers (R4-3). Only idMap is emptied while rendering the appendices, so
    // within-appendix target-id links stay same-page instead of landing-URL.
    const appendixMaps = buildAppendixIdMap(BOOK_SLUG, args.track);
    const appendixIdMap = args.chapter === 'appendices' ? new Map() : appendixMaps.idMap;
    const appendixModuleLetters = appendixMaps.moduleLetters;

    // The fields both appendix branches of resolveCrossModuleHref need (#18/#19).
    // Defined once and spread into every appendix-capable render context so the
    // set cannot drift across the many context literals main() builds.
    const appendixResolution = { bookSlug: BOOK_SLUG, appendixIdMap, appendixModuleLetters };

    // Load equation text translation dictionary
    const equationTextDictionary = loadEquationTextDictionary(BOOK_SLUG);

    // Build chapter-wide figure/table/example/equation number maps across ALL modules
    // This enables cross-module references (e.g., 5-2 referencing a table in 5-1)
    const chapterFigureNumbers = new Map();
    const chapterTableNumbers = new Map();
    const chapterEquationNumbers = new Map();
    const chapterExampleNumbers = new Map();
    const chapterExerciseNumbers = new Map();
    const chapterSectionTitles = new Map(); // section ID -> title text
    // Map<elementId, moduleId[]> — registry of every id-bearing element across the chapter.
    // Used by cnxml-elements.js to rewrite cross-module fragment-only links (e.g. <link target-id="X"/>
    // where X lives in a different module than the one currently rendering). Stores arrays because
    // some books (e.g. lifraen-efnafraedi) reuse element ids across modules within one chapter.
    const chapterIdToModule = new Map();
    const addId = (id, modId) => {
      if (!id) return;
      const owners = chapterIdToModule.get(id);
      if (owners) {
        if (!owners.includes(modId)) owners.push(modId);
      } else {
        chapterIdToModule.set(id, [modId]);
      }
    };
    // Chapter-wide module set for numbering maps and rollups. For the faithful
    // track this is the UNION of reviewed modules and the complete mt-preview
    // baseline, so rollups and cross-chapter numbering cover every section, not
    // just the reviewed ones (#1). translatedCnxmlPath supplies the mt-preview
    // CNXML for the unreviewed members. Per-module section pages still iterate
    // the faithful-only `modules` list, so the overlay model is preserved.
    const allModuleSet = new Set(findChapterModules(args.chapter, args.track));
    if (args.track === 'faithful') {
      try {
        for (const m of findChapterModules(args.chapter, 'mt-preview')) allModuleSet.add(m);
      } catch {
        /* no mt-preview baseline for this chapter — faithful stands alone */
      }
    }
    // Sort modules by section number so numbering follows chapter order, not filename order
    const allModules = [...allModuleSet].sort((a, b) => {
      const secA = moduleSections[a] ? moduleSections[a].section : 999;
      const secB = moduleSections[b] ? moduleSections[b].section : 999;
      return secA - secB;
    });
    let chapterFigCounter = 0;
    let chapterTableCounter = 0;
    let chapterEquationCounter = 0;
    let chapterExampleCounter = 0;
    let chapterExerciseCounter = 0;

    for (const modId of allModules) {
      const modPath = translatedCnxmlPath(args.track, chapterDir, modId);
      const modCnxml = fs.readFileSync(modPath, 'utf-8');

      // R4-3 (+ its figure/example/equation siblings): in the appendices pass
      // every numbered element gets a per-letter, per-module-reset label
      // ("B1", "E1", …) instead of the continuous "appendices.N". Computed here,
      // above the figure loop, so all four element types below share one scheme.
      const isAppendixChapter = args.chapter === 'appendices';
      const appendixLetter = isAppendixChapter ? appendixModuleLetters.get(modId) : null;
      let appendixFigCounter = 0; // each resets every modId iteration
      let appendixTableCounter = 0;
      let appendixExampleCounter = 0;
      let appendixEquationCounter = 0;

      // Use composite keys (moduleId:elementId) because some books (e.g., lifraen-efnafraedi)
      // reuse IDs like fig-00001, exam-00001 across modules within the same chapter.
      for (const fig of scanBlocks(modCnxml, 'figure')) {
        // Register EVERY figure id (link resolution must not change); number
        // only the non-unnumbered ones (item 10/RV-3 — organic's class-first
        // and unnumbered figures).
        addId(fig.id, modId);
        if (fig.unnumbered) continue;
        let num;
        if (isAppendixChapter && appendixLetter) {
          appendixFigCounter++;
          num = formatElementNumber('appendices', appendixLetter, appendixFigCounter);
        } else {
          chapterFigCounter++;
          num = formatElementNumber(args.chapter, null, chapterFigCounter);
        }
        chapterFigureNumbers.set(`${modId}:${fig.id}`, num);
      }

      // R4-2: skip numbering for class="unnumbered" tables (but addId still runs,
      // unconditionally, below — the id registry drives link resolution and must
      // not change).
      for (const tbl of scanBlocks(modCnxml, 'table')) {
        if (!tbl.unnumbered) {
          let num;
          if (isAppendixChapter && appendixLetter) {
            appendixTableCounter++;
            num = formatElementNumber('appendices', appendixLetter, appendixTableCounter);
          } else {
            chapterTableCounter++;
            num = formatElementNumber(args.chapter, null, chapterTableCounter);
          }
          chapterTableNumbers.set(`${modId}:${tbl.id}`, num);
        }
        addId(tbl.id, modId);
      }

      for (const ex of scanBlocks(modCnxml, 'example')) {
        let num;
        if (isAppendixChapter && appendixLetter) {
          appendixExampleCounter++;
          num = formatElementNumber('appendices', appendixLetter, appendixExampleCounter);
        } else {
          chapterExampleCounter++;
          num = formatElementNumber(args.chapter, null, chapterExampleCounter);
        }
        chapterExampleNumbers.set(`${modId}:${ex.id}`, num);
        addId(ex.id, modId);
      }

      // Build numbered equation map (skip unnumbered)
      for (const eq of scanBlocks(modCnxml, 'equation')) {
        // Register every equation id (numbered or not) so cross-page links to
        // unnumbered equations also resolve.
        addId(eq.id, modId);
        if (eq.unnumbered) continue;
        let num;
        if (isAppendixChapter && appendixLetter) {
          appendixEquationCounter++;
          num = formatElementNumber('appendices', appendixLetter, appendixEquationCounter);
        } else {
          chapterEquationCounter++;
          num = formatElementNumber(args.chapter, null, chapterEquationCounter);
        }
        chapterEquationNumbers.set(`${modId}:${eq.id}`, num);
      }

      // Build section title map for cross-reference resolution
      const secPattern = /<section\s+id="([^"]+)"[^>]*>\s*<title>([\s\S]*?)<\/title>/g;
      let sm;
      while ((sm = secPattern.exec(modCnxml)) !== null) {
        // Strip any inline markup from the title text
        const titleText = sm[2].replace(/<[^>]+>/g, '').trim();
        chapterSectionTitles.set(sm[1], titleText);
        addId(sm[1], modId);
      }

      // Also capture example/note IDs with titles
      // OpenStax CNXML has titles either directly under <example> or inside a nested <para>:
      //   <example id="..."><title>...</title>            (direct)
      //   <example id="..."><para id="..."><title>...</title>  (nested in para)
      // (Deliberately preserves today's latent "first title anywhere after the
      // tag" semantics — tightening it is out of scope; the corpus has no
      // consumed-example shape (verified 2026-07-17); the divergence class
      // only adds entries the old regex's match-consumption skipped.)
      for (const ex of scanBlocks(modCnxml, 'example')) {
        const tail = modCnxml.slice(ex.index);
        const tm2 = tail.match(/<title>([\s\S]*?)<\/title>/);
        if (!tm2) continue;
        const titleText = tm2[1].replace(/<[^>]+>/g, '').trim();
        chapterSectionTitles.set(ex.id, titleText);
        // (id already registered by the example loop above)
      }

      const notePattern = /<note\s+[^>]*id="([^"]+)"[^>]*>\s*<title>([\s\S]*?)<\/title>/g;
      let nm;
      while ((nm = notePattern.exec(modCnxml)) !== null) {
        const titleText = nm[2].replace(/<[^>]+>/g, '').trim();
        chapterSectionTitles.set(nm[1], titleText);
        addId(nm[1], modId);
      }

      // Build chapter-wide exercise number map
      for (const exr of scanBlocks(modCnxml, 'exercise')) {
        chapterExerciseCounter++;
        chapterExerciseNumbers.set(
          `${modId}:${exr.id}`,
          `${args.chapter}.${chapterExerciseCounter}`
        );
        addId(exr.id, modId);
      }

      // Also register para ids (used as anchor targets in some cross-references).
      const paraPattern = /<para\s+[^>]*id="([^"]+)"/g;
      let pm;
      while ((pm = paraPattern.exec(modCnxml)) !== null) {
        addId(pm[1], modId);
      }
    }

    if (args.verbose) {
      console.error(
        `Chapter-wide maps: ${chapterFigureNumbers.size} figures, ${chapterTableNumbers.size} tables, ${chapterEquationNumbers.size} equations, ${chapterExampleNumbers.size} examples, ${chapterExerciseNumbers.size} exercises`
      );
    }

    // Ids relocated into compiled end-of-chapter pages (exercises). Chapter-wide:
    // a reference in one module may point at an exercise compiled from another,
    // so this must be built across all modules before any page renders (#3).
    const relocatedIds = buildRelocatedExerciseIds(
      args.chapter,
      allModules,
      moduleSections,
      args.track
    );
    if (args.verbose && relocatedIds.size > 0) {
      console.error(`Relocated exercise ids: ${relocatedIds.size}`);
    }

    const writtenFiles = []; // Track files written in this render pass for cleanup on failure
    const failedModules = [];

    // §C9 — moduleId → basename written this pass. Only real modules go in here; the
    // end-of-chapter rollups below carry no data-module-id and have fixed, title-independent
    // names, so they cannot rename and must not be tracked.
    const renderedModules = new Map();

    try {
      for (const moduleId of modules) {
        try {
          // Fresh MJX-N id space per page so an edit to one module doesn't churn
          // the equation ids on every later page in the chapter (#14).
          resetMathJaxIds();
          if (args.verbose) {
            console.error(`Rendering: ${moduleId}`);
          }

          const cnxmlPath = translatedCnxmlPath(args.track, chapterDir, moduleId);
          const cnxml = fs.readFileSync(cnxmlPath, 'utf-8');
          // H3 item 1: the module's English source keys its ruled para-titles.
          // A missing source is printed, never silent (it only means MT headings).
          const sourceCnxml = readSourceCnxml(BOOKS_DIR, chapterDir, moduleId);
          if (!sourceCnxml) {
            console.log(
              `  source: no 01-source/${chapterDir}/${moduleId}.cnxml — para-titles render as translated`
            );
          }

          const renderResult = renderCnxmlToHtml(cnxml, {
            verbose: args.verbose,
            lang: args.lang,
            chapter: args.chapter,
            moduleId,
            // THIS module's map only — never the chapter-wide union.
            termEnglish: termEnglish.byModule.get(moduleId) || null,
            sourceCnxml,
            moduleSections,
            chapterFigureNumbers,
            chapterTableNumbers,
            chapterEquationNumbers,
            chapterExampleNumbers,
            chapterExerciseNumbers,
            chapterSectionTitles,
            chapterIdToModule,
            ...appendixResolution,
            relocatedIds,
            equationTextDictionary,
          });
          let html = renderResult.html;

          // §4.3: a missing key degrades to no attribute, and a SILENT drop is this
          // project's recurring failure — so the absence is counted and printed.
          // 🔴 Denominator is `<dfn id>`, not `<dfn>`: an id-less <dfn> structurally
          // CANNOT be keyed (2 such <term> exist in READ-ONLY chemistry source and no
          // id join will ever reach them), so counting them would report a permanent
          // shortfall as a defect.
          // ⚠️ Never mix units here — this counts RENDERED ELEMENTS, not the <term>
          // elements in CNXML. The two differ and the plan already shipped one bug
          // from transposing them.
          {
            const dfnWithId = (html.match(/<dfn\s+id="/g) || []).length;
            const dfnWithEn = (html.match(/<dfn[^>]*\sdata-en="/g) || []).length;
            if (dfnWithId > 0) {
              const stale =
                termEnglish.state.get(moduleId) === 'key-absent'
                  ? ` — manifest has no termEnglish (re-run: node tools/cnxml-extract.js --book ${BOOK_SLUG} --chapter ${args.chapter})`
                  : '';
              console.log(`  terms: ${dfnWithEn}/${dfnWithId} <dfn id> carry data-en${stale}`);
            }
          }
          const pageData = renderResult.pageData;

          // Special handling for Periodic Table appendix
          // Replace static image with link to interactive periodic table
          if (BOOK_CONFIG?.specialModules?.[moduleId] === 'periodic-table') {
            const mainContentMatch = html.match(/(<main>)([\s\S]*?)(<\/main>)/);
            if (mainContentMatch) {
              // Preserve any element ids from the original rendered content so
              // cross-references from chapter text (e.g. <a href="#fs-idm…">viðauka A</a>)
              // still resolve to a real anchor on this page.
              const preservedIds = Array.from(
                new Set(
                  Array.from(mainContentMatch[2].matchAll(/\sid="([^"]+)"/g)).map((m) => m[1])
                )
              ).filter((id) => id !== 'title' && id !== 'page-data');
              const newMainContent = buildPeriodicTableMain(BOOK_SLUG, preservedIds);
              html = html.replace(/(<main>)[\s\S]*?(<\/main>)/, newMainContent);
            }
          }

          // Validate output is non-empty
          if (!html || html.trim().length < 100) {
            console.error(
              `  ERROR: Rendered HTML for ${moduleId} is empty or too short (${html?.length || 0} chars)`
            );
          }

          const outputPath = writeOutput(args.chapter, moduleId, args.track, html, moduleSections);
          writtenFiles.push(outputPath);
          renderedModules.set(moduleId, path.basename(outputPath));

          console.log(`${moduleId}: Rendered to HTML`);
          console.log(`  → ${outputPath}`);

          // Report equation render stats from pageData context
          // Extract render stats from the context that was used
          const renderStats = pageData._renderStats;
          if (renderStats && renderStats.equations > 0) {
            if (renderStats.failures.length > 0) {
              console.error(
                `  Equations: ${renderStats.success}/${renderStats.equations} rendered OK, ${renderStats.failures.length} FAILED`
              );
              for (const f of renderStats.failures.slice(0, 3)) {
                console.error(
                  `    - ${f.id || 'unknown'}: ${f.reason}${f.latex ? ` (${f.latex})` : ''}`
                );
              }
            } else if (args.verbose) {
              console.log(
                `  Equations: ${renderStats.success}/${renderStats.equations} rendered OK`
              );
            }
          }
        } catch (moduleErr) {
          // Per-module fail-loud (spec §6): a malformed/unrenderable module is
          // skipped — its previously published file stays in place — the rest of
          // the chapter renders, and the run exits non-zero. A throw here must
          // not reach the chapter-wide catch, which would roll back GOOD pages.
          console.error(`  ERROR: ${moduleId} failed to render — skipped: ${moduleErr.message}`);
          failedModules.push(moduleId);
          continue;
        }
      }

      if (failedModules.length > 0) {
        console.error(
          `Render incomplete: ${failedModules.length} module(s) failed and were skipped: ${failedModules.join(', ')}`
        );
        process.exitCode = 1;
      }

      // Extract and render end-of-chapter sections from the last module
      if (modules.length > 0) {
        const lastModuleId = modules[modules.length - 1];
        const lastModulePath = translatedCnxmlPath(args.track, chapterDir, lastModuleId);
        const lastModuleCnxml = fs.readFileSync(lastModulePath, 'utf-8');

        const endOfChapterSections = extractEndOfChapterSections(lastModuleCnxml);

        if (endOfChapterSections.length > 0 && args.verbose) {
          console.log(`\nFound ${endOfChapterSections.length} end-of-chapter section(s)`);
        }

        for (const section of endOfChapterSections) {
          if (section.class === 'glossary') continue; // compiled from all modules below
          if (args.verbose) {
            console.log(`Rendering: ${section.titleIs} (${section.slug})`);
          }

          const html = renderEndOfChapterSection(section, {
            renderCnxmlToHtml,
            options: {
              verbose: args.verbose,
              lang: args.lang,
              chapter: args.chapter,
              moduleId: `${chapterStr}-${section.slug}`,
              moduleSections,
              chapterFigureNumbers,
              chapterTableNumbers,
              chapterExampleNumbers,
              chapterExerciseNumbers,
              chapterSectionTitles,
              chapterIdToModule,
              ...appendixResolution,
              equationTextDictionary,
            },
          });

          const outputPath = writeEndOfChapterSection(args.chapter, section, args.track, html);
          writtenFiles.push(outputPath);

          console.log(`${section.titleIs}: Rendered to HTML`);
          console.log(`  → ${outputPath}`);
        }
      }

      // Extract and render compiled glossary from all modules
      if (args.verbose) {
        console.log('\nExtracting glossary definitions...');
      }

      const chapterGlossary = extractChapterGlossary(args.chapter, allModules, args.track);

      if (chapterGlossary.length > 0) {
        if (args.verbose) {
          console.log(
            `Found ${chapterGlossary.length} definition(s) across ${allModules.length} module(s)`
          );
        }

        const glossaryContext = {
          ...appendixResolution,
          chapter: args.chapter,
          figures: {},
          tables: {},
          examples: {},
          terms: {},
          footnotes: [],
          equationTextDictionary,
          // Chapter-wide Map<moduleId, {id: english}> — read ONLY by
          // renderCompiledGlossary, which keys each <dt> on its own def.moduleId.
          // Deliberately a DIFFERENT field and shape from context.termEnglish
          // (a flat map for one module) so the two cannot be confused: a flat
          // chapter merge would hit with another module's English.
          termEnglishByModule: termEnglish.byModule,
        };

        const glossaryContentHtml = renderCompiledGlossary(
          args.chapter,
          chapterGlossary,
          glossaryContext
        );

        // Same rule as the per-module line: count RENDERED ELEMENTS, denominator
        // `<dt id>`. This page emits <dt>, never <dfn>.
        {
          const dtWithId = (glossaryContentHtml.match(/<dt\s+id="/g) || []).length;
          const dtWithEn = (glossaryContentHtml.match(/<dt[^>]*\sdata-en="/g) || []).length;
          if (dtWithId > 0) {
            console.log(`  key-terms: ${dtWithEn}/${dtWithId} <dt id> carry data-en`);
          }
        }

        // Build terms map for pageData
        const termsMap = {};
        for (const def of chapterGlossary) {
          termsMap[def.term] = stripTags(def.meaningContent).trim();
        }

        const fullGlossaryHtml = buildHtmlDocument({
          title: 'Lykilhugtök',
          lang: args.lang,
          content: glossaryContentHtml,
          pageData: {
            moduleId: `${chapterStr}-key-terms`,
            chapter: args.chapter,
            section: `${args.chapter}.0`,
            title: 'Lykilhugtök',
            equations: [],
            terms: termsMap,
          },
          sectionNumber: `${args.chapter}.0`,
          isIntro: true,
        });

        const glossaryPath = writeCompiledGlossary(args.chapter, args.track, fullGlossaryHtml);
        writtenFiles.push(glossaryPath);

        console.log(`Lykilhugtök: Rendered ${chapterGlossary.length} definitions to HTML`);
        console.log(`  → ${glossaryPath}`);
      } else if (args.verbose) {
        console.log('No glossary definitions found in this chapter');
      }

      // Fallback: if no <glossary> definitions found, check for <section class="key-terms">
      // (used by newer OpenStax books like Organic Chemistry)
      if (chapterGlossary.length === 0) {
        const lastModuleId = allModules[allModules.length - 1];
        const lastModulePath = translatedCnxmlPath(args.track, chapterDir, lastModuleId);

        if (fs.existsSync(lastModulePath)) {
          const lastCnxml = fs.readFileSync(lastModulePath, 'utf-8');
          const keyTermsMatch = lastCnxml.match(
            /<section\s+[^>]*class="key-terms"[^>]*>([\s\S]*?)<\/section>/
          );

          if (keyTermsMatch) {
            const termLines = buildKeyTermsItems(keyTermsMatch[1], {
              sectionSlugFor: (linkModuleId) => {
                const sectionInfo = moduleSections[linkModuleId];
                return sectionInfo
                  ? getOutputFilename(linkModuleId, args.chapter, moduleSections).replace(
                      '.html',
                      ''
                    )
                  : linkModuleId;
              },
              bookSlug: BOOK_SLUG,
              chapterStr,
              appendixResolution,
            });

            if (termLines.length > 0) {
              const keyTermsContentHtml =
                '<section class="key-terms-section">\n<h2>Lykilhugtök</h2>\n<ul class="key-terms-list">\n' +
                termLines.join('\n') +
                '\n</ul>\n</section>';

              const fullKeyTermsHtml = buildHtmlDocument({
                title: 'Lykilhugtök',
                lang: args.lang,
                content: keyTermsContentHtml,
                pageData: {
                  moduleId: `${chapterStr}-key-terms`,
                  chapter: args.chapter,
                  section: `${args.chapter}.0`,
                  title: 'Lykilhugtök',
                  equations: [],
                  terms: {},
                },
                sectionNumber: `${args.chapter}.0`,
                isIntro: true,
              });

              const keyTermsPath = writeCompiledGlossary(
                args.chapter,
                args.track,
                fullKeyTermsHtml
              );
              writtenFiles.push(keyTermsPath);
              console.log(
                `Lykilhugtök: Rendered ${termLines.length} linked terms to HTML (section-based fallback)`
              );
              console.log(`  → ${keyTermsPath}`);
            }
          }
        }
      }

      // Extract and render compiled summary (matching chapters 1-5 format)
      if (args.verbose) {
        console.log('\nExtracting section summaries...');
      }

      const summariesByModule = extractSectionSummaries(
        args.chapter,
        allModules,
        moduleSections,
        args.track
      );

      if (summariesByModule.length > 0) {
        const totalSummaries = summariesByModule.length;

        if (args.verbose) {
          console.log(`Found ${totalSummaries} section summary/summaries`);
        }

        const compiledSummaryHtml = renderCompiledSummary(args.chapter, summariesByModule, {
          renderCnxmlToHtml,
          options: {
            verbose: args.verbose,
            lang: args.lang,
            chapter: args.chapter,
            moduleId: `${chapterStr}-summary`,
            moduleSections,
            chapterFigureNumbers,
            chapterTableNumbers,
            chapterExampleNumbers,
            chapterExerciseNumbers,
            chapterSectionTitles,
            chapterIdToModule,
            ...appendixResolution,
            equationTextDictionary,
          },
        });

        const summaryPath = writeCompiledSummary(args.chapter, args.track, compiledSummaryHtml);
        writtenFiles.push(summaryPath);

        console.log('Samantekt: Rendered compiled summary to HTML');
        console.log(`  → ${summaryPath}`);
      } else if (args.verbose) {
        console.log('No section summaries found in this chapter');
      }

      // Extract and render answer key from all modules
      if (args.verbose) {
        console.log('\nExtracting answer key...');
      }

      const answersByModule = extractAnswerKey(
        args.chapter,
        allModules,
        moduleSections,
        args.track
      );

      if (answersByModule.length > 0) {
        const totalAnswers = answersByModule.reduce((sum, m) => sum + m.answers.length, 0);

        if (args.verbose) {
          console.log(
            `Found ${totalAnswers} answer(s) across ${answersByModule.length} section(s)`
          );
        }

        const answerKeyHtml = renderAnswerKey(args.chapter, answersByModule, {
          renderCnxmlToHtml,
          options: {
            verbose: args.verbose,
            lang: args.lang,
            chapter: args.chapter,
            moduleId: `${chapterStr}-answer-key`,
            moduleSections: {}, // Empty: prevent chapter outline insertion in answer key
            crossModuleSections: moduleSections, // For cross-page link resolution
            chapterFigureNumbers,
            chapterTableNumbers,
            chapterExampleNumbers,
            chapterExerciseNumbers,
            chapterSectionTitles,
            chapterIdToModule,
            ...appendixResolution,
            equationTextDictionary,
          },
        });

        const answerKeyPath = writeAnswerKey(args.chapter, args.track, answerKeyHtml);
        writtenFiles.push(answerKeyPath);

        console.log('Svör við æfingum: Rendered to HTML');
        console.log(`  → ${answerKeyPath}`);
      } else if (args.verbose) {
        console.log('No answers found in this chapter');
      }

      // Extract and render compiled exercises from all modules
      if (args.verbose) {
        console.log('\nExtracting section exercises...');
      }

      const exercisesByType = extractSectionExercises(
        args.chapter,
        allModules,
        moduleSections,
        args.track
      );

      // Check if any exercise type has content
      const totalExerciseSections = Object.values(exercisesByType).reduce(
        (sum, arr) => sum + arr.length,
        0
      );

      if (totalExerciseSections > 0) {
        if (args.verbose) {
          for (const [type, exercises] of Object.entries(exercisesByType)) {
            if (exercises.length > 0) {
              console.log(`  ${type}: ${exercises.length} section(s)`);
            }
          }
        }

        const renderContext = {
          verbose: args.verbose,
          lang: args.lang,
          chapter: args.chapter,
          bookSlug: BOOK_SLUG,
          embedMap: EMBED_MAP,
          moduleSections,
          chapterFigureNumbers,
          chapterTableNumbers,
          chapterEquationNumbers,
          chapterExampleNumbers,
          chapterExerciseNumbers,
          chapterSectionTitles,
          chapterIdToModule,
          ...appendixResolution,
          relocatedIds,
          equationTextDictionary,
        };

        if (exerciseTypesHaveSeparateSlugs(exercisesByType)) {
          // Separate file per exercise type (e.g., microbiology)
          for (const [exerciseClass, exercisesForType] of Object.entries(exercisesByType)) {
            if (exercisesForType.length === 0) continue;

            const typeConfig = BOOK_CONFIG?.endOfChapterSections?.[exerciseClass];
            const slug = typeConfig?.slug || exerciseClass;

            const typeHtml = renderSingleTypeExercises(
              args.chapter,
              exerciseClass,
              exercisesForType,
              chapterExerciseNumbers,
              { ...renderContext, moduleId: `${chapterStr}-${slug}` }
            );

            const typePath = writeCompiledExercises(args.chapter, args.track, typeHtml, slug);
            writtenFiles.push(typePath);
            console.log(`  → ${typePath}`);
          }

          console.log(
            `Æfingar í lok kafla: Rendered ${totalExerciseSections} exercise section(s) to ${writtenFiles.length} file(s)`
          );
        } else {
          // Combined file (e.g., chemistry, biology)
          const compiledExercisesHtml = renderCompiledExercises(
            args.chapter,
            exercisesByType,
            chapterExerciseNumbers,
            { ...renderContext, moduleId: `${chapterStr}-exercises` }
          );

          const compiledExercisesPath = writeCompiledExercises(
            args.chapter,
            args.track,
            compiledExercisesHtml
          );
          writtenFiles.push(compiledExercisesPath);

          console.log(
            `Æfingar í lok kafla: Rendered ${totalExerciseSections} exercise section(s) to HTML`
          );
          console.log(`  → ${compiledExercisesPath}`);
        }
      } else if (args.verbose) {
        console.log('No section exercises found in this chapter');
      }

      // Extract and render key equations from all modules (dynamic generation)
      if (args.verbose) {
        console.log('\nExtracting key equations...');
      }

      const keyEquations = extractKeyEquations(args.chapter, allModules, args.track);

      if (keyEquations.length > 0) {
        if (args.verbose) {
          console.log(
            `Found ${keyEquations.length} equation(s) across ${allModules.length} module(s)`
          );
        }

        const keyEquationsHtml = renderKeyEquations(
          args.chapter,
          keyEquations,
          equationTextDictionary,
          appendixResolution
        );

        // Wrap in full HTML document
        const fullHtml = buildHtmlDocument({
          title: 'Lykiljöfnur',
          lang: args.lang,
          content: keyEquationsHtml,
          pageData: {
            moduleId: `${chapterStr}-key-equations`,
            chapter: args.chapter,
            section: `${args.chapter}.0`,
            title: 'Lykiljöfnur',
            equations: [],
            terms: {},
          },
          sectionNumber: `${args.chapter}.0`,
          isIntro: true,
        });

        const keyEquationsPath = writeKeyEquations(args.chapter, args.track, fullHtml);
        writtenFiles.push(keyEquationsPath);

        console.log('Lykiljöfnur: Rendered key equations to HTML');
        console.log(`  → ${keyEquationsPath}`);
      } else if (args.verbose) {
        console.log('No numbered equations found in this chapter');
      }
    } catch (renderErr) {
      // Roll back this render pass. safeWrite() backed up any file that already
      // existed before it was overwritten (`<file>.backup.<timestamp>`); restore
      // the newest such backup per file, or delete brand-new partials (QA §0.2).
      const { restored, deleted } = rollbackWrittenFiles(writtenFiles);
      throw new Error(
        `Render failed: ${renderErr.message} — rolled back ${writtenFiles.length} file(s) from this pass ` +
          `(${restored} restored to previous version, ${deleted} newly-created file(s) removed).`
      );
    }

    // §C9 — prune pages this render superseded, and record old→new so vefur can redirect.
    // AFTER the rollback boundary on purpose: a failed render must delete nothing.
    try {
      const { pruned } = reconcilePublishedRenames({
        outputDir,
        trackDir: path.join(BOOKS_DIR, '05-publication', args.track),
        chapterRelDir: `chapters/${chapterStr}`,
        renderedModules,
        book: BOOK_SLUG,
        track: args.track,
        recordedAt: new Date().toISOString().slice(0, 10),
        snapshot: preRenderSnapshot,
      });
      for (const p of pruned) {
        console.log(`Pruned superseded page: ${p.from} → ${p.to} (${p.moduleId})`);
      }
      if (pruned.length > 0) {
        console.log(
          `Recorded ${pruned.length} rename(s) in 05-publication/${args.track}/${slugMapFilename(args.track)}`
        );
      }
    } catch (err) {
      console.error(`§C9 reconcile failed (render itself succeeded): ${err.message}`);
    }

    // Render succeeded: the per-file `.backup.<timestamp>` copies safeWrite() made
    // (only present on single-module renders, where the pre-render sweep is skipped)
    // are now dead weight — the rollback path above is the only consumer. Prune them
    // so they don't accumulate in / get synced from the publication dir (handoff #9).
    for (const f of writtenFiles) {
      try {
        const dir = path.dirname(f);
        const prefix = `${path.basename(f)}.backup.`;
        if (!fs.existsSync(dir)) continue;
        for (const name of fs.readdirSync(dir)) {
          if (name.startsWith(prefix)) fs.unlinkSync(path.join(dir, name));
        }
      } catch {
        /* best-effort cleanup */
      }
    }

    // Copy referenced images from source media to publication directory
    copyChapterImages(args.chapter, args.track, args.verbose);

    // Signal that faithful rollups are assembled from the full chapter (reviewed
    // overlay + mt-preview fallback), so vefur serves the faithful compilations
    // even on partially-reviewed chapters (#1, pairs with vefur PR #144). The
    // mt-preview warning banner stays until the whole chapter is reviewed.
    if (args.track === 'faithful' && !args.module) {
      const marker = path.join(BOOKS_DIR, '05-publication', 'faithful', 'rollups-complete');
      try {
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(
          marker,
          `Faithful rollups assembled with mt-preview fallback for unreviewed modules.\nLast updated: ${new Date().toISOString()}\n`
        );
      } catch (err) {
        console.error(`Warning: could not write rollups-complete marker: ${err.message}`);
      }
    }

    if (OS_EMBED_STATS.translated + OS_EMBED_STATS.fallback + OS_EMBED_STATS.staleSidecar > 0) {
      console.log(
        `os-embed: ${OS_EMBED_STATS.translated} translated / ${OS_EMBED_STATS.fallback} EN-fallback` +
          (OS_EMBED_STATS.staleSidecar > 0 ? ` / ${OS_EMBED_STATS.staleSidecar} stale-sidecar` : '')
      );
    }
  } catch (error) {
    console.error('Error:', error.message);
    if (args.verbose) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

// Only run main when executed directly (not imported for testing)
import { fileURLToPath } from 'url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}

/**
 * Load book config for testing purposes.
 * Call this before using getNoteTypeLabel() or other config-dependent functions.
 */
function _loadBookConfigForTest(bookSlug) {
  BOOK_CONFIG = getBookRenderConfig(bookSlug);
  NOTE_TYPE_LABELS = BOOK_CONFIG.noteTypeLabels;
  TITLE_TRANSLATIONS = BOOK_CONFIG.titleTranslations;
}

export {
  getNoteTypeLabel,
  loadEquationTextDictionary, // §C295 (6b): the trace's loader is checked against this one
  translateTitle,
  formatChapterDir,
  calculateColspan,
  renderPara,
  renderBlockChildrenInOrder,
  renderCnxmlToHtml,
  renderCompiledExercises,
  renderEndOfChapterSection,
  renderCompiledGlossary,
  renderKeyEquations,
  buildAppendixIdMap,
  buildKeyTermsItems,
  buildPeriodicTableMain,
  sourceParaTitles, // H3 item 1
  rollbackWrittenFiles,
  assertNoMarkerResidueHtml, // §C145 ②
  assertNoMarkerResidueInInputs, // §C145 ② pre-flight
  writeHtmlPage, // §C145 ② — exported so the gate's CALL SITE can be pinned, not just the gate
  escapeJsonForScript,
  filterOutlineEntries,
  renderList,
  renderChildrenInDocumentOrder,
  hasUnnumberedClass,
  scanBlocks,
  formatElementNumber,
  renderExercise,
  _loadBookConfigForTest,
  _setBooksDirForTest,
  _getOsEmbedStatsForTest,
  _resetOsEmbedStatsForTest,
  extractAnswerKey,
  LOUD_SEAM_IGNORE,
  ITEM_INLINE_OK,
  escapeAttr, // §C81: exported to pin the two-path escaping asymmetry
  decodeEntities,
  figureReviewAttr,
};
