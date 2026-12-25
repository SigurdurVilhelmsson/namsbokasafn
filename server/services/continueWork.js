/**
 * Where Heim's "Halda áfram: Kafli X, N eftir" leads (§C307 B7).
 *
 * The chapter: the one that holds the reader's newest own work and still has rows left, among the chapters they hold and
 * may write in. The row: the one "Halda áfram við bút N" offers in the unit of that work, by the same function
 * (public/js/resume-row.js). Where that unit has no such row, the address names the chapter alone: opening a study unit
 * is recorded (services/moduleOpenings.js), so a press on Heim never opens a unit the reader has not worked in.
 *
 * It reads and records nothing.
 */
const fs = require('fs');
const segmentParser = require('./segmentParser');
const segmentEditorService = require('./segmentEditorService');
const acceptanceService = require('./acceptanceService');
const { offeredRow } = require('../public/js/resume-row');
const { bookOpenTo } = require('../lib/editorScope');
const { bookAccessVerdict } = require('../middleware/requireRole');

/**
 * The units the person has worked in, newest work first. "Own work" is resume-row.js's: an edit of any status that
 * "Beita víðar" did not write, or an active confirmation. datetime() reads both forms a stamp has here.
 * @param {string} username
 * @returns {{book: string, chapter: number, module_id: string}[]}
 */
function unitsByNewestOwnWork(username) {
  return segmentEditorService
    .getDb()
    .prepare(
      `SELECT book, chapter, module_id FROM (
         SELECT book, chapter, module_id, datetime(created_at) AS at FROM segment_edits
          WHERE editor_username = ? AND origin IS NOT 'propagation'
         UNION ALL
         SELECT book, chapter, module_id, datetime(accepted_at) FROM segment_acceptances
          WHERE accepted_by_username = ? AND status = 'active'
       ) GROUP BY book, chapter, module_id
         ORDER BY MAX(at) DESC, book, chapter, module_id`
    )
    .all(username, username);
}

/** The row to continue at in this unit, or null. */
function rowToContinueAt({ book, chapter, moduleId, username }) {
  const { enSource } = segmentParser.getModulePaths(book, chapter, moduleId);
  const segments = segmentParser.parseSegments(fs.readFileSync(enSource, 'utf-8'));
  const edits = {};
  for (const e of segmentEditorService.getModuleEdits(book, moduleId)) {
    if (e.chapter === chapter) (edits[e.segment_id] ??= []).push(e);
  }
  const acceptances = {};
  for (const a of acceptanceService.getModuleAcceptances(book, moduleId)) {
    if (a.chapter === chapter) acceptances[a.segment_id] = a;
  }
  return offeredRow({ segments, edits, acceptances, userName: username });
}

/**
 * @param {{id: string, username: string, role: string, books?: string[]}} user `req.user`
 * @param {{book: string, chapter: number, handled?: number, total?: number}[]} held the reader's chapters with their
 *   counts; one whose count could not be read is passed over
 * @returns {{book: string, chapter: number, left: number, moduleId: string|null, segmentId: string|null}|null}
 */
function continuePoint(user, held) {
  if (!held.length) return null;
  for (const { book, chapter, module_id: moduleId } of unitsByNewestOwnWork(user.username)) {
    const mine = held.find((c) => c.book === book && c.chapter === chapter);
    if (!mine || !(mine.total > mine.handled)) continue;
    if (!bookOpenTo(user, book) || !bookAccessVerdict(user, book, chapter).ok) continue;
    const row = rowToContinueAt({ book, chapter, moduleId, username: user.username });
    return {
      book,
      chapter,
      left: mine.total - mine.handled,
      moduleId: row ? moduleId : null,
      segmentId: row ? row.segmentId : null,
    };
  }
  return null;
}

module.exports = { continuePoint };
