/**
 * IR-28, the names (interface design three, build note 7; section 6's wordings, approved 2026-12-19): one name for
 * each unit, built here once so every list says the same thing.
 *
 * - unitName: where the chapter shows beside the unit (the cards, Yfirlestrar, the unit's heading). A numbered
 *   section is "9.1 Gasþrýstingur"; a unit with no number is its title alone; the chapter metadata unit is
 *   "Lýsigögn kafla".
 * - unitLabel: where nothing else shows the chapter (Heim, Framvinda). A unit with no number carries it:
 *   "Kafli 9, Inngangur", "Viðaukar, Lotukerfið", "Kafli 9, Lýsigögn kafla".
 *
 * The title is the unit's own Icelandic title (bookDataLoader.enrichModules, which reads it as the heading does), else
 * the data file's English. The result is text: every page that shows it must escape it, because editors change titles.
 */

/** The metadata unit has this one id in every chapter. */
const METADATA_UNIT = 'chapter-metadata';
const METADATA_LABEL = 'Lýsigögn kafla';
const APPENDICES_LABEL = 'Viðaukar';

/**
 * The chapter as the pages write it (public/js/chapter-label.js's full()): "Kafli 9", "Viðaukar".
 * @param {number|string} chapter
 */
function chapterName(chapter) {
  const n = Number(chapter);
  return n === -1 ? APPENDICES_LABEL : 'Kafli ' + n;
}

/** @param {unknown} section */
function isNumbered(section) {
  return typeof section === 'string' && /^\d+(\.\d+)+$/.test(section);
}

/**
 * @param {{moduleId: string, section?: string|null, titleIs?: string|null, title?: string|null}} m
 * @returns {string|null} null when the unit has no title at all (the page then shows its id, as before)
 */
function unitName(m) {
  const name = m.moduleId === METADATA_UNIT ? METADATA_LABEL : m.titleIs || m.title || null;
  if (!name) return null;
  return isNumbered(m.section) ? m.section + ' ' + name : name;
}

/**
 * @param {{chapter: number|string, moduleId: string, section?: string|null, titleIs?: string|null,
 *   title?: string|null}} m
 * @returns {string|null}
 */
function unitLabel(m) {
  const name = unitName(m);
  if (!name || isNumbered(m.section)) return name;
  return chapterName(m.chapter) + ', ' + name;
}

module.exports = { unitName, unitLabel, chapterName, METADATA_UNIT, METADATA_LABEL };
