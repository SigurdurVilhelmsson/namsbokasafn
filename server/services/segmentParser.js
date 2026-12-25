/**
 * Segment Parser Service
 *
 * Parses segment files (m{NNNNN}-segments.{lang}.md) into structured
 * arrays of segments. Handles both HTML comment markers (<!-- SEG:... -->)
 * and mustache markers ({{SEG:...}}).
 *
 * Segment marker format:
 *   <!-- SEG:moduleId:segmentType:segmentId -->
 *   {{SEG:moduleId:segmentType:segmentId}}
 *
 * Each marker is followed by text content until the next marker or EOF.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseSegmentRecords } = require('../../tools/lib/seg-markers.cjs');
const {
  normalizeWraps,
  unescapeMtMarkers,
  normalizeTermMarkers,
} = require('../../tools/lib/mt-normalize.cjs');
const { normalizeChapter, chapterDir } = require('../lib/chapterLabel');
const mtFindings = require('../lib/mtFindings');
const { servedLayerFor, FABLE_LAYER } = require('../lib/servedLayer');

/** What an editor reads when a Fable-served unit cannot be opened (spec §6.10, approved). */
const FABLE_LAYER_MISSING_MESSAGE =
  'Texti gervigreindar fyrir þessa einingu fannst ekki og ekki er hægt að opna hana. Látið umsjónarmann vita.';

/**
 * The refusal for a Fable-served unit whose layer is missing or corrupt. `message` is the text an
 * editor reads; `detail` names the file or segment, for logs only.
 */
function fableLayerMissing(detail) {
  return Object.assign(new Error(FABLE_LAYER_MISSING_MESSAGE), {
    code: 'FABLE_LAYER_MISSING',
    detail,
  });
}

/**
 * Read a Fable unit's tags file: segmentId → { before } for each segment tagged `meaning` on its
 * occurrence-0 line. An empty file is valid (no changes). A missing file, any non-JSON line, or a line
 * with no integer occurrence refuses the unit, so Fable's text is never served without its flags.
 */
function readFableMeaning(tagsPath) {
  if (!fs.existsSync(tagsPath)) throw fableLayerMissing(`tags file missing: ${tagsPath}`);
  const flags = new Map();
  const lines = fs.readFileSync(tagsPath, 'utf-8').split('\n');
  lines.forEach((line, i) => {
    if (line.trim() === '') return;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      throw fableLayerMissing(`tags file line ${i + 1} is not JSON: ${tagsPath}`);
    }
    if (rec === null || typeof rec !== 'object' || typeof rec.segmentId !== 'string') {
      throw fableLayerMissing(`tags file line ${i + 1} has no segmentId: ${tagsPath}`);
    }
    // The writer records an integer occurrence on every line; a line without one could silently drop a
    // flag while the unit serves, so it refuses instead (fail closed).
    if (!Number.isInteger(rec.occurrence)) {
      throw fableLayerMissing(`tags file line ${i + 1} has no integer occurrence: ${tagsPath}`);
    }
    // Only the first copy of a repeated id is served (G1.12), so only occurrence 0 can flag it.
    if (rec.occurrence !== 0) return;
    if (Array.isArray(rec.tags) && rec.tags.includes('meaning')) {
      // The writer always records `before` on a meaning line; without it the comparison would
      // show an all-insertion diff, so the unit refuses instead (fail closed).
      if (typeof rec.before !== 'string') {
        throw fableLayerMissing(
          `tags file line ${i + 1} is a meaning line with no before: ${tagsPath}`
        );
      }
      flags.set(rec.segmentId, { before: rec.before });
    }
  });
  return flags;
}

const PROJECT_ROOT = path.join(__dirname, '..', '..');
let BOOKS_DIR = path.join(PROJECT_ROOT, 'books');

// Match both marker formats
const SEG_MARKER_REGEX =
  /(?:<!--\s*SEG:([\w]+):([\w-]+):([\w-]+)\s*-->|\{\{SEG:([\w]+):([\w-]+):([\w-]+)\}\})/;

// normalizeWraps / unescapeMtMarkers / normalizeTermMarkers moved verbatim to
// tools/lib/mt-normalize.cjs (item 20) — required above, re-exported below by
// reference so backfill-content-versions.js and tests keep working unchanged.

/**
 * Parse a segment file into structured segments.
 *
 * @param {string} content - Raw file content
 * @returns {Array<{segmentId: string, moduleId: string, segmentType: string, elementId: string, content: string}>}
 */
function parseSegments(content) {
  // Normalize legacy mustache markers ({{SEG:...}}) to HTML comment format before parsing.
  // The shared lib is HTML-comment-only; mustache only appears in legacy backup files.
  const normalized = content.replace(/\{\{SEG:([^}]+)\}\}/g, '<!-- SEG:$1 -->');
  return parseSegmentRecords(normalized).map((r) => ({
    ...r,
    content: normalizeWraps(r.content),
  }));
}

/**
 * Reassemble segments back into a file string with markers.
 * Uses HTML comment format (the canonical format).
 *
 * @param {Array<{segmentId: string, content: string}>} segments
 * @returns {string}
 */
function assembleSegments(segments) {
  return segments
    .map((seg) => {
      const [moduleId, segmentType, elementId] = seg.segmentId.split(':');
      return `<!-- SEG:${moduleId}:${segmentType}:${elementId} -->\n${seg.content}`;
    })
    .join('\n\n');
}

/**
 * Build file paths for a module's segment files.
 *
 * @param {string} book - Book slug (e.g., 'efnafraedi')
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID (e.g., 'm68724')
 * @returns {object} Paths to segment files
 */
function getModulePaths(book, chapter, moduleId) {
  const bookDir = path.join(BOOKS_DIR, book);
  const chDir = chapterDir(chapter);

  return {
    enSource: path.join(bookDir, '02-for-mt', chDir, `${moduleId}-segments.en.md`),
    mtOutput: path.join(bookDir, '02-mt-output', chDir, `${moduleId}-segments.is.md`),
    fable: path.join(bookDir, '02-mt-fable', chDir, `${moduleId}-segments.is.md`),
    fableTags: path.join(bookDir, '02-mt-fable', chDir, `${moduleId}-tags.jsonl`),
    faithful: path.join(bookDir, '03-faithful-translation', chDir, `${moduleId}-segments.is.md`),
    localized: path.join(bookDir, '04-localized-content', chDir, `${moduleId}-segments.is.md`),
    structure: path.join(bookDir, '02-structure', chDir, `${moduleId}-structure.json`),
    equations: path.join(bookDir, '02-structure', chDir, `${moduleId}-equations.json`),
    manifest: path.join(bookDir, '02-structure', chDir, `${moduleId}-manifest.json`),
  };
}

/**
 * Load and parse a module's segments for editing.
 * Returns EN source segments paired with IS translation segments.
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @returns {object} Paired segments and metadata
 */
function loadModuleForEditing(book, chapter, moduleId) {
  const paths = getModulePaths(book, chapter, moduleId);

  // Load EN source (required)
  if (!fs.existsSync(paths.enSource)) {
    throw new Error(`EN source not found: ${paths.enSource}`);
  }
  const enContent = fs.readFileSync(paths.enSource, 'utf-8');
  const enSegments = parseSegments(enContent);

  // Load IS translation (from faithful if exists, else mt-output)
  let isSegments = [];
  let isSource = null;
  let fableMeaning = new Map();
  if (fs.existsSync(paths.faithful)) {
    isSegments = parseSegments(fs.readFileSync(paths.faithful, 'utf-8'));
    isSource = 'faithful';
  } else if (servedLayerFor(book) === FABLE_LAYER) {
    // Fail closed (spec §6.4): a Fable-served unit never falls back to 02-mt-output.
    if (!fs.existsSync(paths.fable)) throw fableLayerMissing(`Fable file missing: ${paths.fable}`);
    isSegments = parseSegments(fs.readFileSync(paths.fable, 'utf-8'));
    isSource = 'fable';
    fableMeaning = readFableMeaning(paths.fableTags);
    // The writer guarantees a complete file, so a segment the English and the MT both carry but
    // the Fable file lacks is corruption, not a gap to paper over with ''.
    if (fs.existsSync(paths.mtOutput)) {
      const inFable = new Set(isSegments.map((s) => s.segmentId));
      const inMt = new Set(
        parseSegments(fs.readFileSync(paths.mtOutput, 'utf-8')).map((s) => s.segmentId)
      );
      const absent = enSegments.find((e) => inMt.has(e.segmentId) && !inFable.has(e.segmentId));
      if (absent) throw fableLayerMissing(`segment absent from Fable file: ${absent.segmentId}`);
    }
  } else if (fs.existsSync(paths.mtOutput)) {
    isSegments = parseSegments(fs.readFileSync(paths.mtOutput, 'utf-8'));
    isSource = 'mt-output';
  }

  // §C124: the MT findings that describe THE TEXT WE JUST LOADED. Keyed off
  // isSource, not off a default, so a module being edited on the faithful
  // overlay is not annotated with the mt-preview baseline's findings.
  // Fail-soft: an absent or corrupt report yields no findings, never a throw —
  // an editor must never be locked out of a module by a derived artifact.
  // A Fable-served unit shows no findings: the mt-preview report describes MT text the editor is
  // not shown (spec §6.4).
  const findings =
    isSource === 'fable'
      ? { bySegment: new Map(), generatedAt: null }
      : mtFindings.read(book, isSource === 'faithful' ? 'faithful' : 'mt-preview');

  // Build lookup of IS segments by segmentId
  // Unescape MT artifacts so editors see clean markers
  const isLookup = {};
  for (const seg of isSegments) {
    seg.content = unescapeMtMarkers(seg.content);
    // First copy wins: the survivor rule inject and the AI harness use (G1.12, spec §5.2).
    if (!Object.hasOwn(isLookup, seg.segmentId)) isLookup[seg.segmentId] = seg;
  }

  // Load equations if available
  let equations = {};
  if (fs.existsSync(paths.equations)) {
    equations = JSON.parse(fs.readFileSync(paths.equations, 'utf-8'));
  }

  // Load structure for title metadata
  let structure = null;
  if (fs.existsSync(paths.structure)) {
    structure = JSON.parse(fs.readFileSync(paths.structure, 'utf-8'));
  }

  // Load extraction manifest for version tracking
  let manifest = null;
  if (fs.existsSync(paths.manifest)) {
    manifest = JSON.parse(fs.readFileSync(paths.manifest, 'utf-8'));
  }

  // Pair EN and IS segments
  // Occurrence numbering is the served-version code's own (countOccurrences): only the first copy of
  // a repeated id is served from the layer's pairing, so only it may carry the Fable meaning flag.
  const seenIds = new Map();
  const paired = enSegments.map((en) => {
    const occurrence = seenIds.get(en.segmentId) || 0;
    seenIds.set(en.segmentId, occurrence + 1);
    return {
      segmentId: en.segmentId,
      moduleId: en.moduleId,
      segmentType: en.segmentType,
      elementId: en.elementId,
      en: en.content,
      is: isLookup[en.segmentId]
        ? normalizeTermMarkers(en.content, isLookup[en.segmentId].content)
        : '',
      hasTranslation: !!isLookup[en.segmentId],
      // null, not undefined: a deleted key is a third state that reads as
      // `undefined` at every use site, and the client branches on this.
      mtFinding: findings.bySegment.get(en.segmentId) || null,
      // Same rule: null, never absent. Set only on a Fable-served unit, from the tags file.
      fableMeaning: (occurrence === 0 && fableMeaning.get(en.segmentId)) || null,
    };
  });

  const titleSeg = paired.find((s) => s.segmentType === 'title');
  return {
    book,
    chapter,
    moduleId,
    isSource,
    title: structure ? structure.title?.text : moduleId,
    titleIs: titleSeg && titleSeg.is ? titleSeg.is : null,
    segments: paired,
    equations,
    segmentCount: paired.length,
    translatedCount: paired.filter((s) => s.hasTranslation).length,
    // The report's own vintage, shown to the editor. Null for reports written
    // before §C124 — the UI says "unknown" rather than inventing a date.
    mtFindingsGeneratedAt: findings.generatedAt,
    extractedAt: manifest?.extractedAt || null,
    sourceHash: manifest?.sourceHash || null,
  };
}

/**
 * Save edited IS segments back to the faithful directory.
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @param {Array<{segmentId: string, content: string}>} segments - Edited IS segments
 * @returns {string} Path to saved file
 */
function saveModuleSegments(book, chapter, moduleId, segments) {
  const paths = getModulePaths(book, chapter, moduleId);
  const faithfulDir = path.dirname(paths.faithful);

  // Ensure directory exists
  if (!fs.existsSync(faithfulDir)) {
    fs.mkdirSync(faithfulDir, { recursive: true });
  }

  // Create backup if file exists
  if (fs.existsSync(paths.faithful)) {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[T:]/g, '-').substring(0, 19);
    const bakPath = paths.faithful.replace('.is.md', `.${timestamp}.bak`);
    fs.copyFileSync(paths.faithful, bakPath);
  }

  // Atomic write: write to temp file then rename (rename is atomic on Linux within same FS)
  const content = assembleSegments(segments);
  const tmpPath = paths.faithful + '.tmp.' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, paths.faithful);

  return paths.faithful;
}

/**
 * Load a module for localization editing (Pass 2).
 * Returns EN (reference), faithful IS (source), and localized IS (editable).
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @returns {object} Three-way paired segments and metadata
 */
function loadModuleForLocalization(book, chapter, moduleId) {
  const paths = getModulePaths(book, chapter, moduleId);

  // Load EN source (reference)
  if (!fs.existsSync(paths.enSource)) {
    throw new Error(`EN source not found: ${paths.enSource}`);
  }
  const enSegments = parseSegments(fs.readFileSync(paths.enSource, 'utf-8'));

  // Load faithful IS (required — this is the source for localization)
  if (!fs.existsSync(paths.faithful)) {
    throw new Error(
      `Faithful translation not found for ${moduleId}. Complete Pass 1 before localizing.`
    );
  }
  const faithfulSegments = parseSegments(fs.readFileSync(paths.faithful, 'utf-8'));

  // Load localized IS (optional — may not exist yet)
  let localizedSegments = [];
  let hasLocalized = false;
  if (fs.existsSync(paths.localized)) {
    localizedSegments = parseSegments(fs.readFileSync(paths.localized, 'utf-8'));
    hasLocalized = true;
  }

  // Build lookups
  const faithfulLookup = {};
  for (const seg of faithfulSegments) {
    faithfulLookup[seg.segmentId] = seg;
  }
  const localizedLookup = {};
  for (const seg of localizedSegments) {
    localizedLookup[seg.segmentId] = seg;
  }

  // Load equations if available
  let equations = {};
  if (fs.existsSync(paths.equations)) {
    equations = JSON.parse(fs.readFileSync(paths.equations, 'utf-8'));
  }

  // Load structure for title metadata
  let structure = null;
  if (fs.existsSync(paths.structure)) {
    structure = JSON.parse(fs.readFileSync(paths.structure, 'utf-8'));
  }

  // Three-way pair: EN (reference) | faithful IS (source) | localized IS (editable)
  const paired = enSegments.map((en) => {
    const faithful = faithfulLookup[en.segmentId];
    const localized = localizedLookup[en.segmentId];
    return {
      segmentId: en.segmentId,
      moduleId: en.moduleId,
      segmentType: en.segmentType,
      elementId: en.elementId,
      en: en.content,
      faithful: faithful ? normalizeTermMarkers(en.content, faithful.content) : '',
      localized: localized ? localized.content : '',
      hasFaithful: !!faithful,
      hasLocalized: !!localized,
    };
  });

  // Include file mtime for conflict detection
  let lastModified = null;
  if (hasLocalized) {
    try {
      lastModified = fs.statSync(paths.localized).mtimeMs;
    } catch {
      // stat failed — leave null
    }
  }

  return {
    book,
    chapter,
    moduleId,
    hasLocalized,
    lastModified,
    title: structure ? structure.title?.text : moduleId,
    segments: paired,
    equations,
    segmentCount: paired.length,
    faithfulCount: paired.filter((s) => s.hasFaithful).length,
    localizedCount: paired.filter((s) => s.hasLocalized).length,
  };
}

/**
 * Save localized IS segments to the 04-localized-content directory.
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @param {Array<{segmentId: string, content: string}>} segments - Localized IS segments
 * @returns {string} Path to saved file
 */
function saveLocalizedSegments(book, chapter, moduleId, segments) {
  const paths = getModulePaths(book, chapter, moduleId);
  const localizedDir = path.dirname(paths.localized);

  // Ensure directory exists
  if (!fs.existsSync(localizedDir)) {
    fs.mkdirSync(localizedDir, { recursive: true });
  }

  // Create backup if file exists
  if (fs.existsSync(paths.localized)) {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[T:]/g, '-').substring(0, 19);
    const bakPath = paths.localized.replace('.is.md', `.${timestamp}.bak`);
    fs.copyFileSync(paths.localized, bakPath);
  }

  // Atomic write: write to temp file then rename (rename is atomic on Linux within same FS)
  const content = assembleSegments(segments);
  const tmpPath = paths.localized + '.tmp.' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, paths.localized);

  return paths.localized;
}

/**
 * Get the mtime (in ms) of the localized file, or null if it doesn't exist.
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @returns {number|null}
 */
function getLocalizedMtime(book, chapter, moduleId) {
  const paths = getModulePaths(book, chapter, moduleId);
  try {
    return fs.statSync(paths.localized).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * List all modules available for a chapter.
 * Looks in 02-for-mt/ for EN source files.
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @returns {Array<{moduleId: string, hasEnSource: boolean, hasMtOutput: boolean, hasFable: boolean, hasFaithful: boolean, hasLocalized: boolean, mtFindingCount: number}>}
 */
/**
 * List chapters available for a given book by scanning the 02-for-mt directory.
 *
 * @param {string} book - Book slug (e.g. 'efnafraedi')
 * @returns {number[]} Sorted array of chapter numbers
 */
function listChapters(book) {
  const mtDir = path.join(BOOKS_DIR, book, '02-for-mt');
  if (!fs.existsSync(mtDir)) {
    return [];
  }
  const chapters = fs
    .readdirSync(mtDir)
    .filter((d) => /^ch\d+$/.test(d))
    .map((d) => parseInt(d.replace('ch', ''), 10))
    .sort((a, b) => a - b);
  // O6: Include appendices as chapter -1 if directory exists
  if (fs.existsSync(path.join(mtDir, 'appendices'))) {
    chapters.push(-1);
  }
  return chapters;
}

function listChapterModules(book, chapter) {
  const chDir = chapterDir(chapter);
  const enDir = path.join(BOOKS_DIR, book, '02-for-mt', chDir);
  const mtDir = path.join(BOOKS_DIR, book, '02-mt-output', chDir);
  const faithfulDir = path.join(BOOKS_DIR, book, '03-faithful-translation', chDir);
  const localizedDir = path.join(BOOKS_DIR, book, '04-localized-content', chDir);

  if (!fs.existsSync(enDir)) {
    return [];
  }

  const files = fs
    .readdirSync(enDir)
    .filter((f) => f.endsWith('-segments.en.md') && f !== 'exercises-segments.en.md'); // item 9/D3: os-embed pipeline data, not an editable module

  // §C124: read both reports ONCE for the whole chapter rather than per
  // module — the file is per-book, so a per-module read would parse it N times.
  const findingsByTrack = {
    'mt-preview': mtFindings.read(book, 'mt-preview'),
    faithful: mtFindings.read(book, 'faithful'),
  };

  // A Fable-served unit (no faithful file) shows no findings in the loader (spec §6.4), so it counts none here.
  const fableServed = servedLayerFor(book) === FABLE_LAYER;

  return files.map((f) => {
    const moduleId = f.replace('-segments.en.md', '');
    const hasFaithful = fs.existsSync(path.join(faithfulDir, `${moduleId}-segments.is.md`));
    return {
      moduleId,
      hasEnSource: true,
      hasMtOutput: fs.existsSync(path.join(mtDir, `${moduleId}-segments.is.md`)),
      // The text an editor of this book starts from is the AI-reviewed one: the card says so, as the open unit does.
      hasFable: fableServed && fs.existsSync(getModulePaths(book, chapter, moduleId).fable),
      hasFaithful,
      hasLocalized: fs.existsSync(path.join(localizedDir, `${moduleId}-segments.is.md`)),
      // Counted against the track this module is actually edited on, mirroring
      // loadModuleForEditing. 0 rather than null/undefined: the client renders
      // a badge only when > 0, and a missing key would read as falsy anyway —
      // an explicit 0 says "checked, clean" instead of "unknown".
      mtFindingCount:
        !hasFaithful && fableServed
          ? 0
          : findingsByTrack[hasFaithful ? 'faithful' : 'mt-preview'].byModule.get(moduleId) || 0,
    };
  });
}

/**
 * Fast segment count — counts SEG markers in a file without parsing content.
 * Much cheaper than loadModuleForEditing() for dashboard aggregation.
 *
 * @param {string} book - Book slug
 * @param {string} chapter - Chapter number or 'appendices'
 * @param {string} moduleId - Module ID (e.g., 'm68664')
 * @returns {number} Number of segments in the EN source file
 */
function countModuleSegments(book, chapter, moduleId) {
  const chapterNum = normalizeChapter(chapter);
  if (chapterNum === null) {
    throw new TypeError(`countModuleSegments: unrecognizable chapter ${JSON.stringify(chapter)}`);
  }
  const chDir = chapterDir(chapterNum);
  const enPath = path.join(BOOKS_DIR, book, '02-for-mt', chDir, `${moduleId}-segments.en.md`);

  if (!fs.existsSync(enPath)) return 0;

  const content = fs.readFileSync(enPath, 'utf-8');
  const globalRegex = new RegExp(SEG_MARKER_REGEX.source, 'g');
  const matches = content.match(globalRegex);
  return matches ? matches.length : 0;
}

/**
 * IR-28 (interface design three, build note 7): a unit's Icelandic title as its own heading shows it, for the lists
 * that name units (the cards, the chapter menu, Yfirlestrar, Heim and Framvinda).
 *
 * Read the way loadModuleForEditing reads the heading (the first title segment, paired the same way), from the reviewed
 * file if there is one, else from the Fable file for a book served from it. Never from pure MT, so a list never names
 * a unit by raw MT. Never throws: one bad file must not empty a list, so any failure gives null and the caller keeps
 * the data file's title.
 *
 * @param {string} book
 * @param {number|string} chapter
 * @param {string} moduleId - a unit id, or 'chapter-metadata' for the chapter's own title
 * @returns {string|null}
 */
function readListTitle(book, chapter, moduleId) {
  try {
    const paths = getModulePaths(book, chapter, moduleId);
    let isPath = null;
    if (fs.existsSync(paths.faithful)) isPath = paths.faithful;
    else if (servedLayerFor(book) === FABLE_LAYER && fs.existsSync(paths.fable))
      isPath = paths.fable;
    if (!isPath || !fs.existsSync(paths.enSource)) return null;
    const titleEn = parseSegments(fs.readFileSync(paths.enSource, 'utf-8')).find(
      (s) => s.segmentType === 'title'
    );
    if (!titleEn) return null;
    const titleIs = parseSegments(fs.readFileSync(isPath, 'utf-8')).find(
      (s) => s.segmentId === titleEn.segmentId
    );
    if (!titleIs) return null;
    return normalizeTermMarkers(titleEn.content, unescapeMtMarkers(titleIs.content)) || null;
  } catch {
    return null;
  }
}

/** @internal Test-only: override BOOKS_DIR for isolated tests */
function _setTestBooksDir(dir) {
  BOOKS_DIR = dir;
}

module.exports = {
  normalizeWraps,
  unescapeMtMarkers,
  normalizeTermMarkers,
  parseSegments,
  assembleSegments,
  getModulePaths,
  loadModuleForEditing,
  saveModuleSegments,
  loadModuleForLocalization,
  saveLocalizedSegments,
  getLocalizedMtime,
  chapterDir,
  listChapters,
  listChapterModules,
  countModuleSegments,
  readListTitle,
  SEG_MARKER_REGEX,
  PROJECT_ROOT,
  get BOOKS_DIR() {
    return BOOKS_DIR;
  },
  _setTestBooksDir,
};
