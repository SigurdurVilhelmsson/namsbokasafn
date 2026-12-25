/**
 * Segment Editor Service
 *
 * CRUD operations for segment-level edits and reviews.
 * Wraps the segment_edits, module_reviews, and segment_discussions tables.
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const log = require('../lib/logger');
const mtLock = require('../../tools/lib/mt-lock.cjs');
const { advanceChapterStatus } = require('./pipelineService');
const contentVersionService = require('./contentVersionService');
const acceptanceService = require('./acceptanceService');
const tmService = require('./tmService');
const concordanceService = require('./concordanceService');
const terminologyService = require('./terminologyService');
const qaCheckService = require('./qaCheckService');

let BOOKS_DIR = path.join(__dirname, '..', '..', 'books');
const resolveDbPath = require('../lib/dbPath');
const DB_PATH = resolveDbPath();
const { isNewer, pickLatest } = require('../lib/editRecency');
const applyHold = require('../lib/applyHold');
const { refusesSelfApproval, isSameAuthor } = require('../lib/reviewPolicy');
const { sha256Text } = require('../lib/servedText');

let db;
function getDb() {
  if (!db) {
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
  }
  return db;
}

// =====================================================================
// SEGMENT EDITS
// =====================================================================

/**
 * Optimistic concurrency check (F13, parity with the localization editor's
 * 409): baseEditId is the highest edit id the client saw on this segment at
 * load. If a *different* editor has since added an edit beyond it, throws a
 * SEGMENT_CONFLICT error so the caller reloads instead of silently racing on
 * a stale view of the segment. A no-op when baseEditId is omitted/null
 * (legacy callers).
 *
 * Extracted from saveSegmentEdit (SR-OOS-2 FIX3) so the segment-edit ROUTE
 * can run the identical check ahead of its structural-marker backstop guard
 * — a stale pane must see its familiar 409 (alert+reload flow) first, not a
 * 400 that masks the real reason the save failed.
 */
function checkEditConflict({ book, moduleId, segmentId, editorId, baseEditId }) {
  if (baseEditId === undefined || baseEditId === null) return;
  const conn = getDb();
  const conflict = conn
    .prepare(
      `SELECT editor_username FROM segment_edits
       WHERE book = ? AND module_id = ? AND segment_id = ?
         AND editor_id != ? AND id > ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(book, moduleId, segmentId, editorId, baseEditId);
  if (conflict) {
    const err = new Error(
      `Annar yfirlesari (${conflict.editor_username}) hefur breytt þessum bút. Endurhlaðið til að sjá nýjustu útgáfu.`
    );
    err.code = 'SEGMENT_CONFLICT';
    throw err;
  }
}

/**
 * Create or update a segment edit.
 * If the editor already has a pending edit for this segment, update it.
 */
function saveSegmentEdit(params) {
  const {
    book,
    chapter,
    moduleId,
    segmentId,
    originalContent,
    editedContent,
    category,
    editorNote,
    editorId,
    editorUsername,
    baseEditId,
    // G1.1 (spec §5.8, §5.6 step 6): the served version this save was made on, and the
    // displayed pair. Optional; a caller that names none writes NULL ("unknown", §5.8).
    servedVersionId = null,
    occurrence = null,
    origin = null,
    displayedEditId = null,
    displayedEditSha256 = null,
    // G1.23 (spec §7): the JSON text of the row's accepted_suggestions, or null to clear it.
    // `undefined` (propagation, re-attach) names no list: the UPDATE leaves the column as it was
    // and the INSERT writes NULL.
    acceptedSuggestionsJson = undefined,
  } = params;

  const conn = getDb();

  checkEditConflict({ book, moduleId, segmentId, editorId, baseEditId });

  // Check for existing pending edit by this editor on this segment
  const existing = conn
    .prepare(
      `SELECT id FROM segment_edits
     WHERE book = ? AND module_id = ? AND segment_id = ? AND editor_id = ? AND status = 'pending'`
    )
    .get(book, moduleId, segmentId, editorId);

  // If edited content matches the original, treat as "withdraw edit"
  if (editedContent === originalContent) {
    if (existing) {
      // G1.2 (spec §5.9): read inside the write's transaction; the research event filters it
      // (`record`), so this returns the raw row.
      const before = conn
        .transaction(() => {
          const row = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(existing.id);
          refuseIfDiscussed(conn, existing.id);
          conn.prepare(`DELETE FROM segment_edits WHERE id = ?`).run(existing.id);
          return row;
        })
        .immediate(); // write lock first (decision 45): a deferred read-first tx fails BUSY at once under WAL
      return { id: existing.id, updated: true, reverted: true, before };
    }
    // No edit to withdraw — nothing to do
    return { id: null, updated: false, reverted: true };
  }

  // The caller's own discuss/rejected rows on this segment: read, then superseded, in the
  // caller's transaction (G1.2, spec §5.9: the research event filters the raw ids, `record`).
  // A static string joined to the statements below, never interpolated (securityPayloads.test.js).
  const STALE_OWN =
    "book = ? AND module_id = ? AND segment_id = ? AND editor_id = ? AND status IN ('discuss', 'rejected')";
  const supersedeOwnStale = () => {
    const ids = conn
      .prepare('SELECT id FROM segment_edits WHERE ' + STALE_OWN + ' ORDER BY id')
      .all(book, moduleId, segmentId, editorId)
      .map((r) => r.id);
    conn
      .prepare("UPDATE segment_edits SET status = 'superseded' WHERE " + STALE_OWN)
      .run(book, moduleId, segmentId, editorId);
    return ids;
  };

  if (existing) {
    // Update existing edit. Same idempotent supersede sweep as the INSERT
    // path below, wrapped in its own transaction: pre-039 saves never
    // superseded a stale discuss/rejected row, so production can hold a
    // pending row that COEXISTS with an older stranded discuss/rejected row
    // by the same editor+segment (the "can never coexist" reasoning below
    // only holds for rows created post-039). Without this sweep, every
    // future save on such a segment takes this UPDATE branch — never the
    // INSERT branch — so the stale row would never heal, and
    // returnEditToPending would keep 409ing with PENDING_EXISTS forever.
    // The sweep is idempotent (no-op once there's nothing left to supersede),
    // so this costs nothing on the common post-039 case where it never
    // matches anything.
    const updateWithSupersede = conn.transaction(() => {
      // G1.2 (spec §5.9): read inside the write's transaction; the research event filters it
      // (`record`), so this returns the raw row.
      const before = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(existing.id);
      // item 20b: a saved revision supersedes the segment's active acceptance
      // (spec §7) — same transaction, same connection.
      const supersededAcceptanceIds = acceptanceService.supersedeForEdit(
        book,
        moduleId,
        segmentId,
        conn
      );
      const supersededEditIds = supersedeOwnStale();

      // A re-save moves the base record (spec §5.8): the row's text is now made on this
      // save's base; a caller that names no served version leaves it NULL (unknown), never a
      // stale id. The before-image is the research event's (PR3).
      // Two static statements, never interpolated and never COALESCE: a null list must overwrite
      // an old one, and an undefined one must leave it (G1.23).
      const updateArgs = [
        editedContent,
        category || null,
        editorNote || null,
        originalContent,
        servedVersionId,
        occurrence,
        origin,
        displayedEditId,
        displayedEditSha256,
      ];
      if (acceptedSuggestionsJson === undefined) {
        conn
          .prepare(
            `UPDATE segment_edits
           SET edited_content = ?, category = ?, editor_note = ?, created_at = CURRENT_TIMESTAMP,
               original_content = ?, served_version_id = ?, occurrence = ?, origin = ?,
               displayed_edit_id = ?, displayed_edit_sha256 = ?
         WHERE id = ?`
          )
          .run(...updateArgs, existing.id);
      } else {
        conn
          .prepare(
            `UPDATE segment_edits
           SET edited_content = ?, category = ?, editor_note = ?, created_at = CURRENT_TIMESTAMP,
               original_content = ?, served_version_id = ?, occurrence = ?, origin = ?,
               displayed_edit_id = ?, displayed_edit_sha256 = ?, accepted_suggestions = ?
         WHERE id = ?`
          )
          .run(...updateArgs, acceptedSuggestionsJson, existing.id);
      }
      return { before, supersededAcceptanceIds, supersededEditIds };
    });
    return { id: existing.id, updated: true, ...updateWithSupersede.immediate() };
  }

  // Create new edit. A fresh revision is also the exit path for the editor's
  // own stale discuss/rejected rows on this segment (batch 2): they become
  // 'superseded' — reviewer note preserved as history — so review actions on
  // the new row can't collide and the old row stops counting as awaiting work.
  // Same transaction as the INSERT: a save either fully lands or fully doesn't.
  //
  // Scoping note: the update-existing-pending branch above runs the identical
  // sweep for the same reason — see its comment. Under normal post-039
  // operation a pending row can only exist after an earlier INSERT already
  // superseded the stale rows, so the sweep here is usually a no-op by the
  // time it runs on the update path; it stays load-bearing for legacy
  // pre-039 data where that invariant doesn't hold.
  const insertWithSupersede = conn.transaction(() => {
    // G1.2 (spec §5.9): read inside the write's transaction; the research event filters it
    // (`record`), so this returns the raw ids.
    // item 20b: a saved revision supersedes the segment's active acceptance
    // (spec §7) — same transaction, same connection.
    const supersededAcceptanceIds = acceptanceService.supersedeForEdit(
      book,
      moduleId,
      segmentId,
      conn
    );
    const supersededEditIds = supersedeOwnStale();

    const result = conn
      .prepare(
        `INSERT INTO segment_edits
       (book, chapter, module_id, segment_id, original_content, edited_content,
        category, editor_note, editor_id, editor_username,
        served_version_id, occurrence, origin, displayed_edit_id, displayed_edit_sha256,
        accepted_suggestions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        book,
        chapter,
        moduleId,
        segmentId,
        originalContent,
        editedContent,
        category || null,
        editorNote || null,
        editorId,
        editorUsername,
        servedVersionId,
        occurrence,
        origin,
        displayedEditId,
        displayedEditSha256,
        acceptedSuggestionsJson === undefined ? null : acceptedSuggestionsJson
      );
    return { result, supersededAcceptanceIds, supersededEditIds };
  });
  const { result, supersededAcceptanceIds, supersededEditIds } = insertWithSupersede.immediate();

  // MT edit-lock (Track C2): once a module has been opened for editing, its MT
  // output must never be silently re-run and overwritten (see tools/lib/mt-lock.cjs).
  // Cheap correctness check via COUNT rather than threading "is this the first
  // edit" state through from the caller. Loud but non-blocking: a lock-write
  // failure must never break the edit save itself.
  try {
    const priorCount = conn
      .prepare(
        `SELECT count(*) AS n FROM segment_edits WHERE book = ? AND chapter = ? AND module_id = ?`
      )
      .get(book, chapter, moduleId).n;
    if (priorCount === 1) {
      // This INSERT was the first segment_edits row for the module.
      const { mtOutput } = segmentParser.getModulePaths(book, chapter, moduleId);
      // Guard against locking a module with no MT output on disk (e.g. test
      // fixtures using synthetic book/module ids that were never through
      // extraction+MT) — a real editing session always has an mtOutput file,
      // since that's what the editor loaded segments from in the first place.
      if (fs.existsSync(mtOutput)) {
        mtLock.writeMtLock(mtOutput, {
          reason: 'editing-started',
          firstEditId: result.lastInsertRowid,
        });
      }
    }
  } catch (err) {
    log.error({ err, book, chapter, moduleId }, 'MT lock write failed on first edit');
  }

  return { id: result.lastInsertRowid, updated: false, supersededEditIds, supersededAcceptanceIds };
}

/**
 * Get all segment edits for a module.
 */
function getModuleEdits(book, moduleId, statusFilter) {
  const conn = getDb();

  let query = `SELECT * FROM segment_edits WHERE book = ? AND module_id = ?`;
  const params = [book, moduleId];

  if (statusFilter) {
    query += ` AND status = ?`;
    params.push(statusFilter);
  }

  query += ` ORDER BY created_at DESC`;

  return conn.prepare(query).all(...params);
}

/**
 * Build the module's effective segments: faithful/MT baseline with the newest
 * live edit per segment overlaid (rejected and superseded rows are skipped).
 * "Newest" is the canonical (created_at, id) rule shared with
 * applyApprovedEdits — see lib/editRecency. NOTE: pending/discuss edits are
 * deliberately included (spellcheck/terminology consumers need draft state),
 * so this is "the draft state once everything live is approved", NOT literally
 * what apply would write today.
 *
 * @returns {Array<{segmentId, enContent, isContent}>}
 */
function buildEffectiveSegments(book, chapter, moduleId) {
  const data = segmentParser.loadModuleForEditing(book, chapter, moduleId);
  const latestBySeg = {};
  for (const e of getModuleEdits(book, moduleId)) {
    if (e.status === 'rejected' || e.status === 'superseded') continue;
    const cur = latestBySeg[e.segment_id];
    if (!cur || isNewer(e, cur)) latestBySeg[e.segment_id] = e;
  }
  return data.segments.map((s) => ({
    segmentId: s.segmentId,
    enContent: s.en,
    isContent: latestBySeg[s.segmentId]?.edited_content ?? s.is,
  }));
}

/**
 * Live terminology warnings for a single edited segment (Unit 3.1, save path).
 * Non-blocking: the EN comes from the extraction, the IS is the editor's draft.
 *
 * @returns {Array} terminology issues for that segment (may be empty)
 */
function getSegmentTerminologyWarnings(book, chapter, moduleId, segmentId, editedContent) {
  let enContent = '';
  try {
    const data = segmentParser.loadModuleForEditing(book, chapter, moduleId);
    enContent = data.segments.find((s) => s.segmentId === segmentId)?.en || '';
  } catch {
    return [];
  }
  if (!enContent) return [];
  return terminologyService.checkSegmentConsistency(
    enContent,
    editedContent,
    book,
    segmentId,
    chapter
  );
}

/**
 * Mechanical QA findings for a single edited segment (Unit 4): number slips and
 * untranslated-EN residue (spelling engine pluggable, off by default).
 * Non-blocking — advisory only.
 *
 * @returns {Array} qa findings for that segment (may be empty)
 */
function getSegmentQaFindings(book, chapter, moduleId, segmentId, editedContent) {
  let enContent = '';
  try {
    const data = segmentParser.loadModuleForEditing(book, chapter, moduleId);
    enContent = data.segments.find((s) => s.segmentId === segmentId)?.en || '';
  } catch {
    return [];
  }
  return qaCheckService.runChecks(enContent, editedContent);
}

/**
 * Per-module terminology report (Unit 3.2, submit gate): which approved terms
 * are still violated in the module's to-be-published content.
 *
 * @returns {{ violations: Array, checkedSegments: number }}
 */
function getModuleTerminologyReport(book, chapter, moduleId) {
  const segments = buildEffectiveSegments(book, chapter, moduleId);
  const violations = terminologyService.buildModuleTerminologyReport(segments, book, chapter);
  return { violations, checkedSegments: segments.length };
}

/**
 * Get edits for a specific segment.
 */
function getSegmentEdits(book, moduleId, segmentId) {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT * FROM segment_edits
     WHERE book = ? AND module_id = ? AND segment_id = ?
     ORDER BY created_at DESC`
    )
    .all(book, moduleId, segmentId);
}

/**
 * Get a single edit by ID.
 */
function getEditById(editId) {
  const conn = getDb();
  return conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
}

/**
 * §C210 ([USER] 2026-11-08): an edit that carries a discussion thread is never
 * deleted — the editor revises it instead, or a head editor rejects it, so no
 * discussion text is lost. segment_discussions references segment_edits with no
 * cascade, so without this check the delete failed with a raw FOREIGN KEY error.
 */
const HAS_DISCUSSION_MESSAGE =
  'Þessi breyting á umræðuþráð og verður ekki eytt. Breyttu henni frekar, eða biddu aðalritstjóra að hafna henni.';

function refuseIfDiscussed(conn, editId) {
  const { n } = conn
    .prepare(`SELECT COUNT(*) AS n FROM segment_discussions WHERE segment_edit_id = ?`)
    .get(editId);
  if (n > 0) {
    const err = new Error(HAS_DISCUSSION_MESSAGE);
    err.code = 'HAS_DISCUSSION';
    throw err;
  }
}

/**
 * Delete a pending segment edit (editor can withdraw before review).
 */
function deleteSegmentEdit(editId, editorId) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      // Use == for type-coercing comparison: SQLite TEXT column may store "99999.0"
      // while JS provides 99999 (number) — strict === would reject the owner's own edit
      // eslint-disable-next-line eqeqeq
      if (edit.editor_id != editorId) throw new Error('Not your edit');
      if (edit.status !== 'pending') throw new Error('Can only delete pending edits');
      refuseIfDiscussed(conn, editId);

      conn.prepare(`DELETE FROM segment_edits WHERE id = ?`).run(editId);
      return { deleted: true, before: edit };
    })
    .immediate();
}

// =====================================================================
// REVIEW ACTIONS (Head Editor)
// =====================================================================

const SUPERSEDED_BY_NEWER_MESSAGE = 'Nýrri samþykkt breyting er þegar til á þessum bút.';

// G1.21 + s25 (spec §6, §7): what the checked approval answers for each refusal. NOT_PENDING keeps
// the single route's message from before the check existed; a missing edit keeps its own.
const APPROVAL_REFUSAL_MESSAGES = Object.freeze({
  NOT_PENDING: 'Edit is not pending',
  SELF_APPROVAL:
    'Þú getur ekki samþykkt eigin breytingu. Annar aðalritstjóri þarf að samþykkja hana.',
  REVIEW_TEXT_CHANGED:
    'Textanum var breytt eftir að þú sást hann. Lestu nýja textann áður en þú samþykkir.',
  SUPERSEDED_BY_NEWER: SUPERSEDED_BY_NEWER_MESSAGE,
});

/**
 * Item 13 guard: approving an edit a newer APPROVED edit already outranks is a meaningless act —
 * convergent apply would supersede it immediately. A newer PENDING/discuss edit does NOT block
 * (normal review freedom).
 */
function hasNewerApproved(conn, edit) {
  return conn
    .prepare(
      `SELECT id, created_at FROM segment_edits
       WHERE book = ? AND module_id = ? AND segment_id = ? AND status = 'approved'`
    )
    .all(edit.book, edit.module_id, edit.segment_id)
    .some((e) => isNewer(e, edit));
}

/**
 * Why `reviewerId` may not approve `edit` now, or null when they may (G1.21 + s25; spec §6–§8).
 * The codes are checked in this order, and the first that applies is returned:
 * - `NOT_PENDING`: the edit is gone, or already decided;
 * - `SELF_APPROVAL`: the reviewer wrote it, in a book on SELF_APPROVAL_REFUSED_BOOKS (admins too);
 * - `REVIEW_TEXT_CHANGED`: `reviewedEditSha256` is missing or is not the hash of the edit's text
 *   now (all books);
 * - `SUPERSEDED_BY_NEWER`: a newer approved edit already outranks it.
 *
 * Reads only; the caller runs it inside its write transaction, so the answer holds at the write.
 *
 * @param {import('better-sqlite3').Database} conn
 * @param {object|undefined} edit the segment_edits row as read in that transaction
 * @param {{ reviewerId: string|number, reviewedEditSha256: string|null|undefined }} who
 * @returns {null|'NOT_PENDING'|'SELF_APPROVAL'|'REVIEW_TEXT_CHANGED'|'SUPERSEDED_BY_NEWER'}
 */
function approvalRefusal(conn, edit, { reviewerId, reviewedEditSha256 }) {
  if (!edit || edit.status !== 'pending') return 'NOT_PENDING';
  if (refusesSelfApproval(edit.book) && isSameAuthor(edit.editor_id, reviewerId)) {
    return 'SELF_APPROVAL';
  }
  if (
    typeof reviewedEditSha256 !== 'string' ||
    reviewedEditSha256 !== sha256Text(edit.edited_content)
  ) {
    return 'REVIEW_TEXT_CHANGED';
  }
  if (hasNewerApproved(conn, edit)) return 'SUPERSEDED_BY_NEWER';
  return null;
}

/**
 * Write one approval of `edit` (the single write shared by every approval path). Opens no
 * transaction: the caller holds one, and has already decided the approval may be written.
 *
 * @param {import('better-sqlite3').Database} conn
 * @param {object} edit the segment_edits row
 * @param {{ reviewerId: string|number, reviewerUsername: string, note?: string|null }} by
 * @returns {object} the row after the write
 */
function writeApproval(conn, edit, { reviewerId, reviewerUsername, note }) {
  conn
    .prepare(
      `UPDATE segment_edits
       SET status = 'approved',
           reviewer_id = ?,
           reviewer_username = ?,
           reviewer_note = ?,
           reviewed_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(reviewerId, reviewerUsername, note || null, edit.id);
  return conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(edit.id);
}

/**
 * Approve a segment edit, unchecked: no self-approval rule and no seen-text check. The approve
 * routes use approveEditChecked; this stays as the write test setups call.
 */
function approveEdit(editId, reviewerId, reviewerUsername, reviewerNote) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      if (edit.status !== 'pending') throw new Error('Edit is not pending');

      // Tell the head-editor now instead of silently flipping it later.
      if (hasNewerApproved(conn, edit)) {
        const err = new Error(SUPERSEDED_BY_NEWER_MESSAGE);
        err.code = 'SUPERSEDED_BY_NEWER';
        throw err;
      }

      return {
        ...writeApproval(conn, edit, {
          reviewerId,
          reviewerUsername,
          note: reviewerNote,
        }),
        before: edit,
      };
    })
    .immediate();
}

/**
 * Approve a segment edit if `approvalRefusal` allows it (G1.21 + s25; spec §6, §7). The check and
 * the write run in one IMMEDIATE transaction, so the text compared is the text approved.
 *
 * On a refusal it throws an Error whose `.code` is the refusal code, `.edit` the edit's current row
 * (null when it is gone) and `.currentSha256` the hash of that row's text (null when it is gone).
 *
 * @param {number} editId
 * @param {{ reviewerId: string|number, reviewerUsername: string, note?: string|null,
 *   reviewedEditSha256: string|null }} approval
 * @returns {object} the row after the write, with `before` (the row before it)
 */
function approveEditChecked(editId, { reviewerId, reviewerUsername, note, reviewedEditSha256 }) {
  const conn = getDb();
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      const code = approvalRefusal(conn, edit, { reviewerId, reviewedEditSha256 });
      if (code) {
        const err = new Error(edit ? APPROVAL_REFUSAL_MESSAGES[code] : 'Edit not found');
        err.code = code;
        err.edit = edit || null;
        err.currentSha256 = edit ? sha256Text(edit.edited_content) : null;
        throw err;
      }
      return { ...writeApproval(conn, edit, { reviewerId, reviewerUsername, note }), before: edit };
    })
    .immediate();
}

const EDIT_OUTSIDE_UNIT_MESSAGE = 'Breyting í beiðninni tilheyrir ekki þessari einingu.';

/**
 * Approve a unit's waiting edits together, in one action (G1.21 + s25; spec §8). One IMMEDIATE
 * transaction reads, decides and writes every item, so other editors' saves wait only for these
 * status writes; the caller runs every side effect after it returns.
 *
 * - First every item's row is read. An EXISTING edit whose book, chapter (compared as numbers) or
 *   module is not the unit's throws an Error with `code: 'EDIT_OUTSIDE_UNIT'` (and `editIds`)
 *   before anything is written, whatever that edit's status. `chapter-metadata` is one module id
 *   shared by every chapter (§C209), so the chapter is part of the unit.
 * - Then each item, in request order, is decided by `approvalRefusal` and, when nothing refuses it,
 *   written by `writeApproval` before the next item is decided. An approval earlier in the batch is
 *   therefore seen by a later item's SUPERSEDED_BY_NEWER check, exactly as the same approvals made
 *   one by one would see it.
 * - An edit that no longer exists (withdrawn after the list opened) is left out as NOT_PENDING.
 *
 * The caller has validated `items` (1 to 2,000, integer ids, no duplicates, a string or null hash).
 *
 * @param {{ book: string, chapter: number|string, moduleId: string,
 *   items: Array<{ editId: number, reviewedEditSha256: string|null }>,
 *   reviewerId: string|number, reviewerUsername: string }} batch
 * @returns {{ approved: object[], leftOut: object[] }} in request order:
 *   - `approved`: each row after the write, with `before` (the row before it) and
 *     `reviewedEditSha256` (that item's echo);
 *   - `leftOut`: `{ editId, code, echoedSha256, currentSha256, edit }`, where `edit` is the row as
 *     read in the transaction, or null for an edit that no longer exists (the caller needs its
 *     segment and place; it is never sent to a client).
 */
function approveEdits({ book, chapter, moduleId, items, reviewerId, reviewerUsername }) {
  const conn = getDb();
  const chapterNum = Number(chapter);
  const read = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`);
  return conn
    .transaction(() => {
      const rows = items.map((item) => read.get(item.editId));
      const outside = rows.filter(
        (row) =>
          row &&
          !(row.book === book && Number(row.chapter) === chapterNum && row.module_id === moduleId)
      );
      if (outside.length > 0) {
        const err = new Error(EDIT_OUTSIDE_UNIT_MESSAGE);
        err.code = 'EDIT_OUTSIDE_UNIT';
        err.editIds = outside.map((row) => row.id);
        throw err;
      }

      const approved = [];
      const leftOut = [];
      items.forEach(({ editId, reviewedEditSha256 }, i) => {
        const edit = rows[i];
        const code = approvalRefusal(conn, edit, { reviewerId, reviewedEditSha256 });
        if (code) {
          leftOut.push({
            editId,
            code,
            echoedSha256: reviewedEditSha256,
            currentSha256: edit ? sha256Text(edit.edited_content) : null,
            edit: edit || null,
          });
          return;
        }
        approved.push({
          ...writeApproval(conn, edit, { reviewerId, reviewerUsername, note: null }),
          before: edit,
          reviewedEditSha256,
        });
      });
      return { approved, leftOut };
    })
    .immediate();
}

/**
 * Reject a segment edit.
 */
function rejectEdit(editId, reviewerId, reviewerUsername, reviewerNote) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      if (edit.status !== 'pending') throw new Error('Edit is not pending');

      conn
        .prepare(
          `UPDATE segment_edits
       SET status = 'rejected',
           reviewer_id = ?,
           reviewer_username = ?,
           reviewer_note = ?,
           reviewed_at = CURRENT_TIMESTAMP
       WHERE id = ?`
        )
        .run(reviewerId, reviewerUsername, reviewerNote || null, editId);

      return {
        ...conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId),
        before: edit,
      };
    })
    .immediate();
}

/**
 * Mark a segment edit for discussion.
 */
function markForDiscussion(editId, reviewerId, reviewerUsername, reviewerNote) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      if (edit.status !== 'pending') throw new Error('Edit is not pending');

      conn
        .prepare(
          `UPDATE segment_edits
       SET status = 'discuss',
           reviewer_id = ?,
           reviewer_username = ?,
           reviewer_note = ?,
           reviewed_at = CURRENT_TIMESTAMP
       WHERE id = ?`
        )
        .run(reviewerId, reviewerUsername, reviewerNote || null, editId);

      return {
        ...conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId),
        before: edit,
      };
    })
    .immediate();
}

/**
 * Revert an approved edit back to pending (only if not yet applied to files).
 * Clears all reviewer fields so the edit can be re-reviewed. Refused when the
 * same editor already has a pending row on the segment (mirror of
 * returnEditToPending's guard): under the partial unique index on
 * (book, module_id, segment_id, editor_id) WHERE status = 'pending', flipping
 * this row to 'pending' too would otherwise hit a raw SQLite UNIQUE error.
 */
function unapproveEdit(editId) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      if (edit.status !== 'approved') throw new Error('Edit is not approved');
      if (edit.applied_at) throw new Error('Edit has already been applied to files');

      const pending = conn
        .prepare(
          `SELECT id FROM segment_edits
       WHERE book = ? AND module_id = ? AND segment_id = ? AND editor_id = ?
         AND status = 'pending'`
        )
        .get(edit.book, edit.module_id, edit.segment_id, edit.editor_id);
      if (pending) {
        const err = new Error(
          'Yfirlesarinn á nýrri breytingu í bið á þessum bút — farið yfir þá breytingu í staðinn.'
        );
        err.code = 'PENDING_EXISTS';
        throw err;
      }

      conn
        .prepare(
          `UPDATE segment_edits
       SET status = 'pending',
           reviewer_id = NULL,
           reviewer_username = NULL,
           reviewer_note = NULL,
           reviewed_at = NULL
       WHERE id = ?`
        )
        .run(editId);

      return {
        ...conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId),
        before: edit,
      };
    })
    .immediate();
}

/**
 * Return a discussed/rejected edit to pending for re-review (head-editor
 * manual exit path — mirror of unapproveEdit). Refused when the same editor
 * already has a pending row on the segment: the one-pending invariant would
 * be violated, and that pending row IS the editor's answer to the old one
 * (it supersedes it on save).
 */
function returnEditToPending(editId) {
  const conn = getDb();
  // G1.2 (spec §5.9): the before-image is read in the write's own transaction; IMMEDIATE takes the
  // write lock before the read, so the read is never followed by a failed upgrade (decision 45).
  return conn
    .transaction(() => {
      const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId);
      if (!edit) throw new Error('Edit not found');
      if (edit.status !== 'discuss' && edit.status !== 'rejected') {
        throw new Error('Edit is not in discuss/rejected status');
      }
      if (edit.applied_at) throw new Error('Edit has already been applied to files');

      const pending = conn
        .prepare(
          `SELECT id FROM segment_edits
       WHERE book = ? AND module_id = ? AND segment_id = ? AND editor_id = ?
         AND status = 'pending'`
        )
        .get(edit.book, edit.module_id, edit.segment_id, edit.editor_id);
      if (pending) {
        const err = new Error(
          'Yfirlesarinn á nýrri breytingu í bið á þessum bút — farið yfir þá breytingu í staðinn.'
        );
        err.code = 'PENDING_EXISTS';
        throw err;
      }

      conn
        .prepare(
          `UPDATE segment_edits
       SET status = 'pending',
           reviewer_id = NULL,
           reviewer_username = NULL,
           reviewer_note = NULL,
           reviewed_at = NULL
       WHERE id = ?`
        )
        .run(editId);

      return {
        ...conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(editId),
        before: edit,
      };
    })
    .immediate();
}

// =====================================================================
// MODULE REVIEWS
// =====================================================================

/**
 * Submit a module for review (after editor has made segment edits).
 *
 * A review covers one chapter's file: the pending-review check, the edit count
 * and the review_id stamp are all scoped to (book, chapter, module_id) (§C209).
 * `chapter-metadata` is one module id shared by every chapter, and a
 * (book, module_id) scope let a ch02 submit claim ch05's edits and block a ch05
 * submit. An ordinary module's rows all carry its one chapter, so the scope
 * changes nothing for it.
 */
function submitModuleForReview(params) {
  const { book, chapter, moduleId, submittedBy, submittedByUsername } = params;

  const conn = getDb();

  // Check for an existing pending review of this chapter's file
  const existing = conn
    .prepare(
      `SELECT id FROM module_reviews
     WHERE book = ? AND chapter = ? AND module_id = ? AND status IN ('pending', 'in_review')`
    )
    .get(book, chapter, moduleId);

  if (existing) {
    throw new Error('Module already has a pending review');
  }

  // Count segments
  const editCounts = conn
    .prepare(
      `SELECT
       COUNT(*) as total_edits,
       COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_edits
     FROM segment_edits
     WHERE book = ? AND chapter = ? AND module_id = ?`
    )
    .get(book, chapter, moduleId);

  // Create the review and claim the module's edits for it, in one transaction.
  // The tally then keys off review_id, not the fragile created_at >= submitted_at
  // window (which excluded a review's own edits, since they're made before
  // submission). See migration 038.
  //
  // Claimed = live edits (not rejected/superseded) that are either not yet tied to a review
  // (review_id IS NULL — new/self-approved edits) OR still unresolved
  // (pending/discuss — re-claimed from a prior completed cycle so the
  // changes-requested → fix → resubmit loop attributes them to the new review).
  // Already-resolved edits from a prior cycle (approved, review_id set) keep
  // their old review_id; that review's counts are frozen in its row, so this is
  // safe.
  const insertReview = conn.prepare(
    `INSERT INTO module_reviews
       (book, chapter, module_id, submitted_by, submitted_by_username, edited_segments)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  // One predicate for both statements, joined by concatenation: securityPayloads.test.js bans ${}
  // interpolation in this file's SQL.
  const STAMP_WHERE = `book = ? AND chapter = ? AND module_id = ?
       AND status NOT IN ('rejected', 'superseded')
       AND (review_id IS NULL OR status IN ('pending', 'discuss'))`;
  const stampEdits = conn.prepare('UPDATE segment_edits SET review_id = ? WHERE ' + STAMP_WHERE);
  const toStamp = conn.prepare(
    'SELECT id FROM segment_edits WHERE ' + STAMP_WHERE + ' ORDER BY id'
  );

  const { reviewId, stampedEditIds } = conn.transaction(() => {
    const result = insertReview.run(
      book,
      chapter,
      moduleId,
      submittedBy,
      submittedByUsername,
      editCounts.pending_edits
    );
    // G1.2 (spec §5.9): the ids it is about to stamp, read in the same transaction, are the
    // module-submit event's detail.
    const ids = toStamp.all(book, chapter, moduleId).map((r) => r.id);
    stampEdits.run(result.lastInsertRowid, book, chapter, moduleId);
    return { reviewId: result.lastInsertRowid, stampedEditIds: ids };
  })();

  return {
    id: reviewId,
    editedSegments: editCounts.pending_edits,
    stampedEditIds,
  };
}

/**
 * The unit's open edits at this moment, by any editor: waiting for a decision (`pending`, `discuss`), or approved
 * and not yet written into the file. "Merkja sem lokið" records these ids (register §C222). Scoped to
 * (book, chapter, module_id), since `chapter-metadata` is one module id across chapters (§C209).
 *
 * @param {string} book
 * @param {number} chapter
 * @param {string} moduleId
 * @returns {number[]} edit ids, ascending
 */
function openEditIds(book, chapter, moduleId) {
  return getDb()
    .prepare(
      `SELECT id FROM segment_edits
       WHERE book = ? AND chapter = ? AND module_id = ?
         AND (status IN ('pending', 'discuss') OR (status = 'approved' AND applied_at IS NULL))
       ORDER BY id`
    )
    .all(book, chapter, moduleId)
    .map((r) => r.id);
}

/**
 * Get pending module reviews.
 */
function getPendingModuleReviews(book) {
  const conn = getDb();

  let query = `SELECT * FROM module_reviews WHERE status IN ('pending', 'in_review')`;
  const params = [];

  if (book) {
    query += ` AND book = ?`;
    params.push(book);
  }

  query += ` ORDER BY submitted_at ASC`;

  return conn.prepare(query).all(...params);
}

/**
 * Get a module review with its segment edits — the edits of the review's own
 * chapter's file (§C209: `chapter-metadata` is one module id across chapters).
 */
function getModuleReviewWithEdits(reviewId) {
  const conn = getDb();

  const review = conn.prepare(`SELECT * FROM module_reviews WHERE id = ?`).get(reviewId);
  if (!review) throw new Error('Review not found');

  const edits = conn
    .prepare(
      `SELECT * FROM segment_edits
     WHERE book = ? AND chapter = ? AND module_id = ?
     ORDER BY created_at ASC`
    )
    .all(review.book, review.chapter, review.module_id);

  return { review, edits };
}

/**
 * Complete a module review (after all segment edits have been reviewed).
 */
function completeModuleReview(reviewId, reviewerId, reviewerUsername, notes) {
  const conn = getDb();

  const review = conn.prepare(`SELECT * FROM module_reviews WHERE id = ?`).get(reviewId);
  if (!review) throw new Error('Review not found');

  // Count segment edit statuses for THIS review cycle, keyed by review_id (the
  // edits stamped at submit time). The old created_at >= submitted_at window
  // mis-scoped this — see migration 038.
  const counts = conn
    .prepare(
      `SELECT
       COUNT(*) as total,
       COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
       COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
       COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
       COUNT(CASE WHEN status = 'discuss' THEN 1 END) as discuss
     FROM segment_edits
     WHERE review_id = ?`
    )
    .get(reviewId);

  const allReviewed = counts.pending === 0 && counts.discuss === 0;
  // Zero-approved completion (final-review wave, item 1d): allReviewed can go
  // true with nothing actually approved — e.g. submit (edit stamped to this
  // review) → discuss → editor revises (the discussed row becomes
  // 'superseded'; the fresh pending row is a NEW row with review_id NULL, so
  // it isn't scoped to this review) → complete sees pending=0, discuss=0 for
  // review_id=? and used to record 'approved' with counts.approved still 0.
  // The route then auto-applies on 'approved', and applyApprovedEdits throws
  // ('No approved edits to apply for this module') because there's nothing
  // to apply. Pre-039 the same sequence of human actions produced
  // 'changes_requested'. Only override when the review actually had edits
  // stamped to it (counts.total > 0) — an edge-case review submitted with
  // zero edits keeps the old allReviewed result instead of being forced to
  // changes_requested for no reason.
  const hasApprovals = counts.approved > 0 || counts.total === 0;
  const newStatus = allReviewed && hasApprovals ? 'approved' : 'changes_requested';

  conn
    .prepare(
      `UPDATE module_reviews
     SET status = ?,
         reviewed_by = ?,
         reviewed_by_username = ?,
         reviewed_at = CURRENT_TIMESTAMP,
         review_notes = ?,
         approved_segments = ?,
         rejected_segments = ?
     WHERE id = ?`
    )
    .run(
      newStatus,
      reviewerId,
      reviewerUsername,
      notes || null,
      counts.approved,
      counts.rejected,
      reviewId
    );

  return {
    status: newStatus,
    counts,
    allReviewed,
  };
}

// =====================================================================
// DISCUSSIONS
// =====================================================================

/**
 * Add a comment to a segment edit discussion.
 */
function addDiscussionComment(segmentEditId, userId, username, comment) {
  const conn = getDb();

  const edit = conn.prepare(`SELECT * FROM segment_edits WHERE id = ?`).get(segmentEditId);
  if (!edit) throw new Error('Edit not found');

  const result = conn
    .prepare(
      `INSERT INTO segment_discussions (segment_edit_id, user_id, username, comment)
     VALUES (?, ?, ?, ?)`
    )
    .run(segmentEditId, userId, username, comment);

  return { id: result.lastInsertRowid, edit };
}

/**
 * Get discussion thread for a segment edit.
 */
function getDiscussion(segmentEditId) {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT * FROM segment_discussions
     WHERE segment_edit_id = ?
     ORDER BY created_at ASC`
    )
    .all(segmentEditId);
}

// =====================================================================
// APPLY APPROVED EDITS TO FILES
// =====================================================================

const segmentParser = require('./segmentParser');

// Guard against infinite recursion in applyApprovedEdits
const _applyRetryState = new Map();
const MAX_APPLY_RETRIES = 1;

// The reviewer_note an apply writes over each loser it supersedes. Exported so the research
// event hashes the code's own string (plan decision 48), never a copy.
const SUPERSEDED_BY_NEWER_NOTE = 'Leyst úr gildi af nýrri samþykktri breytingu';

const byIdAscending = (rows) => [...rows].sort((x, y) => x.id - y.id);

/**
 * Apply all approved (and not yet applied) edits for a module to the
 * 03-faithful-translation/ segment file. Starts from the current baseline
 * (faithful file if present, else MT output) and overlays each segment's
 * newest approved edit that has not yet been applied.
 *
 * Contract (final review, 2026-07-17): already-applied content is the file's
 * own; deliberate file-side changes (a "Útgáfusaga" restore, a manual
 * faithful-file fix) must stick — apply only imposes newly-approved work.
 * Winner selection still spans ALL approved rows so a late older approval is
 * superseded rather than published (I12-R5), but the FILE overlay writes only
 * the winners whose applied_at is still null.
 *
 * Every segment_edits and segment_acceptances row this function reads or
 * writes is scoped to (book, chapter, module_id) — the one file it writes
 * (§C209), and so are the concordance rows its post-commit hook replaces
 * (concordanceService.indexModule). `chapter-metadata` is a single module id
 * shared by every chapter, and a (book, module_id) scope stamped other
 * chapters' winners applied without writing their text, and lapsed their
 * acceptances. Every writer stores the chapter whose directory it loaded the
 * module from, so an ordinary module's rows all carry its one chapter and the
 * scope changes nothing for it. The content_versions snapshot records this
 * chapter's segments under this chapter's next version number
 * (contentVersionService.snapshotModule).
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID
 * @param {{ appliedBy?: string|null }} [options] - `appliedBy`: username string
 *   recorded on the content_versions snapshot (parity with restore's
 *   attribution). Absent/null keeps the legacy unattributed snapshot.
 * @returns {object} { appliedCount, supersededCount, totalEditsMarked, acceptedCount,
 *   lapsedAcceptances, savedPath, before: { applied, superseded, selfHealReset: { edits,
 *   acceptances }, lapsedAcceptanceIds, stampedAcceptanceIds } } — `before` is for the research
 *   event only (G1.2, spec §5.9); every route strips it.
 */
function applyApprovedEdits(book, chapter, moduleId, options = {}) {
  // §C203: FIRST, before any read or write. The self-heal below resets applied_at OUTSIDE the
  // apply's transaction (in its own, committed first), so a hold checked any later would still
  // leave every edit marked unapplied.
  applyHold.assertFaithfulWritable(book);
  const appliedBy =
    typeof options.appliedBy === 'string' && options.appliedBy ? options.appliedBy : null;
  const conn = getDb();

  // Pre-check: any approved edits at all? (ordering is dead weight now that
  // winners are chosen by pickLatest inside the transaction — this query is
  // only ever used for its .length)
  const approvedEdits = conn
    .prepare(
      `SELECT id FROM segment_edits
       WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'
         AND applied_at IS NULL`
    )
    .all(book, chapter, moduleId);

  const unappliedAcceptances = conn
    .prepare(
      `SELECT COUNT(*) AS n FROM segment_acceptances
       WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'active'
         AND applied_at IS NULL`
    )
    .get(book, chapter, moduleId).n;

  if (approvedEdits.length === 0 && unappliedAcceptances === 0) {
    const anyApproved = conn
      .prepare(
        `SELECT COUNT(*) as count FROM segment_edits
         WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'`
      )
      .get(book, chapter, moduleId);

    const anyAcceptances = conn
      .prepare(
        `SELECT COUNT(*) AS count FROM segment_acceptances
         WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'active'`
      )
      .get(book, chapter, moduleId);

    if (anyApproved.count === 0 && anyAcceptances.count === 0) {
      throw new Error('No approved edits to apply for this module');
    }

    // Check if faithful file actually exists — if not, allow re-application
    const chDir = segmentParser.chapterDir(chapter);
    const faithfulPath = path.join(
      BOOKS_DIR,
      book,
      '03-faithful-translation',
      chDir,
      `${moduleId}-segments.is.md`
    );
    if (!fs.existsSync(faithfulPath)) {
      // Guard against infinite recursion
      const retryKey = `${book}:${moduleId}`;
      const retryCount = _applyRetryState.get(retryKey) || 0;
      if (retryCount >= MAX_APPLY_RETRIES) {
        _applyRetryState.delete(retryKey);
        throw new Error(
          'Max retries exceeded for applyApprovedEdits — faithful file still missing after reset'
        );
      }
      _applyRetryState.set(retryKey, retryCount + 1);

      // File was deleted — reset applied_at so edits can be re-applied. Only
      // this chapter's rows: another chapter's file may still hold its applied
      // text, and its rows must stay applied (§C209).
      // G1.2 (spec §5.9; decision 47): the rows the reset clears are read in the reset's own
      // IMMEDIATE transaction, by each UPDATE's own predicate, and the two UPDATEs now commit
      // together. The rows ride on the re-run's result for the apply event. If the re-run throws,
      // the reset stays committed, as before (Review Focus 28).
      const selfHealReset = conn
        .transaction(() => {
          const edits = conn
            .prepare(
              `SELECT * FROM segment_edits
               WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'
                 AND applied_at IS NOT NULL ORDER BY id`
            )
            .all(book, chapter, moduleId);
          const acceptances = conn
            .prepare(
              `SELECT * FROM segment_acceptances
               WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'active'
                 AND applied_at IS NOT NULL ORDER BY id`
            )
            .all(book, chapter, moduleId);
          conn
            .prepare(
              `UPDATE segment_edits SET applied_at = NULL
               WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'
                 AND applied_at IS NOT NULL`
            )
            .run(book, chapter, moduleId);
          // item 20b: the acceptance mirror of the reset — an acceptance-only
          // module whose faithful file vanished must also be rebuildable.
          conn
            .prepare(
              `UPDATE segment_acceptances SET applied_at = NULL
               WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'active'
                 AND applied_at IS NOT NULL`
            )
            .run(book, chapter, moduleId);
          return { edits, acceptances };
        })
        .immediate();
      try {
        const result = applyApprovedEdits(book, chapter, moduleId, options);
        _applyRetryState.delete(retryKey);
        result.before.selfHealReset = selfHealReset;
        return result;
      } catch (err) {
        _applyRetryState.delete(retryKey);
        throw err;
      }
    }

    throw new Error('All approved edits have already been applied');
  }

  // Use IMMEDIATE transaction to hold write lock for the entire apply cycle.
  // This prevents concurrent apply calls from reading the same edits.
  const applyTransaction = conn.transaction(() => {
    // Re-query inside the transaction to ensure consistency. Unapplied rows
    // gate the run; winners are then chosen across ALL approved rows —
    // applied or not — so a late approval of an older edit can never regress
    // a segment whose newer approved content already published (I12-R5).
    const unapplied = conn
      .prepare(
        `SELECT id FROM segment_edits
         WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'
           AND applied_at IS NULL`
      )
      .all(book, chapter, moduleId);

    const unappliedAccInTxn = conn
      .prepare(
        `SELECT COUNT(*) AS n FROM segment_acceptances
         WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'active'
           AND applied_at IS NULL`
      )
      .get(book, chapter, moduleId).n;
    if (unapplied.length === 0 && unappliedAccInTxn === 0) {
      throw new Error('Edits were applied by a concurrent request');
    }

    // 1. Load module data
    const data = segmentParser.loadModuleForEditing(book, chapter, moduleId);

    // Whole rows: they are also the before-images of the rows this apply applies and supersedes
    // (G1.2, spec §5.9), read here, before any write.
    const allApproved = conn
      .prepare(
        `SELECT * FROM segment_edits
         WHERE book = ? AND chapter = ? AND module_id = ? AND status = 'approved'`
      )
      .all(book, chapter, moduleId);

    // 2. Winner per segment = canonical newest (created_at, id) — the same
    // rule buildEffectiveSegments uses. Unapplied losers are superseded;
    // already-applied losers stay as resolved history (unchanged behavior).
    const bySegment = {};
    for (const edit of allApproved) {
      (bySegment[edit.segment_id] = bySegment[edit.segment_id] || []).push(edit);
    }
    const approvedLookup = {};
    const supersededIds = [];
    for (const [segId, list] of Object.entries(bySegment)) {
      const winner = pickLatest(list);
      approvedLookup[segId] = winner;
      for (const edit of list) {
        if (edit.id !== winner.id && edit.applied_at === null) {
          supersededIds.push(edit.id);
        }
      }
    }

    // 3. Warn about stale edits (segment IDs that no longer exist in current extraction)
    const currentSegIds = new Set(data.segments.map((s) => s.segmentId));
    for (const [segId, edit] of Object.entries(approvedLookup)) {
      if (!currentSegIds.has(segId)) {
        log.warn(
          { editId: edit.id, segmentId: segId },
          'Approved edit references segment that no longer exists in current extraction'
        );
      }
    }

    // 4. Build the full segment list. Overlay ONLY winners that are not yet
    // applied (the newly-approved work this apply publishes). Already-applied
    // content is the file's own: deliberate file-side changes (a "Útgáfusaga"
    // restore via contentVersionService.restoreVersion, or a manual faithful-file
    // fix) rewrite the file WITHOUT touching segment_edits and have no
    // neutralization path (unapproveEdit refuses applied edits), so re-imposing
    // an already-applied winner would silently revert them on every subsequent
    // apply. Apply only imposes newly-approved work; already-applied segments
    // keep seg.is (the current file baseline). (Winner selection still spans ALL
    // approved rows above — that's what supersedes an older late approval, I12-R5.)
    const segments = data.segments.map((seg) => {
      const winner = approvedLookup[seg.segmentId];
      const overlay = winner && winner.applied_at === null;
      return {
        segmentId: seg.segmentId,
        content: overlay ? winner.edited_content : seg.is,
      };
    });

    // 4b. Snapshot current content before overwriting (for rollback).
    // Must write on the apply's own connection: this runs inside an IMMEDIATE
    // write transaction, so a second connection's INSERT would hit SQLITE_BUSY
    // and the snapshot would be silently dropped (leaving an empty version
    // history despite a successful apply).
    const currentSegments = data.segments.map((seg) => ({
      segmentId: seg.segmentId,
      content: seg.is || '',
    }));
    try {
      contentVersionService.snapshotModule(
        book,
        chapter,
        moduleId,
        currentSegments,
        appliedBy,
        conn
      );
    } catch (snapErr) {
      log.error({ err: snapErr }, 'Content snapshot failed (non-fatal, continuing apply)');
    }

    // ---- ORDERING INVARIANT (C10-R1) -----------------------------------
    // Every DATABASE mutation runs BEFORE the file write, so the file write is
    // the LAST mutation in this transaction. The write is irreversible (atomic
    // temp-file + rename) and SQLite cannot roll it back; there is deliberately
    // no file-side unwind, because the apply path is self-healing — `applied_at`
    // is the retry gate (step 4's `overlay` test), so a rollback leaves winners
    // unapplied and the next apply re-writes byte-identical content. Ordering
    // is what keeps the file and the DB from diverging: in particular the
    // step-4b `content_versions` snapshot now commits or rolls back TOGETHER
    // with the file's advance, instead of the pre-apply content vanishing from
    // "Útgáfusaga" while the file had already moved on.
    //
    // Do NOT append DB work below the write (step 7) — that is exactly how the
    // window was widened before (item 20b appended the acceptance lifecycle
    // there). Anything new belongs above it.
    // ---------------------------------------------------------------------

    // 5. Mark winning edits as applied; mark losing approved edits as superseded.
    // Only stamp winners not already applied — appliedCount reports what THIS
    // apply newly published. `newlyApplied` is captured once, off the in-memory
    // rows read in step 1, and reused by the post-write sample check below so
    // that check cannot be perturbed by the UPDATEs running first.
    const newlyApplied = Object.values(approvedLookup).filter((e) => e.applied_at === null);
    const winnerIds = newlyApplied.map((e) => e.id);
    const appliedCount = winnerIds.length;
    const markApplied = conn.prepare(
      `UPDATE segment_edits SET applied_at = CURRENT_TIMESTAMP WHERE id = ?`
    );
    const markSuperseded = conn.prepare(
      `UPDATE segment_edits SET status = 'superseded', reviewer_note = ?, applied_at = CURRENT_TIMESTAMP WHERE id = ?`
    );
    const byId = new Map(allApproved.map((e) => [e.id, e]));

    for (const id of winnerIds) {
      markApplied.run(id);
    }
    for (const id of supersededIds) {
      markSuperseded.run(SUPERSEDED_BY_NEWER_NOTE, id);
    }

    // 6. Acceptance lifecycle (item 20b, spec §7): lapse attestations whose
    // bytes this apply is about to change, then stamp the surviving active ones
    // as published. Same connection, same transaction — atomic with the file
    // bookkeeping. Both are DB-only (`lapseDriftedIds` compares against the
    // in-memory `segments` array, never re-reading disk), which is what makes
    // running them before the write behaviour-preserving. `segments` is the
    // exact array written to disk in step 7. G1.2 (spec §5.9; decisions 46, 48): each returns the
    // ids it changed, so the counts below are the lengths of the lists the apply event carries.
    const lapsedAcceptanceIds = acceptanceService.lapseDriftedIds(
      book,
      chapter,
      moduleId,
      segments,
      conn
    );
    const lapsedAcceptances = lapsedAcceptanceIds.length;
    const stampedAcceptanceIds = acceptanceService.stampAppliedIds(book, chapter, moduleId, conn);
    const acceptedCount = stampedAcceptanceIds.length;

    // 7. Write to 03-faithful-translation/ — the LAST mutation before COMMIT.
    const savedPath = segmentParser.saveModuleSegments(book, chapter, moduleId, segments);

    // 7b. Verify the file was actually written. These are the only statements
    // after the write, and they throw ONLY when the write itself failed — that
    // is the invariant step 5/6 exist above the write to preserve.
    if (!fs.existsSync(savedPath)) {
      throw new Error(`Failed to write faithful file: ${savedPath}`);
    }
    const written = fs.readFileSync(savedPath, 'utf-8');
    if (written.length === 0) {
      // The one branch where the file DID change and the DB still rolls back to
      // "nothing applied". Benign and convergent: the next apply rewrites the
      // same content, and the prior content is in the timestamped `.bak`.
      throw new Error(`Faithful file written but empty: ${savedPath}`);
    }
    // Verify at least one NEWLY-APPLIED edit's content appears in the file.
    // Sample only from newly-applied winners — an apply that overlays nothing
    // (every winner already applied; the run just rewrote identical baseline
    // content, or the file was restored out-of-band) has no content to look
    // for, so skip the check rather than false-warn on a restored segment.
    const sampleEdit = newlyApplied[0];
    const sampleText = sampleEdit?.edited_content || '';
    if (sampleText && !written.includes(sampleText.substring(0, Math.min(50, sampleText.length)))) {
      log.warn(
        { segmentId: sampleEdit.segment_id },
        'Sample edit content not found in faithful file — segment ID format may not match'
      );
    }

    return {
      appliedCount,
      supersededCount: supersededIds.length,
      totalEditsMarked: winnerIds.length + supersededIds.length,
      acceptedCount,
      lapsedAcceptances,
      savedPath,
      // G1.2 (spec §5.9): rows as read above, before step 5's writes; ids ascending. The routes
      // strip this key (decision 44).
      before: {
        applied: byIdAscending(newlyApplied),
        superseded: byIdAscending(supersededIds.map((id) => byId.get(id))),
        selfHealReset: { edits: [], acceptances: [] }, // set by the self-heal's own frame
        lapsedAcceptanceIds,
        stampedAcceptanceIds,
      },
    };
  });

  const result = applyTransaction.immediate();

  // Derived review-status sidecar (item 20b) — best-effort; it regenerates
  // on the next apply/restore if this write fails.
  try {
    acceptanceService.writeReviewStatusSidecar(book, chapter, moduleId, conn);
  } catch (err) {
    log.error({ err, book, moduleId }, 'Review-status sidecar write failed');
  }

  // Auto-advance status (best-effort, outside transaction)
  try {
    const chDir = segmentParser.chapterDir(chapter);
    const mtOutputDir = path.join(BOOKS_DIR, book, '02-mt-output', chDir);
    const faithfulDir = path.join(BOOKS_DIR, book, '03-faithful-translation', chDir);

    if (fs.existsSync(mtOutputDir) && fs.existsSync(faithfulDir)) {
      const mtModules = fs
        .readdirSync(mtOutputDir)
        .filter((f) => f.endsWith('-segments.is.md'))
        .map((f) => f.replace('-segments.is.md', ''));
      const faithfulModules = fs
        .readdirSync(faithfulDir)
        .filter((f) => f.endsWith('-segments.is.md'))
        .map((f) => f.replace('-segments.is.md', ''));

      const allModulesReviewed = mtModules.every((m) => faithfulModules.includes(m));

      if (allModulesReviewed) {
        advanceChapterStatus(book, chapter, 'linguisticReview');
      }
    }
  } catch (err) {
    log.error({ err }, 'Auto-advance linguisticReview failed');
  }

  // Keep the book's TMX current (debounced, fire-and-forget — see tmService).
  // The faithful files this apply just wrote are the TM source.
  try {
    tmService.scheduleTmRegen(book);
  } catch (err) {
    log.error({ err }, 'Scheduling TM regeneration failed');
  }

  // Keep the concordance index current with the freshly-applied module
  // (cheap, synchronous; best-effort — never break the apply path).
  try {
    concordanceService.indexModule(book, chapter, moduleId);
  } catch (err) {
    log.error({ err }, 'Concordance indexing failed');
  }

  return result;
}

/**
 * Get apply status for a module: how many approved edits are pending application.
 *
 * @param {string} book - Book slug
 * @param {string} moduleId - Module ID
 * @returns {object} { unappliedCount, appliedCount, totalApproved }
 */
function getApplyStatus(book, moduleId, chapter) {
  const conn = getDb();

  // When the chapter is known, count that chapter's rows only — the rows its
  // apply would touch (§C209: `chapter-metadata` is one module id across every
  // chapter). Unknown chapter (null) keeps the module-wide count.
  const chapterKnown = chapter !== undefined && chapter !== null;
  const chapterOrNull = chapterKnown ? chapter : null;

  const counts = conn
    .prepare(
      `SELECT
         COUNT(CASE WHEN applied_at IS NULL THEN 1 END) as unapplied_count,
         COUNT(CASE WHEN applied_at IS NOT NULL THEN 1 END) as applied_count,
         COUNT(*) as total_approved
       FROM segment_edits
       WHERE book = ? AND module_id = ? AND (? IS NULL OR chapter = ?) AND status = 'approved'`
    )
    .get(book, moduleId, chapterOrNull, chapterOrNull);

  const accCounts = conn
    .prepare(
      `SELECT
         COUNT(CASE WHEN applied_at IS NULL THEN 1 END) AS unapplied_acceptances,
         COUNT(CASE WHEN applied_at IS NOT NULL THEN 1 END) AS applied_acceptances
       FROM segment_acceptances
       WHERE book = ? AND module_id = ? AND (? IS NULL OR chapter = ?) AND status = 'active'`
    )
    .get(book, moduleId, chapterOrNull, chapterOrNull);

  // When the chapter is known, report whether the faithful file actually exists.
  // If every approved edit is marked applied but the file is gone (e.g. it was
  // deleted out of band), the module can be *rebuilt*: applyApprovedEdits
  // self-heals by resetting applied_at and re-applying. `canRebuild` lets the
  // UI re-enable the apply button for that recovery instead of greying it out.
  let faithfulExists = null;
  let canRebuild = false;
  if (chapterKnown) {
    const chDir = segmentParser.chapterDir(chapter);
    const faithfulPath = path.join(
      BOOKS_DIR,
      book,
      '03-faithful-translation',
      chDir,
      `${moduleId}-segments.is.md`
    );
    faithfulExists = fs.existsSync(faithfulPath);
    canRebuild =
      !faithfulExists &&
      counts.unapplied_count === 0 &&
      accCounts.unapplied_acceptances === 0 &&
      (counts.applied_count > 0 || accCounts.applied_acceptances > 0);
  }

  // §C203: when the book is held, the editor shows this reason and enables no apply button.
  return {
    ...counts,
    ...accCounts,
    faithful_exists: faithfulExists,
    can_rebuild: canRebuild,
    held: applyHold.faithfulWriteHold(book),
  };
}

// =====================================================================
// STATISTICS
// =====================================================================

/**
 * Get editing statistics for a module.
 *
 * When the chapter is known, count that chapter's rows only — the rows its
 * submit would claim (§C209: `chapter-metadata` is one module id across every
 * chapter, and these stats gate the editor's submit button). Unknown chapter
 * (null) keeps the module-wide count.
 */
function getModuleStats(book, moduleId, chapter) {
  const conn = getDb();
  const chapterOrNull = chapter !== undefined && chapter !== null ? chapter : null;

  const editStats = conn
    .prepare(
      `SELECT
       COUNT(*) as total_edits,
       COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
       COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
       COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
       COUNT(CASE WHEN status = 'discuss' THEN 1 END) as discuss,
       COUNT(DISTINCT segment_id) as segments_edited,
       COUNT(DISTINCT editor_id) as editors,
       COUNT(CASE WHEN category = 'terminology' THEN 1 END) as cat_terminology,
       COUNT(CASE WHEN category = 'accuracy' THEN 1 END) as cat_accuracy,
       COUNT(CASE WHEN category = 'readability' THEN 1 END) as cat_readability,
       COUNT(CASE WHEN category = 'style' THEN 1 END) as cat_style,
       COUNT(CASE WHEN category = 'omission' THEN 1 END) as cat_omission
     FROM segment_edits
     WHERE book = ? AND module_id = ? AND (? IS NULL OR chapter = ?)`
    )
    .get(book, moduleId, chapterOrNull, chapterOrNull);

  // item 20b: active MT acceptances are the second reviewed-tier signal
  // (spec §8 metrics redefinition — reviewed = approved edit ∪ active acceptance).
  const accepted = conn
    .prepare(
      `SELECT COUNT(*) as n FROM segment_acceptances
       WHERE book = ? AND module_id = ? AND (? IS NULL OR chapter = ?) AND status = 'active'`
    )
    .get(book, moduleId, chapterOrNull, chapterOrNull).n;

  return { ...editStats, accepted };
}

/**
 * Get cross-chapter review queue with edit counts per module.
 *
 * @param {string} [book] - Optional book filter
 * @returns {Array} Array of review items with edit counts
 */
function getReviewQueue(book) {
  const conn = getDb();

  let query = `
    SELECT
      mr.id,
      mr.book,
      mr.chapter,
      mr.module_id,
      mr.submitted_by_username,
      mr.submitted_at,
      mr.status,
      mr.edited_segments,
      COUNT(CASE WHEN se.status = 'pending' THEN 1 END) as pending_edits,
      COUNT(CASE WHEN se.status = 'approved' THEN 1 END) as approved_edits,
      COUNT(CASE WHEN se.status = 'rejected' THEN 1 END) as rejected_edits,
      COUNT(CASE WHEN se.status = 'discuss' THEN 1 END) as discuss_edits
    FROM module_reviews mr
    LEFT JOIN segment_edits se
      ON se.review_id = mr.id
    WHERE mr.status IN ('pending', 'in_review')`;

  const params = [];
  if (book) {
    query += ` AND mr.book = ?`;
    params.push(book);
  }

  query += `
    GROUP BY mr.id
    ORDER BY mr.submitted_at ASC`;

  return conn.prepare(query).all(...params);
}

// =====================================================================
// GLOBAL STATISTICS (for dashboard)
// =====================================================================

/**
 * Get aggregate edit statistics across all books/modules.
 */
function getGlobalEditStats() {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as total_pending,
        COUNT(CASE WHEN status = 'approved' THEN 1 END) as total_approved,
        COUNT(CASE WHEN status = 'rejected' THEN 1 END) as total_rejected,
        COUNT(CASE WHEN status = 'discuss' THEN 1 END) as total_discuss,
        COUNT(CASE WHEN status = 'approved' AND applied_at IS NOT NULL THEN 1 END) as total_applied,
        COUNT(DISTINCT module_id) as modules_with_edits,
        COUNT(DISTINCT editor_id) as active_editors,
        COUNT(*) as total_edits
      FROM segment_edits`
    )
    .get();
}

/**
 * Get edits marked for discussion (for attention panel).
 */
function getDiscussEdits(limit = 10) {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT book, chapter, module_id, segment_id, editor_username, editor_note
      FROM segment_edits WHERE status = 'discuss'
      ORDER BY created_at DESC LIMIT ?`
    )
    .all(Math.min(limit, 200));
}

/**
 * Count edits marked for discussion. A separate function on purpose: the
 * dashboard's "til umræðu" stat used to be `getDiscussEdits(10).length`, which
 * silently saturated at the page size (C10-R4). A count is not a page.
 *
 * @returns {number}
 */
function countDiscussEdits() {
  const conn = getDb();
  return conn.prepare(`SELECT COUNT(*) AS n FROM segment_edits WHERE status = 'discuss'`).get().n;
}

/**
 * Get one book's edits marked for discussion, newest first.
 *
 * A separate function on purpose (register C15 b): the editorial-progress route
 * used to take `getDiscussEdits(50)`, a page across every book, and filter it to
 * one book, so a book's edits vanished from its own view once 50 newer ones
 * existed elsewhere. A page of all books is not one book's set.
 *
 * @param {string} book - Book slug
 * @param {number} [limit=10]
 * @returns {Array<{book: string, chapter: number, module_id: string, segment_id: string, editor_username: string, editor_note: string|null}>}
 */
function getBookDiscussEdits(book, limit = 10) {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT book, chapter, module_id, segment_id, editor_username, editor_note
      FROM segment_edits WHERE status = 'discuss' AND book = ?
      ORDER BY created_at DESC LIMIT ?`
    )
    .all(book, Math.min(limit, 200));
}

/**
 * Count one book's edits marked for discussion. A count, not the length of a
 * page (cf. `countDiscussEdits`).
 *
 * @param {string} book - Book slug
 * @returns {number}
 */
function countBookDiscussEdits(book) {
  const conn = getDb();
  return conn
    .prepare(`SELECT COUNT(*) AS n FROM segment_edits WHERE status = 'discuss' AND book = ?`)
    .get(book).n;
}

/**
 * Get per-module edit aggregation for a specific book, grouped by chapter.
 * Single DB query returns edit counts for every module that has any edits.
 *
 * @param {string} book - Book slug
 * @returns {Array} Array of { chapter, module_id, pending, approved, rejected, discuss, applied, segments_edited }
 */
function getBookEditsByModule(book) {
  const conn = getDb();
  return conn
    .prepare(
      `SELECT
        chapter,
        module_id,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
        COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
        COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
        COUNT(CASE WHEN status = 'discuss' THEN 1 END) as discuss,
        COUNT(CASE WHEN status = 'approved' AND applied_at IS NOT NULL THEN 1 END) as applied,
        COUNT(DISTINCT segment_id) as segments_edited
      FROM segment_edits
      WHERE book = ?
      GROUP BY chapter, module_id`
    )
    .all(book);
}

/**
 * Per-module reviewed-segment counts: DISTINCT(segment with an approved edit
 * ∪ segment with an active acceptance), keyed by chapter, then module_id. The
 * chapter is in the key because `chapter-metadata` is one module id shared by
 * every chapter: keyed by module id alone it got one book-wide number, and each
 * chapter's metadata read "complete" once any chapter's was reviewed (register
 * §C209 residue, C59). Extracted from
 * getEditorialProgress (item 20b final-review F3) so routes/status.js's
 * per-module/per-chapter completion can use the exact same UNION instead of
 * drifting out of sync with the book-wide summary (which was already
 * acceptance-aware per item 20b Task 8, while the route stayed edits-only).
 *
 * @param {string} book - Book slug
 * @returns {Object<number, Object<string, number>>} chapter -> moduleId ->
 *   distinct reviewed segment count (the appendices are chapter -1)
 */
function getReviewedSegmentsByModule(book) {
  const conn = getDb();
  const reviewedByModule = {};
  for (const row of conn
    .prepare(
      `SELECT chapter, module_id, COUNT(DISTINCT segment_id) as reviewed FROM (
         SELECT chapter, module_id, segment_id FROM segment_edits
          WHERE book = ? AND status = 'approved'
         UNION
         SELECT chapter, module_id, segment_id FROM segment_acceptances
          WHERE book = ? AND status = 'active'
       ) GROUP BY chapter, module_id`
    )
    .all(book, book)) {
    if (!reviewedByModule[row.chapter]) reviewedByModule[row.chapter] = {};
    reviewedByModule[row.chapter][row.module_id] = row.reviewed;
  }
  return reviewedByModule;
}

/**
 * Per-module handled-segment counts: DISTINCT(segment with any edit, whatever its status ∪ segment with an active
 * acceptance), keyed like getReviewedSegmentsByModule. This is the rule the unit's own progress bar counts by
 * (`handledCounts()` in public/js/segment-editor.js: a row with an edit or a confirmation), so Framvinda's
 * "Yfirfarnir" names the number the unit shows (IR-28, interface design three, build note 5); getUnitCounts below uses it.
 * Every reviewed segment is handled, so handled is never below reviewed.
 *
 * @param {string} book - Book slug
 * @returns {Object<number, Object<string, number>>} chapter -> moduleId -> distinct handled segment count (the
 *   appendices are chapter -1)
 */
function getHandledSegmentsByModule(book) {
  const conn = getDb();
  const handledByModule = {};
  for (const row of conn
    .prepare(
      `SELECT chapter, module_id, COUNT(DISTINCT segment_id) as handled FROM (
         SELECT chapter, module_id, segment_id FROM segment_edits
          WHERE book = ?
         UNION
         SELECT chapter, module_id, segment_id FROM segment_acceptances
          WHERE book = ? AND status = 'active'
       ) GROUP BY chapter, module_id`
    )
    .all(book, book)) {
    if (!handledByModule[row.chapter]) handledByModule[row.chapter] = {};
    handledByModule[row.chapter][row.module_id] = row.handled;
  }
  return handledByModule;
}

/**
 * IR-24 (interface design three, build note 6): each unit's count as the unit's own progress bar shows it, "12/202 bútar
 * afgreiddir": the rows handled (any edit or an active acceptance, as getHandledSegmentsByModule counts them) out of the
 * unit's rows. Handled is never above the total: an edited row can be gone from the English file.
 *
 * The total is countModuleSegments, which Framvinda counts by too; a test over every unit holds it equal to the rows the
 * unit shows (unitCounts.test.js).
 *
 * @param {string} book - Book slug
 * @param {number} chapter - Chapter number (-1 for the appendices)
 * @param {string[]} moduleIds - The units to count
 * @param {Object<number, Object<string, number>>} [handledByModule] - getHandledSegmentsByModule(book), when the caller
 *   already has it
 * @returns {Object<string, {handled: number, total: number}>} moduleId -> its count
 */
function getUnitCounts(
  book,
  chapter,
  moduleIds,
  handledByModule = getHandledSegmentsByModule(book)
) {
  const segmentParser = require('./segmentParser');
  const counts = {};
  for (const moduleId of moduleIds) {
    const total = segmentParser.countModuleSegments(book, chapter, moduleId);
    const handled = handledByModule[chapter]?.[moduleId] || 0;
    counts[moduleId] = { handled: Math.min(handled, total), total };
  }
  return counts;
}

/**
 * A percentage of rows done that reaches 100 only when every row is done (IR-28): one decimal, and 99.9 at most while
 * a row is left, so 1999 of 2000 does not round to 100.
 *
 * @param {number} done
 * @param {number} total
 * @returns {number}
 */
function percentDone(done, total) {
  if (!(total > 0)) return 0;
  if (done >= total) return 100;
  return Math.min(99.9, Math.round((done / total) * 1000) / 10);
}

/**
 * Get per-chapter and book-wide editorial progress using DISTINCT segment counts.
 *
 * Uses COUNT(DISTINCT segment_id) rather than edit record counts, so that
 * multiple edits to the same segment are not over-counted.
 *
 * @param {string} book - Book slug
 * @returns {{ chapters: Object, summary: Object }}
 */
function getEditorialProgress(book) {
  const conn = getDb();

  // 1. Get DISTINCT segment counts per chapter from DB
  //    This is the key fix: counting distinct segment_ids, not edit records.
  //    item 20b (spec §8 metrics redefinition): approved_segments is now the
  //    reviewed UNION — DISTINCT(segment with approved edit ∪ segment with
  //    active acceptance). Driven from a chapter-keyed UNION ALL rather than
  //    a LEFT JOIN off the edits subquery, because an acceptance-only chapter
  //    (active acceptances, zero segment_edits rows) has no row on the edits
  //    side to join from and would otherwise be dropped entirely.
  //    IR-28: handled_segments, the rows with any edit or an active acceptance, from the same rows, so it is never
  //    below approved_segments.
  const editRows = conn
    .prepare(
      `SELECT
         chapter,
         SUM(edited) as edited_segments,
         SUM(reviewed) as approved_segments,
         SUM(handled) as handled_segments
       FROM (
         SELECT chapter, COUNT(DISTINCT segment_id) as edited, 0 as reviewed, 0 as handled
           FROM segment_edits WHERE book = ? GROUP BY chapter
         UNION ALL
         SELECT chapter, 0 as edited, COUNT(DISTINCT segment_id) as reviewed, 0 as handled FROM (
           SELECT chapter, segment_id FROM segment_edits
            WHERE book = ? AND status = 'approved'
           UNION
           SELECT chapter, segment_id FROM segment_acceptances
            WHERE book = ? AND status = 'active'
         ) GROUP BY chapter
         UNION ALL
         SELECT chapter, 0 as edited, 0 as reviewed, COUNT(DISTINCT segment_id) as handled FROM (
           SELECT chapter, segment_id FROM segment_edits
            WHERE book = ?
           UNION
           SELECT chapter, segment_id FROM segment_acceptances
            WHERE book = ? AND status = 'active'
         ) GROUP BY chapter
       )
       GROUP BY chapter`
    )
    .all(book, book, book, book, book);

  const editMap = {};
  for (const row of editRows) {
    editMap[row.chapter] = row;
  }

  // 2. Get segment totals from filesystem + count module completion
  const segmentParser = require('./segmentParser');
  const chapterNums = segmentParser.listChapters(book);
  const chapters = {};
  let totalApproved = 0;
  let totalEdited = 0;
  let totalHandled = 0;
  let totalSegments = 0;
  let modulesComplete = 0;
  let totalModules = 0;

  // item 20b: module completion counts DISTINCT(approved-edit ∪ active-
  // acceptance) segments — reviewed(segment) has two flavors now (spec §8).
  const reviewedByModule = getReviewedSegmentsByModule(book);

  for (const chNum of chapterNums) {
    const modules = segmentParser.listChapterModules(book, chNum);
    let chSegments = 0;

    for (const mod of modules) {
      const segCount = segmentParser.countModuleSegments(book, chNum, mod.moduleId);
      chSegments += segCount;
      totalModules++;

      // Module is "complete" when reviewed (approved ∪ accepted) segments
      // cover the segment count (item 20b redefinition; F18-class comms —
      // numbers RISE at deploy, see register MTA-R1).
      const reviewedCount = reviewedByModule[chNum]?.[mod.moduleId] || 0;
      if (segCount > 0 && reviewedCount >= segCount) {
        modulesComplete++;
      }
    }

    const edits = editMap[chNum] || {
      approved_segments: 0,
      edited_segments: 0,
      handled_segments: 0,
    };

    chapters[chNum] = {
      approvedSegments: edits.approved_segments,
      editedSegments: edits.edited_segments,
      handledSegments: edits.handled_segments,
      totalSegments: chSegments,
      percentComplete: percentDone(edits.approved_segments, chSegments),
    };

    totalApproved += edits.approved_segments;
    totalEdited += edits.edited_segments;
    totalHandled += edits.handled_segments;
    totalSegments += chSegments;
  }

  return {
    chapters,
    summary: {
      approvedSegments: totalApproved,
      editedSegments: totalEdited,
      handledSegments: totalHandled,
      totalSegments,
      totalModules,
      modulesComplete,
      percentComplete: percentDone(totalApproved, totalSegments),
    },
  };
}

/** @internal Test-only: inject an in-memory DB instance */
function _setTestDb(testDb) {
  db = testDb;
}

/** @internal Test-only: override BOOKS_DIR for isolated tests */
function _setTestBooksDir(dir) {
  BOOKS_DIR = dir;
}

module.exports = {
  // The connection: a served-version mint runs on it, so the mint and a save share one
  // connection and one transaction (spec §5.6 step 6)
  getDb,
  // Segment edits
  saveSegmentEdit,
  checkEditConflict,
  getModuleEdits,
  getSegmentEdits,
  getEditById,
  deleteSegmentEdit,
  buildEffectiveSegments,
  // Review actions
  approveEdit,
  approveEditChecked,
  approveEdits,
  approvalRefusal,
  writeApproval,
  rejectEdit,
  markForDiscussion,
  unapproveEdit,
  returnEditToPending,
  // Module reviews
  submitModuleForReview,
  openEditIds,
  getPendingModuleReviews,
  getModuleReviewWithEdits,
  completeModuleReview,
  // Apply to files
  applyApprovedEdits,
  getApplyStatus,
  SUPERSEDED_BY_NEWER_NOTE,
  // Discussions
  addDiscussionComment,
  getDiscussion,
  // Terminology QA (Unit 3)
  getSegmentTerminologyWarnings,
  getModuleTerminologyReport,
  // Mechanical QA (Unit 4)
  getSegmentQaFindings,
  // Statistics
  getModuleStats,
  getGlobalEditStats,
  getDiscussEdits,
  getBookDiscussEdits,
  countBookDiscussEdits,
  countDiscussEdits,
  // Review queue
  getReviewQueue,
  // Per-book aggregation
  getBookEditsByModule,
  getEditorialProgress,
  getHandledSegmentsByModule,
  getReviewedSegmentsByModule,
  getUnitCounts,
  // Test helpers
  _setTestDb,
  _setTestBooksDir,
};
