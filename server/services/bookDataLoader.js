/**
 * Book Data Loader
 *
 * Shared module for loading book metadata (chapters, modules, titles)
 * from JSON data files. Used by both segment-editor and localization-editor routes.
 *
 * Builds a slug-indexed cache at require time for O(1) lookups.
 */

const fs = require('fs');
const path = require('path');
const log = require('../lib/logger');
const { readListTitle } = require('./segmentParser');

const dataDir = path.join(__dirname, '..', 'data');
const cache = {};

for (const file of fs.readdirSync(dataDir).filter((f) => f.endsWith('.json'))) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
    if (data.slug) {
      cache[data.slug] = data;
    }
  } catch (err) {
    log.warn({ file, err }, 'bookDataLoader: failed to parse data file');
  }
}

/**
 * Get book metadata for a slug. Returns null if not found.
 * @param {string} slug - e.g. 'efnafraedi-2e'
 * @returns {object|null}
 */
function getBookData(slug) {
  return cache[slug] || null;
}

/**
 * Enrich chapter numbers with titles from book data.
 * @param {string} slug - Book slug
 * @param {number[]} chapterNums - Chapter numbers (-1 for appendices)
 * @returns {Array<{chapter: number, title: string|null, titleIs: string|null}>}
 */
function enrichChapters(slug, chapterNums) {
  const bookData = getBookData(slug);
  return chapterNums.map((ch) => {
    if (ch === -1) {
      return { chapter: ch, title: 'Appendices', titleIs: bookData?.appendixTitle || 'Viðaukar' };
    }
    const meta = bookData?.chapters?.find((c) => c.chapter === ch);
    // IR-28: the chapter's own title, as its metadata unit's heading shows it. The data file's copy drifts (six
    // chemistry chapters differed, one misspelt), so it is only the fallback.
    const served = readListTitle(slug, ch, 'chapter-metadata');
    return { chapter: ch, title: meta?.title || null, titleIs: served || meta?.titleIs || null };
  });
}

/**
 * Sort key for a module, as a numeric tuple compared lexicographically.
 *
 * `listChapterModules` returns modules in `fs.readdirSync` order, and module ids do not follow
 * sections (chemistry's 1.6 is m68683, its 1.5 m68690), so Ritill showed 1.6 before 1.5 (register
 * §C301, from PR #367's audit). Order: the chapter metadata unit, the intro, then sections by
 * number (1.10 after 1.9, not after 1.1). A module with no parseable section sorts last.
 * @param {{moduleId: string, section?: string|null}} m
 * @returns {number[]}
 */
function moduleSortKey(m) {
  if (m.moduleId === 'chapter-metadata') return [-Infinity];
  const s = m.section;
  if (s === 'intro') return [-1];
  if (s === null || s === undefined || s === '') return [Infinity];
  const parts = String(s)
    .split('.')
    .map((p) => Number.parseInt(p, 10));
  return parts.some((n) => Number.isNaN(n)) ? [Infinity] : parts;
}

/**
 * Compare two numeric tuples lexicographically; the shorter sorts first on a tie ("1" before "1.1").
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function compareKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? -Infinity;
    const y = b[i] ?? -Infinity;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const byDocumentOrder = (a, b) => compareKeys(moduleSortKey(a), moduleSortKey(b));

/**
 * Enrich module objects with human-readable titles from book data, then sort them into document
 * order. Mutates the array and its objects in place.
 *
 * IR-28: given the chapter, each unit's Icelandic title is read as its heading shows it (readListTitle), before the
 * data file, whose sections carry no Icelandic title for chemistry. Without a chapter no title is read, as before.
 * @param {string} slug - Book slug
 * @param {Array<{moduleId: string}>} modules - Module objects to enrich
 * @param {number|((m: object) => number)} [chapter] - The chapter the units are in, or a function giving each
 *   unit's own (the review list's rows span chapters). The metadata unit has one id in every chapter, so a title
 *   cannot be read without it.
 */
function enrichModules(slug, modules, chapter) {
  // Before the early return, so a book with no data file is named too.
  if (chapter !== undefined) {
    const chapterOf = typeof chapter === 'function' ? chapter : () => chapter;
    for (const m of modules) {
      // The metadata unit's title segment is the chapter's title, not the unit's: it is named elsewhere.
      if (m.moduleId === 'chapter-metadata') continue;
      const served = readListTitle(slug, chapterOf(m), m.moduleId);
      if (served) m.titleIs = served;
    }
  }
  const bookData = getBookData(slug);
  // Sort even when the book has no data file: directory order is never document order.
  if (!bookData) {
    modules.sort(byDocumentOrder);
    return;
  }
  const moduleMap = {};
  for (const ch of bookData.chapters || []) {
    for (const mod of ch.modules || []) {
      moduleMap[mod.id] = mod;
    }
  }
  for (const ap of bookData.appendices || []) {
    moduleMap[ap.id] = ap;
  }
  for (const m of modules) {
    const meta = moduleMap[m.moduleId];
    if (meta) {
      m.title = meta.title || null;
      // Never over a title already read above.
      m.titleIs = m.titleIs || meta.titleIs || null;
      m.section = meta.section || null;
    }
  }
  modules.sort(byDocumentOrder);
}

/**
 * IR-28: a unit's section in the book's data file ("9.1", "intro"), or null. Never throws: the unit GET calls it
 * beside its opening record.
 * @param {string} slug
 * @param {string} moduleId
 * @returns {string|null}
 */
function sectionOf(slug, moduleId) {
  try {
    const bookData = getBookData(slug);
    for (const ch of bookData?.chapters || []) {
      const mod = (ch.modules || []).find((m) => m.id === moduleId);
      if (mod) return mod.section || null;
    }
    return null;
  } catch {
    return null;
  }
}

module.exports = { getBookData, enrichChapters, enrichModules, sectionOf };
