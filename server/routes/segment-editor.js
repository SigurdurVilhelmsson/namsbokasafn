/**
 * Segment Editor Routes
 *
 * API endpoints for the segment-level linguistic editor.
 * Editors work on individual segments within module files,
 * tagging changes with categories for head editor review.
 *
 * Endpoints:
 *   GET  /api/segment-editor/:book/:chapter          List modules in chapter
 *   GET  /api/segment-editor/:book/:chapter/:moduleId Load module for editing
 *   POST /api/segment-editor/:book/:chapter/:moduleId/edit  Save segment edit
 *   DELETE /api/segment-editor/edit/:editId                  Delete pending edit
 *   POST /api/segment-editor/:book/:chapter/:moduleId/submit Submit for review
 *
 *   GET  /api/segment-editor/reviews                  List pending module reviews
 *   GET  /api/segment-editor/review-queue             Cross-chapter review queue with SLA
 *   GET  /api/segment-editor/reviews/:reviewId        Get review with edits
 *   POST /api/segment-editor/edit/:editId/approve     Approve segment edit
 *   POST /api/segment-editor/edit/:editId/reject      Reject segment edit
 *   POST /api/segment-editor/edit/:editId/discuss     Mark for discussion
 *   POST /api/segment-editor/reviews/:reviewId/complete  Complete module review
 *   POST /api/segment-editor/edit/:editId/comment     Add discussion comment
 *   GET  /api/segment-editor/edit/:editId/comments    Get discussion thread
 *   GET  /api/segment-editor/:book/:chapter/:moduleId/terms  Term matches per segment
 *   GET  /api/segment-editor/terminology/lookup              Quick term lookup
 *   GET  /api/segment-editor/:book/:chapter/:moduleId/stats  Get module stats
 *
 *   GET  /api/segment-editor/:book/:chapter/:moduleId/figures  Translated figures + review state
 *   POST /api/segment-editor/:book/:chapter/:moduleId/figures/:basename/block  Save a figure text edit
 *   POST /api/segment-editor/:book/:chapter/:moduleId/figures/:basename/state  Approve/flag a figure
 *
 *   POST /api/segment-editor/:book/:chapter/:moduleId/apply  Apply approved edits to files
 *   POST /api/segment-editor/:book/:chapter/:moduleId/apply-and-render  Apply then inject+render
 *   GET  /api/segment-editor/:book/:chapter/:moduleId/apply-status  Check apply status
 */

const express = require('express');
const router = express.Router();

const log = require('../lib/logger');
const segmentParser = require('../services/segmentParser');
const segmentEditor = require('../services/segmentEditorService');
const acceptanceService = require('../services/acceptanceService');
const concordance = require('../services/concordanceService');
const propagation = require('../services/propagationService');
const activityLog = require('../services/activityLog');
const notifications = require('../services/notifications');
const servedVersions = require('../services/servedVersions');
const servedEdit = require('../services/servedEdit');
const moduleOpenings = require('../services/moduleOpenings');
const { applyFableFlags, isFlagVisibleNow } = require('../services/fableFlags');
const suggestionView = require('../services/suggestionView');
const suggestionLogs = require('../lib/suggestionLogs');
const researchEmission = require('../services/researchEmission');
const { isNotMintedBook } = require('../lib/servedText');
const { buildUnitRows, buildUnitSuggestions, buildUnitView } = require('../lib/unitView');

// Notify an edit's author of a head-editor decision (fire-and-forget — a
// notification failure must never fail the decision).
function notifyDecision(edit, decision, req) {
  Promise.resolve()
    .then(() =>
      notifications.notifyEditDecision(
        edit,
        decision,
        req.user.id,
        req.user.username,
        req.body?.note
      )
    )
    .catch((err) => log.error({ err }, 'Edit-decision notification failed'));
}

// G1.1 refusals (servedEdit.REFUSAL_STATUS), sent as `{ error: <code>, message }`. Keeps
// today's shapes for the unknown segment's 404 and the structural 400.
function sendRefusal(res, err) {
  if (!err.refusal || !servedEdit.REFUSAL_STATUS[err.code]) return false;
  if (err.code === 'SEGMENT_NOT_FOUND') {
    res.status(404).json({ error: 'segment not found' });
  } else if (err.code === 'STRUCTURE_BLOCKED') {
    res.status(400).json({ error: err.message, violations: err.violations });
  } else {
    res.status(servedEdit.REFUSAL_STATUS[err.code]).json({ error: err.code, message: err.message });
  }
  return true;
}

// G1.2 (spec §5.9, §11): services hand the research event its before-images under these keys; no
// response carries them. A copy, so the caller's object (the research event's input) keeps them.
function withoutResearchKeys(result) {
  const rest = { ...result };
  delete rest.before;
  delete rest.writes;
  return rest;
}

/**
 * G1.21 (spec §5): the rows a write touched, for its response's `unit`, built at one place for the
 * requester. Never throws: the act has already committed and been recorded, so a builder failure
 * (an unknown module, a missing layer) must not turn the answer into an error. It leaves `unit`
 * out instead, and the editor reloads the unit as it does for a response without one.
 *
 * @param {object} req the request (req.user is the viewer)
 * @param {{ book: string, chapter: number|string, moduleId: string, segmentIds: string[] }} place
 * @returns {object|undefined} buildUnitView's output, or undefined (JSON then drops the key)
 */
function unitAt(req, { book, chapter, moduleId, segmentIds }) {
  try {
    return buildUnitView(segmentEditor.getDb(), {
      book,
      chapter: Number(chapter),
      moduleId,
      segmentIds,
      viewer: req.user,
    });
  } catch (err) {
    log.warn(
      {
        book,
        moduleId,
        reason: (err && (err.code || err.name)) || 'error',
        message: err && err.message,
      },
      'unit view failed; the response carries no unit'
    );
    return undefined;
  }
}

/**
 * The rows a row-keyed review action touched: `unitAt` at the edit row's own place.
 *
 * @param {object} req the request
 * @param {object|null} edit a segment_edits row
 * @returns {object|undefined}
 */
function unitForEdit(req, edit) {
  if (!edit) return undefined;
  return unitAt(req, {
    book: edit.book,
    chapter: edit.chapter,
    moduleId: edit.module_id,
    segmentIds: [edit.segment_id],
  });
}

// G1.21 + s25 (spec §6, §7, §8): the checked approval's refusals, each recorded as one
// `write-refused` (decision 49), with the status each answers. NOT_PENDING is not among them: it keeps
// the route's 400 and is not a refusal (someone decided the edit already). SUPERSEDED_BY_NEWER is
// recorded like the others, as the unit approval records it (controller ruling P9).
const APPROVAL_REFUSAL_STATUS = Object.freeze({
  SELF_APPROVAL: 403,
  REVIEW_TEXT_CHANGED: 409,
  SUPERSEDED_BY_NEWER: 409,
});

// ─── Book data lookup (slug → chapter/module metadata) ───────────────
const { enrichChapters, enrichModules, sectionOf } = require('../services/bookDataLoader');
const { unitName } = require('../lib/unitName');
const { requireAuth } = require('../middleware/requireAuth');
const {
  requireRole,
  requireBookAccess,
  bookAccessVerdict,
  requireHeadEditor,
  requireHeadEditorFor,
  ROLES,
} = require('../middleware/requireRole');
const { validateBookChapter, validateModule } = require('../middleware/validateParams');
const { VALID_BOOKS, BOOK_LABELS } = require('../config');
const dashboardReadModel = require('../services/dashboardReadModel');
const { readableLogBooks } = require('../lib/activityScope');
const { PASS1_CATEGORIES: VALID_CATEGORIES, VALID_TRACKS } = require('../constants');
const {
  figureReviewClosed,
  pipelineHold,
  refuseHeldForNonAdmins,
  rolesRefused,
} = require('../lib/heldBookWrites');
const { faithfulWriteHold } = require('../lib/applyHold');
const { refuseClosedBookForNonAdmins, bookOpenTo } = require('../lib/editorScope');
const userService = require('../services/userService');
const { lookupBookTerms } = require('../services/bookTermLookup');
const { getDb: getGlossaryDb } = require('../services/bookGlossaryDb');

// ─── Book-ownership resolvers for ID-keyed head-editor endpoints ──────
// These endpoints are keyed by :editId / :reviewId, not :book, so the owning
// book has to be looked up before the per-book head-editor check can run.
function bookFromEditId(req) {
  const edit = segmentEditor.getEditById(parseInt(req.params.editId, 10));
  if (!edit) throw new Error('Edit not found');
  return edit.book;
}

function bookFromReviewId(req) {
  // getModuleReviewWithEdits throws 'Review not found' when the id is unknown
  const { review } = segmentEditor.getModuleReviewWithEdits(parseInt(req.params.reviewId, 10));
  return review.book;
}

function bookFromAcceptanceId(req) {
  const acceptance = acceptanceService.getAcceptanceById(parseInt(req.params.id, 10));
  if (!acceptance) throw new Error('Acceptance not found');
  return acceptance.book;
}

// ─── The closed-book guard (G1.13, spec §6.1) ─────────────────────────
// A non-admin may write only to a book open to editors. Each guard reads the book from where its
// routes carry it: the :book param, or the row the route acts on. It sits after the auth, role and
// row-resolving middleware and before requireBookAccess, so the chapter check is never reached for a
// closed book. The row-keyed writes of spec §6.7 (comment, delete, revoke) get the book check only.
const refuseClosedParamBook = refuseClosedBookForNonAdmins((req) => req.params.book, 'param');
const refuseClosedEditBook = refuseClosedBookForNonAdmins(bookFromEditId, 'row');
const refuseClosedReviewBook = refuseClosedBookForNonAdmins(bookFromReviewId, 'row');
const refuseClosedAcceptanceBook = refuseClosedBookForNonAdmins(bookFromAcceptanceId, 'row');

/**
 * Per-request "may this caller propagate into chapter N of this book", memoised per chapter (G1.13,
 * spec §6.3; design two, IR-16: only chapters the caller holds, head editors included, and every
 * chapter for an admin). Propagation's preview and apply are its only callers. It may throw
 * ASSIGNMENT_TABLE_UNAVAILABLE, which `sendAssignmentUnavailable` answers.
 */
function chapterWriter(req) {
  const memo = new Map();
  return (chapter) => {
    if (!memo.has(chapter)) {
      memo.set(
        chapter,
        userService.canPropagateInto({ user: req.user, book: req.params.book, chapter })
      );
    }
    return memo.get(chapter);
  };
}

/** 503 as requireBookAccess answers it when assignments cannot be evaluated; true when sent. */
function sendAssignmentUnavailable(res, err) {
  if (!err || err.code !== 'ASSIGNMENT_TABLE_UNAVAILABLE') return false;
  res.status(503).json({
    error: 'Assignment enforcement unavailable',
    message:
      'Chapter assignments cannot be verified right now. Access is blocked until this is resolved.',
  });
  return true;
}

// =====================================================================
// NON-PARAMETERIZED ROUTES (must come before /:book/:chapter)
// =====================================================================

/**
 * GET /terminology/lookup
 * Quick term lookup for the editor's lookup box. Register §C237: it answers from the book's glossary
 * (the concept model through the book glossary layer), not the old terminology tables, so a word the
 * book excluded or replaced is never offered. No book context means no answer.
 */
router.get('/terminology/lookup', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { q, bookSlug } = req.query;

  if (typeof q !== 'string' || q.length < 2 || typeof bookSlug !== 'string' || !bookSlug) {
    return res.json({ terms: [] });
  }

  try {
    const terms = lookupBookTerms(getGlossaryDb(), bookSlug, q);
    res.json({ terms });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /concordance?q=…&book=…
 * Concordance search across applied EN↔IS faithful segments (book-scoped).
 */
router.get('/concordance', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { q, book } = req.query;
  if (!book || !VALID_BOOKS.includes(book)) {
    return res.status(400).json({ error: 'Unknown or missing book' });
  }
  if (!q || q.trim().length < 2) {
    return res.json({ results: [] });
  }
  try {
    const results = concordance.search(q, { book });
    res.json({ results });
  } catch (err) {
    log.error({ err }, 'Concordance search failed');
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /reviews/:reviewId
 * Get a module review with all segment edits.
 */
router.get('/reviews/:reviewId', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const data = segmentEditor.getModuleReviewWithEdits(parseInt(req.params.reviewId, 10));

    // Also load the module segments for context
    let moduleData = null;
    try {
      const loaded = segmentParser.loadModuleForEditing(
        data.review.book,
        data.review.chapter,
        data.review.module_id
      );
      // Spec amendment 1: the same Fable flag rules as the module GET (no flag over in-flight text at the
      // opening, none in a unit with no opening). Fails closed: an unreadable opening clears every flag,
      // and the module is attached only after the rules ran, so a throw here sends no module at all.
      applyFableFlags(segmentEditor.getDb(), {
        book: data.review.book,
        chapter: data.review.chapter,
        moduleId: data.review.module_id,
        segments: loaded.segments,
      });
      moduleData = loaded;
    } catch (e) {
      // Module data is supplementary, don't fail the request
      log.error({ err: e }, 'Could not load module data for review');
    }

    res.json({
      ...data,
      module: moduleData,
    });
  } catch (err) {
    res.status(err.message === 'Review not found' ? 404 : 500).json({ error: err.message });
  }
});

/**
 * GET /edit/:editId/comments
 * Get discussion thread for a segment edit.
 */
router.get('/edit/:editId/comments', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const comments = segmentEditor.getDiscussion(parseInt(req.params.editId, 10));
    res.json({ comments });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// EDITOR ENDPOINTS
// =====================================================================

/**
 * GET /:book/chapters
 * List available chapters for a book (scans 02-for-mt directory).
 */
router.get('/:book/chapters', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { book } = req.params;
  if (!VALID_BOOKS.includes(book)) {
    return res.status(400).json({ error: `Invalid book: ${book}` });
  }
  try {
    // listChapters scans 02-for-mt, which may contain a front-matter `ch00`
    // (e.g. a preface). The editor's load path (validateParams) only accepts
    // chapter -1 (appendices) or >= 1, so offering chapter 0 here yields a
    // dead option that 400s with "Invalid chapter: 0" when selected. Drop it to
    // match the load contract. (Making front-matter editable would be a separate
    // feature — teaching validateParams + the load path to handle 0.)
    const chapterNums = segmentParser.listChapters(book).filter((c) => c !== 0);
    const chapters = enrichChapters(book, chapterNums);
    res.json({ book, chapters });
  } catch (err) {
    log.error({ err }, 'Error listing chapters');
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /:book/:chapter
 * List available modules in a chapter for editing.
 */
router.get(
  '/:book/:chapter',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  (req, res) => {
    try {
      const modules = segmentParser.listChapterModules(req.params.book, req.chapterNum);
      enrichModules(req.params.book, modules, req.chapterNum);
      // IR-28: the card's name, "9.1 Gasþrýstingur" (lib/unitName). Text: the page escapes it.
      for (const m of modules) m.name = unitName(m);
      // IR-24: each card's count, as the unit's own bar shows it. In a try of its own: every link from Heim waits on
      // this list, so a count that cannot be read leaves the list whole, without the two fields (design three, build
      // note 6).
      try {
        const counts = segmentEditor.getUnitCounts(
          req.params.book,
          req.chapterNum,
          modules.map((m) => m.moduleId)
        );
        for (const m of modules) {
          m.handled = counts[m.moduleId].handled;
          m.total = counts[m.moduleId].total;
        }
      } catch (err) {
        log.warn(
          { err, book: req.params.book, chapter: req.chapterNum },
          'module list: no unit counts'
        );
      }
      res.json({
        book: req.params.book,
        chapter: req.chapterNum,
        modules,
      });
    } catch (err) {
      log.error({ err }, 'Error listing modules');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/repetition-report
 * Chapter-level repetition audit (head-editor): EN strings that recur and
 * whether their IS translations agree — a cheap consistency check.
 * Registered before /:book/:chapter/:moduleId so the literal path wins.
 */
router.get(
  '/:book/:chapter/repetition-report',
  requireAuth,
  requireHeadEditor('book'),
  validateBookChapter,
  (req, res) => {
    try {
      const report = concordance.repetitionReport(req.params.book, req.chapterNum);
      res.json({ book: req.params.book, chapter: req.chapterNum, report });
    } catch (err) {
      log.error({ err }, 'Error building repetition report');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId
 * Load a module's segments for editing (paired EN/IS).
 */
router.get(
  '/:book/:chapter/:moduleId',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const data = segmentParser.loadModuleForEditing(
        req.params.book,
        req.chapterNum,
        req.params.moduleId
      );
      // IR-28: the heading says what the unit's card says, "9.1 Gasþrýstingur" (lib/unitName). Before the opening
      // record below, and never throws.
      const name = unitName({
        moduleId: req.params.moduleId,
        section: sectionOf(req.params.book, req.params.moduleId),
        titleIs: data.titleIs,
        title: data.title,
      });

      // G1.1 (spec §5.4 steps 1–3): occurrence and baseSha256 on the response's own segments,
      // and the served versions minted by servedVersions.recordServe (a lock-free read pass, then
      // an IMMEDIATE insert pass only when a row is missing). Fail-soft, except on a serve that
      // meets the opening predicate below: a failed mint is logged and the module is still served
      // with baseSha256; the save path mints the base it checks. Never in the loader (it has
      // other callers).
      const conn = segmentEditor.getDb();
      const served = servedVersions.recordServe(conn, data, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
      });

      // Get existing edits for this module: the opening's in-flight snapshot below is taken from
      // these rows (spec §5.5), and so are the edit rows the response sends.
      const edits = segmentEditor.getModuleEdits(req.params.book, req.params.moduleId);

      // G1.21 (spec §5): the row data — edits (each with contentSha256 and approvable), stats,
      // acceptances, other editors' pending segments — from the builder action responses also use.
      // These are database reads that can throw, so they run BEFORE the opening's commit: from
      // that commit to the response only steps that never throw may run, so a serve that answers
      // 500 never leaves an opening or a module-opened event behind.
      const rows = buildUnitRows({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentIds: null,
        viewer: req.user,
        editRows: edits,
      });

      // ── spec §5.4 step 4 and §5.5: the opening record (PR2). A serve that meets the predicate
      //    (a study book, no opening yet, and a users row holding a user_chapter_assignments row
      //    for this book and chapter) records the opening and its in-flight snapshot in one
      //    transaction, or answers 503 and records nothing, a failed mint above included. A
      //    study-book serve whose users or assignment lookup throws also answers 503, whoever
      //    made it: the route cannot tell whether it is the serve the record depends on
      //    (decision 4). Only an assigned editor's serve reaches the opening lookup, so a throw
      //    there answers 503 to that serve alone. Every other serve is answered exactly as
      //    before. ──
      // §C307 A1: whether this reader may write in this chapter, by the rules the unit's write routes answer with:
      // the closed-book guard (bookOpenTo) and requireBookAccess (bookAccessVerdict). The page shows a read-only unit
      // where it is false and offers no write. Here, before the opening's commit, and it never throws: a verdict that
      // cannot be reached (the guards answer 503 when the assignments cannot be read) is read as "may not write".
      let mayWrite = false;
      try {
        mayWrite =
          bookOpenTo(req.user, req.params.book) &&
          bookAccessVerdict(req.user, req.params.book, req.chapterNum).ok;
      } catch (err) {
        log.error({ err }, 'Write verdict failed; the unit is served read-only');
      }

      const step = moduleOpenings.openOnServe(conn, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        providerId: req.user.id,
        served,
        segments: data.segments,
        edits,
      });
      if (step.status === 'unrecorded') {
        const { status, code, message } = moduleOpenings.OPENING_UNRECORDED;
        return res.status(status).json({ error: code, message });
      }
      // G1.2 (spec §5.5): after the opening's commit; it never turns a serve into a 503 or a 503 into a 200
      // (PR2's handoff). Step 5 (G1.23) runs after it and reads seg.baseSha256 and the stored opening. The
      // opening's research emission adds no field to the response (T17); step 5 adds only `suggestions`,
      // which carries no time, opened state, switch state or research field.
      if (step.status === 'opened') {
        researchEmission.emitModuleOpened(req, {
          detail: moduleOpenings.moduleOpenedDetail(served, step.opening),
        });
      }
      // Spec amendment 1: no Fable flag where human text was in flight at the opening, and none in a
      // unit with no opening yet. The service reads the opening (a route never names it, T17) and
      // fails closed: an unreadable opening clears every flag.
      applyFableFlags(conn, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segments: data.segments,
      });
      // G1.23 (spec §5.4 step 5, index decision 7): the offered term-suggestion groups per segment,
      // from the segments as served above and the edit rows as sent below. Only a segment with a
      // group or a tag carries the key. buildUnitSuggestions never throws and returns no time.
      const suggestions = buildUnitSuggestions(conn, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentIds: null,
        segments: data.segments,
        editsBySegment: rows.edits,
      });
      for (const s of data.segments) {
        if (Object.hasOwn(suggestions, s.segmentId)) s.suggestions = suggestions[s.segmentId];
      }
      res.json({
        ...data,
        name,
        edits: rows.edits,
        stats: rows.stats,
        acceptances: rows.acceptances,
        otherPendingSegments: rows.otherPendingSegments,
        // The reader's own latest "Merkja sem lokið" in this unit (register §C222); never anyone else's.
        myLastDoneAt: lastDoneAt(req.user, req.params.book, req.chapterNum, req.params.moduleId),
        // IR-09: the book's holds, from the functions the guards use, so the page hides the panels the server would
        // refuse. Settings of the book: no time, nothing about a person. The apply hold refuses admins too.
        pipelineRefusedFor: rolesRefused(pipelineHold, req.params.book),
        applyHeld: faithfulWriteHold(req.params.book),
        // §C307 A1: whether this reader may write in this chapter (computed above, before the opening).
        mayWrite,
      });
    } catch (err) {
      if (err.code === 'FABLE_LAYER_MISSING') {
        // Fail closed: the unit is refused, never served from another layer. `detail` is for the log.
        log.error({ err, detail: err.detail }, 'Fable layer missing for module');
        return res.status(409).json({ error: 'FABLE_LAYER_MISSING', message: err.message });
      }
      log.error({ err }, 'Error loading module');
      res.status(err.message.includes('not found') ? 404 : 500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/fable-comparison-opened
 * Records (research event, consenting editors only; record skips the rest) that the editor opened
 * the before/after comparison of a Fable-changed segment. Body { segmentId, occurrence }. Answers
 * 400 NOT_FLAGGED unless the segment carries a Fable meaning flag that the unit's opening still
 * lets this editor see; the flag is re-derived server-side, never taken from the client. The served
 * version is looked up, not minted: null when the serve recorded none.
 */
router.post(
  '/:book/:chapter/:moduleId/fable-comparison-opened',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    const { segmentId, occurrence } = req.body || {};
    const notFlagged = () => res.status(400).json({ error: 'NOT_FLAGGED' });
    if (typeof segmentId !== 'string' || !Number.isInteger(occurrence) || occurrence < 0) {
      return res.status(400).json({ error: 'INVALID_BODY' });
    }
    const { book, moduleId } = req.params;
    try {
      const data = segmentParser.loadModuleForEditing(book, req.chapterNum, moduleId);
      // Match (segmentId, occurrence) together, in the served-version code's own numbering, so a
      // later copy of a repeated id can never be recorded.
      const { occurrences } = servedVersions.countOccurrences(data.segments);
      const at = data.segments.findIndex(
        (s, i) => s.segmentId === segmentId && occurrences[i] === occurrence
      );
      if (at < 0 || !data.segments[at].fableMeaning) return notFlagged();
      const conn = segmentEditor.getDb();
      const place = { book, chapter: req.chapterNum, moduleId };
      if (!isFlagVisibleNow(conn, place, segmentId, occurrence)) return notFlagged();
      const seg = data.segments[at];
      let servedVersionId = null;
      try {
        servedVersionId = servedVersions.findVersionId(conn, {
          ...place,
          segmentId,
          occurrence,
          en: seg.en,
          is: seg.is,
          layer: data.isSource,
        });
      } catch (err) {
        log.error({ err, book, moduleId }, 'fable comparison: served version lookup failed');
      }
      researchEmission.emitFableComparisonOpened(req, {
        ...place,
        segmentId,
        occurrence,
        servedVersionId,
      });
      return res.status(204).end();
    } catch (err) {
      if (err.code === 'FABLE_LAYER_MISSING') {
        // Answered like an unflagged segment, but an operator should see the layer vanish mid-session.
        log.warn(
          { book, chapter: req.chapterNum, moduleId, code: err.code },
          'fable comparison: layer missing'
        );
        return notFlagged();
      }
      log.error({ err }, 'Error recording Fable comparison');
      return res.status(500).json({ error: 'Internal error' });
    }
  }
);

/**
 * The body's acceptedSuggestions (G1.23, R16): the WHOLE value must be an array of at most 500
 * entries, each { opId: a string of 1..128 characters, occurrence: a non-negative integer }; anything
 * else (absent, another type, one bad entry) is []. Never a 400: the list is an assist, not input to
 * refuse a save over. The server re-filters it against the module log and the saved text.
 */
function sanitizeAcceptedSuggestions(value) {
  const ok =
    Array.isArray(value) &&
    value.length <= 500 &&
    value.every(
      (e) =>
        e !== null &&
        typeof e === 'object' &&
        typeof e.opId === 'string' &&
        e.opId.length >= 1 &&
        e.opId.length <= 128 &&
        Number.isInteger(e.occurrence) &&
        e.occurrence >= 0
    );
  return ok ? value.map((e) => ({ opId: e.opId, occurrence: e.occurrence })) : [];
}

/**
 * POST /:book/:chapter/:moduleId/edit
 * Save a segment edit (create or update).
 */
router.post(
  '/:book/:chapter/:moduleId/edit',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    // `originalContent` is no longer read: the server stores its own base (spec §5.6 step 6);
    // pages loaded before G1.1 still send it. The research-only fields (clientActionId,
    // clientActionTime, assists, replayed) are read only by the research event, after the act
    // (researchEmission); they never change this response (spec §5.11).
    const {
      segmentId,
      editedContent,
      category,
      editorNote,
      baseEditId,
      baseSha256,
      displayedEditId,
      displayedEditSha256,
    } = req.body;

    if (!segmentId) {
      return res.status(400).json({ error: 'segmentId is required' });
    }
    if (typeof editedContent !== 'string') {
      return res.status(400).json({ error: 'editedContent is required' });
    }
    if (editedContent.length > 10000) {
      return res.status(400).json({ error: 'Content too long (max 10,000 characters)' });
    }
    if (category && !VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({
        error: `Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}`,
      });
    }
    // The displayed pair the row showed (plan decision 14): absent, null, or the right type.
    if (displayedEditId != null && !Number.isInteger(displayedEditId)) {
      return res.status(400).json({ error: 'displayedEditId must be an integer or null' });
    }
    if (displayedEditSha256 != null && typeof displayedEditSha256 !== 'string') {
      return res.status(400).json({ error: 'displayedEditSha256 must be a string or null' });
    }

    const resolvedBaseEditId = typeof baseEditId === 'number' ? baseEditId : undefined;
    const acceptedSuggestions = sanitizeAcceptedSuggestions(req.body.acceptedSuggestions);

    try {
      // SR-OOS-2 FIX3: the conflict check runs BEFORE saveOnServedBase's refusals and its
      // structural-marker backstop, so a stale pane gets its familiar 409 (alert+reload flow)
      // instead of a refusal that masks the real reason the save failed — same args
      // saveSegmentEdit's own check receives.
      segmentEditor.checkEditConflict({
        book: req.params.book,
        moduleId: req.params.moduleId,
        segmentId,
        editorId: String(req.user.id),
        baseEditId: resolvedBaseEditId,
      });

      // G1.1 (spec §5.6): placement, the echoed base hash and displayed pair, the marker
      // backstop against the server-loaded base, then the mint and the row in one
      // transaction. A missing hash is refused (BASE_MISSING), never skipped.
      const saved = servedEdit.saveOnServedBase({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentId,
        editedContent,
        category,
        editorNote,
        editorId: String(req.user.id),
        editorUsername: req.user.username,
        baseEditId: resolvedBaseEditId,
        origin: 'editor-save',
        requireEcho: true,
        baseSha256: typeof baseSha256 === 'string' ? baseSha256 : undefined,
        displayedEditId: displayedEditId ?? null,
        displayedEditSha256: displayedEditSha256 ?? null,
        // UNSEEN_EDIT is checked only for a page that says it keeps the text on that refusal (servedEdit.js).
        refuseUnseenEdit: req.body.handlesUnseenEdit === true,
        // G1.23 (spec §7): always a list, so an editor save always recomputes what the row took.
        acceptedSuggestions,
      });
      const kept = saved.outcome === 'inserted' || saved.outcome === 'updated';

      activityLog.log({
        type: 'segment_edit_saved',
        userId: String(req.user.id),
        username: req.user.username,
        book: req.params.book,
        chapter: String(req.chapterNum),
        section: req.params.moduleId,
        description: `${req.user.username} vistaði breytingu á ${req.params.moduleId}:${segmentId}`,
      });

      // Live QA. NOT non-blocking — the try/catch makes this non-FATAL, not
      // non-blocking, and there is no await. It runs synchronously on every save.
      // (Before C24 this cost ~45s; the mislabel is probably why it was never
      // suspected.)
      let termWarnings = [];
      let qaFindings = [];
      if (kept && editedContent) {
        try {
          termWarnings = segmentEditor.getSegmentTerminologyWarnings(
            req.params.book,
            req.chapterNum,
            req.params.moduleId,
            segmentId,
            editedContent
          );
        } catch (qaErr) {
          log.error({ err: qaErr }, 'Terminology save-check failed (non-fatal)');
        }
        try {
          qaFindings = segmentEditor.getSegmentQaFindings(
            req.params.book,
            req.chapterNum,
            req.params.moduleId,
            segmentId,
            editedContent
          );
        } catch (qaErr) {
          log.error({ err: qaErr }, 'QA save-check failed (non-fatal)');
        }
      }

      // G1.2 (spec §5.9, §5.11): the research event, after the commit and before the response. It
      // never throws and never changes this response.
      researchEmission.emitSave(req, { segmentId, editedContent, category, editorNote, saved });

      // The three echo fields are named as the request fields the next save sends (plan
      // decision 15; spec §5.18): the base this save was checked against, and the row the
      // segment now displays (null/null when the save withdrew or wrote nothing).
      res.json({
        success: true,
        editId: saved.editId,
        updated: saved.outcome === 'updated' || saved.outcome === 'withdrawn',
        termWarnings,
        qaFindings,
        baseSha256: saved.baseSha256,
        displayedEditId: kept ? saved.editId : null,
        displayedEditSha256: kept ? saved.editedContentSha256 : null,
        unit: unitAt(req, {
          book: req.params.book,
          chapter: req.chapterNum,
          moduleId: req.params.moduleId,
          segmentIds: [segmentId],
        }),
      });
    } catch (err) {
      if (err.code === 'SEGMENT_CONFLICT') {
        // Decision 49 ([USER] 2026-11-04, spec AMENDED 2026-11-04): the pre-G1.1 concurrency
        // refusal is logged too. It compares edit ids, not texts, so both hashes are null; the
        // reason is the server's code, not the wire's.
        researchEmission.emitRefused(req, {
          action: 'save',
          segmentId,
          origin: 'editor-save',
          refusal: { code: 'SEGMENT_CONFLICT', echoedSha256: null, currentSha256: null },
        });
        return res.status(409).json({ error: 'conflict', message: err.message });
      }
      if (err.code === 'HAS_DISCUSSION') {
        // §C210: withdrawing an edit that carries a discussion thread is refused.
        return res.status(409).json({ error: 'HAS_DISCUSSION', message: err.message });
      }
      if (err.refusal) {
        // spec §5.6: a refusal is logged with its reason and both hashes, never the text.
        researchEmission.emitRefused(req, {
          action: 'save',
          segmentId,
          refusal: err.refusal,
          origin: 'editor-save',
        });
      }
      if (sendRefusal(res, err)) return;
      if (err.message?.includes('not found')) {
        // A missing module (the loader's "not found"), answered as before G1.1.
        return res.status(404).json({ error: err.message });
      }
      log.error({ err }, 'Error saving segment edit');
      res.status(500).json({ error: err.message });
    }
  }
);

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * POST /:book/:chapter/:moduleId/suggestions/reject
 * Reject one AI suggestion group (G1.23 PR2 task 3; spec §7). Writes one rejection row per change,
 * which hides the group for every editor, then one research event per inserted row. The gate is the
 * save route's. A stale echoed base is never a refusal: the group is looked up in the module's kept
 * log, not in the offered set, so a stale screen can still reject.
 */
router.post(
  '/:book/:chapter/:moduleId/suggestions/reject',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { segmentId, occurrence, groupKey, baseSha256, groupActionId } = body;
    if (typeof segmentId !== 'string' || segmentId.length < 1 || segmentId.length > 200) {
      return res.status(400).json({ error: 'segmentId is required' });
    }
    if (!Number.isInteger(occurrence) || occurrence < 0) {
      return res.status(400).json({ error: 'occurrence must be a non-negative integer' });
    }
    if (typeof groupKey !== 'string' || groupKey.length < 1 || groupKey.length > 512) {
      return res.status(400).json({ error: 'groupKey is required' });
    }
    const book = req.params.book;
    const chapter = req.chapterNum;
    const moduleId = req.params.moduleId;
    try {
      const moduleLog = suggestionLogs.readModuleLog({ book, chapter, moduleId });
      const group = moduleLog.ok
        ? (suggestionLogs.keptGroups(moduleLog).get(`${segmentId}#${occurrence}`) || []).find(
            (g) => g.key === groupKey
          )
        : undefined;
      if (!group) return res.status(404).json({ error: 'SUGGESTION_UNKNOWN' });

      const base = servedEdit.placeAndMintBase({ book, chapter, moduleId, segmentId, occurrence });
      const echoedBaseSha256 =
        typeof baseSha256 === 'string' && SHA256_HEX.test(baseSha256) ? baseSha256 : null;
      const baseMismatch = echoedBaseSha256 !== base.baseSha256;

      const conn = segmentEditor.getDb();
      // Before the write: afterwards the group is closed and would read as not offered. Research
      // only: a failed check never fails the reject; its claims are then unverified (null).
      const offeredOpIds = suggestionView.offeredOpIdsFor(conn, {
        book,
        chapter,
        moduleId,
        segmentId,
        occurrence: base.occurrence,
        baseSha256: base.baseSha256,
      });

      const { rows, alreadyClosed } = suggestionView.recordRejection(conn, {
        book,
        chapter,
        moduleId,
        segmentId,
        occurrence: base.occurrence,
        group,
        rejectedBy: String(req.user.id),
        nowMs: Date.now(),
      });

      researchEmission.emitSuggestionReject(req, {
        rows,
        servedVersionId: base.servedVersionId,
        offeredOpIds,
        groupActionId,
        echoedBaseSha256,
        baseMismatch,
      });
      res.json({ inserted: rows.length, alreadyClosed });
    } catch (err) {
      if (sendRefusal(res, err)) return;
      if (err.message?.includes('not found')) {
        // A missing module (the loader's "not found"), answered as the save answers it.
        return res.status(404).json({ error: err.message });
      }
      log.error({ err }, 'Error rejecting suggestion group');
      res.status(500).json({ error: err.message });
    }
  }
);

// =====================================================================
// FIGURE-TEXT REVIEW
//
// A translated figure's Icelandic text lives in a COMMITTED sidecar
// (books/<slug>/figure-text/<basename>.is.json); its workflow state lives in
// SQLite. "Is this approved?" is DERIVED from both on every read and never
// stored, so an approved figure whose text has since changed reports
// mt-preview on its own, with no second row to keep in sync.
//
// These handlers stay thin. Enumeration, the no-sidecar skip and the
// no-DB-row fallback all live in figureReviewService because all three routes
// need them; the router validates input and shapes nothing itself.
// =====================================================================

const figureReview = require('../services/figureReviewService');
// §C140 '6' R-5a: the one owner of what a translated block value may hold (an explicit line
// break's shape), shared with the CI corpus sweep and the review panel's line rule.
const { blockValueProblems } = require('../../tools/lib/figure-text-sidecar.cjs');

/**
 * :basename is concatenated into a filename by sidecarPath(), so it must not be
 * able to leave books/<slug>/figure-text/. REJECTED, never sanitised: a
 * silently rewritten name would read and write a different figure than the one
 * the editor is looking at, which is worse than a refusal. \w excludes both
 * separators, so no value passing this can traverse. The corpus convention is
 * CNX_Chem_01_01_ChemWeb; the length cap keeps a pathological name off the
 * filesystem call.
 */
const FIGURE_BASENAME_RE = /^[\w.-]{1,120}$/;

/**
 * Everything the two figure write routes need, or the response saying why they
 * cannot proceed. ORDER IS LOAD-BEARING: the syntactic guard runs before any
 * I/O, and the book lookup runs before ensureFigureRow can reach a live foreign
 * key (an unregistered slug would otherwise throw, not 404).
 */
function resolveFigureRequest(req) {
  const { book, moduleId, basename } = req.params;
  if (!FIGURE_BASENAME_RE.test(basename || '')) {
    return { error: { status: 400, body: { error: `Invalid figure basename: ${basename}` } } };
  }
  const db = figureReview.getDb();
  const bookId = figureReview.lookupBookId(db, book);
  if (!bookId) {
    return { error: { status: 404, body: { error: `Book not registered: ${book}` } } };
  }
  // The basename must name a figure OF THIS MODULE. Without this check a
  // regex-valid name from anywhere would mint a figure_review row carrying
  // THIS route's chapter/module_id — silently mis-attributed provenance, which
  // idx_figure_review_module would then serve under the wrong module.
  const known = figureReview.listModuleFigures(book, req.chapterNum, moduleId);
  if (!known.some((f) => f.basename === basename)) {
    return {
      error: { status: 404, body: { error: `No such figure in ${moduleId}: ${basename}` } },
    };
  }
  const resolved = figureReview.resolveFigure(db, bookId, book, basename);
  if (!resolved) {
    // No sidecar: the plain English OpenStax figure. There is no Icelandic text
    // to edit or approve.
    return {
      error: { status: 404, body: { error: `No translated text for figure: ${basename}` } },
    };
  }
  return { db, bookId, basename, resolved };
}

/**
 * The URL of the image route below, for one figure of THIS request's module.
 *
 * Built here rather than in the service because only the route knows
 * `req.baseUrl` — the prefix app.use() mounted this router under. Hardcoding
 * '/api/segment-editor' in the service would make the router un-remountable and
 * would put a second copy of the mount path in the tree.
 *
 * Every interpolated segment is encoded: `basename` has already passed
 * FIGURE_BASENAME_RE by the time a client follows this, but the URL is BUILT
 * before any such check on the list route, and book/chapter/moduleId reach it
 * from params.
 */
function figureImageUrl(req, basename) {
  const { book, chapter, moduleId } = req.params;
  return (
    `${req.baseUrl}/${encodeURIComponent(book)}/${encodeURIComponent(chapter)}` +
    `/${encodeURIComponent(moduleId)}/figures/${encodeURIComponent(basename)}/image`
  );
}

/**
 * GET /:book/:chapter/:moduleId/figures
 * The module's TRANSLATED figures, each with its derived review state and the
 * advisory checks. Read chain mirrors the module GET above.
 */
router.get(
  '/:book/:chapter/:moduleId/figures',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    const { book, moduleId } = req.params;
    try {
      const db = figureReview.getDb();
      const bookId = figureReview.lookupBookId(db, book);
      if (!bookId) return res.status(404).json({ error: `Book not registered: ${book}` });

      // The module's own ICELANDIC prose, as captionDivergence's reference.
      // Icelandic on both sides on purpose: the check looks for near-variant
      // spellings (Selsíus vs Celsíus), which can only exist between two
      // Icelandic strings — an English caption would make it silently inert.
      // Best-effort: a module with no segments file must still list its
      // figures, and '' makes captionDivergence return [], which is designed
      // silence rather than a false all-clear.
      const isBySegment = {};
      try {
        const data = segmentParser.loadModuleForEditing(book, req.chapterNum, moduleId);
        for (const seg of data.segments) isBySegment[seg.segmentId] = seg.is || '';
      } catch (err) {
        log.warn({ err }, 'Figure list: module segments unavailable; caption check stays silent');
      }

      const bookDir = figureReview.bookDirFor(book);
      const figures = [];
      for (const f of figureReview.listModuleFigures(book, req.chapterNum, moduleId)) {
        const resolved = figureReview.resolveFigure(db, bookId, book, f.basename);
        if (!resolved) continue; // no sidecar -> not a translated figure; skip
        const referenceText = [f.captionSegmentId, f.altSegmentId]
          .map((id) => (id && isBySegment[id]) || '')
          .filter(Boolean)
          .join(' ');
        // The URL is offered only when the file is really there. A figure whose
        // image has not been composed yet keeps its card — the TEXT is what is
        // under review — but gets no <img>, rather than a link that 404s.
        const imageUrl = figureReview.translatedImageFor(bookDir, f.basename)
          ? figureImageUrl(req, f.basename)
          : null;
        figures.push(
          figureReview.buildFigurePayload(f.basename, resolved.fig, referenceText, imageUrl, {
            mtBlocks: resolved.mtBlocks,
            mtAlternatives: resolved.sidecar.mtAlternatives,
            mtJoined: resolved.sidecar.mtJoined,
          })
        );
      }
      // The roles the figure-review hold on the two save routes below refuses: the page shows them the panel for
      // reading only. Not every refusal: a book closed to editing altogether is refused before that hold.
      res.json({ figures, readOnlyFor: rolesRefused(figureReviewClosed, book) });
    } catch (err) {
      log.error({ err }, 'Error listing figures for review');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/figures/:basename/image
 * The figure's TRANSLATED image, so the review card can show the label an
 * editor is correcting the text of. Read chain mirrors the figure list above.
 *
 * 🔴 Deliberately NOT express.static over books/. A per-book static mount
 * would put a URL segment into a filesystem path with only the router between
 * it and 01-source/, which is licence-load-bearing and READ-ONLY. (This used
 * to cite index.js's `/downloads` mount as a fixed-root precedent; §C200
 * removed it, because that fixed root was pipeline-output/ and it served
 * sessions.db to any signed-in user. A fixed root is no safer than what
 * lives under it.) Going through
 * resolveFigureRequest instead adds NO new traversal surface: it already
 * enforces, in this order, the basename regex (before any I/O), the book
 * lookup, MEMBERSHIP OF THIS MODULE, and the existence of a sidecar.
 *
 * ⚠️ res.sendFile(name, {root}) — never an absolute path. send() applies its
 * dotfiles policy to the whole path it is given, which is how a dot ANYWHERE
 * above the served file (a `.worktrees/` checkout, say) turns every response
 * into a 404. This repo has been bitten by it twice in views.js.
 */
router.get(
  '/:book/:chapter/:moduleId/figures/:basename/image',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const ctx = resolveFigureRequest(req);
      if (ctx.error) return res.status(ctx.error.status).json(ctx.error.body);

      const img = figureReview.translatedImageFor(
        figureReview.bookDirFor(req.params.book),
        ctx.basename
      );
      // Unmapped, or mapped to a file that is not on disk. Both are the normal
      // state of a figure whose image has not been composed yet, so a 404 is
      // the honest answer — not a 500, and not an empty 200.
      if (!img) {
        return res.status(404).json({ error: `No translated image for figure: ${ctx.basename}` });
      }
      res.sendFile(img.name, { root: img.root }, (err) => {
        if (!err) return;
        // The existence check above already passed, so reaching here means the
        // file moved mid-request or the stream broke. Log it; do not try to
        // write a body over a response that may already be streaming.
        log.warn({ err, basename: ctx.basename }, 'Figure image could not be sent');
      });
    } catch (err) {
      log.error({ err }, 'Error serving figure image');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/figures/:basename/block
 * Save one editor correction to one figure text block. Write chain mirrors the
 * segment edit save.
 */
router.post(
  '/:book/:chapter/:moduleId/figures/:basename/block',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  refuseHeldForNonAdmins(figureReviewClosed, (req) => req.params.book, 'figure-review'), // G1.14, R-22
  validateModule,
  (req, res) => {
    const { blockKey, isText } = req.body || {};
    if (typeof blockKey !== 'string' || !blockKey) {
      return res.status(400).json({ error: 'blockKey is required' });
    }
    if (typeof isText !== 'string') {
      return res.status(400).json({ error: 'isText is required' });
    }
    // An empty or whitespace-only value is SILENT LOSS OF PUBLISHED CONTENT,
    // not a no-op: resolveBlocks merges it over the MT text,
    // applyApprovedFigureEdits commits it to the sidecar, and compose.py's
    // guard against exactly this ("a silent blank is far worse than an
    // untranslated label") tests `key not in TR` — so it does NOT fire for a
    // key that is PRESENT with an empty value, and the label is drawn as
    // show_text(''). Refuse it at the boundary instead, before any IO.
    // ⚠️ Distinct from the hasOwnProperty guard below, which is about a
    // block's EXISTING value legitimately being ''. Clearing a label is not
    // an edit this endpoint offers.
    if (!isText.trim()) {
      return res
        .status(400)
        .json({ error: 'isText cannot be empty — a blank would remove the label from the figure' });
    }
    if (isText.length > 10000) {
      return res.status(400).json({ error: 'Content too long (max 10,000 characters)' });
    }
    // §C140 '6' R-5a ([USER] 2026-10-05): an LF in the value is the editor's explicit line break,
    // drawn on its own line by the composer. A malformed one (a CR, an empty, edge-spaced or
    // invisible line, or more lines than the key has source lines - so a single-line key takes no
    // LF) would be refused at compose; refuse it here instead, by name, before any IO. The rule's
    // one owner is figure-text-sidecar.cjs; the composer's own copy is figtext.explicit_lines.
    const problems = blockValueProblems(blockKey, isText);
    if (problems.length) {
      return res.status(400).json({ error: `isText cannot be stored — ${problems.join('; ')}` });
    }
    try {
      const ctx = resolveFigureRequest(req);
      if (ctx.error) return res.status(ctx.error.status).json(ctx.error.body);
      // blockKey must name a block that currently exists in the figure's own
      // sidecar (ctx.resolved.mtBlocks — see resolveBlocks' doc comment: block
      // keys are content-addressed, so re-extraction changes them). Without
      // this, an unknown key upserts into figure_block_edit unconditionally,
      // is invisible to every later GET (resolveBlocks only merges a row whose
      // key is still present in mtBlocks) and the client is told {ok: true} —
      // the realistic trigger being a stale card open from before a
      // re-extraction, not a malicious client. hasOwnProperty, not `in` or a
      // truthiness test: a block's value can legitimately be ''.
      if (!Object.prototype.hasOwnProperty.call(ctx.resolved.mtBlocks, blockKey)) {
        return res.status(404).json({ error: `No such block in ${ctx.basename}: ${blockKey}` });
      }
      figureReview.saveBlockEdit(ctx.db, {
        bookId: ctx.bookId,
        basename: ctx.basename,
        blockKey,
        isText,
        editedBy: String(req.user.id),
      });
      // Deliberately no state here: the badge is DERIVED, so the client
      // re-fetches /figures rather than guessing what this edit did to it.
      res.json({ ok: true });
    } catch (err) {
      log.error({ err }, 'Error saving figure block edit');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/figures/:basename/state
 * Approve or flag a figure, and write the committed sidecar.
 */
router.post(
  '/:book/:chapter/:moduleId/figures/:basename/state',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  refuseHeldForNonAdmins(figureReviewClosed, (req) => req.params.book, 'figure-review'), // G1.14, R-22
  validateModule,
  (req, res) => {
    const { state, flagKind, note } = req.body || {};
    // Validated against the service's enums, which are pinned to migration
    // 050's CHECK constraints — otherwise SQLite throws and a typo is a 500.
    if (!figureReview.FIGURE_STATES.includes(state)) {
      return res.status(400).json({
        error: `Invalid state. Must be one of: ${figureReview.FIGURE_STATES.join(', ')}`,
      });
    }
    if (flagKind != null && !figureReview.FIGURE_FLAG_KINDS.includes(flagKind)) {
      return res.status(400).json({
        error: `Invalid flagKind. Must be one of: ${figureReview.FIGURE_FLAG_KINDS.join(', ')}`,
      });
    }
    if (note != null && (typeof note !== 'string' || note.length > 2000)) {
      return res.status(400).json({ error: 'note must be a string of at most 2,000 characters' });
    }
    try {
      const ctx = resolveFigureRequest(req);
      if (ctx.error) return res.status(ctx.error.status).json(ctx.error.body);
      const { db, bookId, basename, resolved } = ctx;

      // setState is an UPDATE and stays one — it is never told which module a
      // basename belongs to, and chapter/module_id are NOT NULL. On day one
      // there is no row, so mint it here from this route's own params.
      figureReview.ensureFigureRow(db, {
        bookId,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        basename,
      });
      // The approval hash must cover the blocks AS THE EDITOR SEES THEM — MT
      // overlaid with their corrections — not the raw sidecar text.
      figureReview.setState(db, {
        bookId,
        basename,
        state,
        flagKind: flagKind || null,
        note: note || null,
        reviewedBy: String(req.user.id),
        blocks: resolved.fig.blocks,
      });
      // The renderer reads the SIDECAR, never the database, so every transition
      // must reach it — a flag as much as an approval.
      const applied = figureReview.applyApprovedFigureEdits(db, {
        bookDir: figureReview.bookDirFor(req.params.book),
        bookId,
        basename,
        mtBlocks: resolved.mtBlocks,
      });
      // composedHash from what was just WRITTEN, not from resolved.sidecar: that
      // copy predates the write. They agree today (the write carries the value
      // forward), and reading the authority rather than a stale twin is what
      // keeps them agreeing if that ever changes.
      const after = figureReview.getFigure(
        db,
        bookId,
        basename,
        resolved.mtBlocks,
        applied.composedHash
      );
      // ⚠️ Approving reports 'mt-preview' until the composer has run, and that
      // is the [USER]-ruled behaviour, not a bug: nothing in this server invokes
      // compose.py, so the published SVG still carries the pre-approval text.
      res.json({ ok: true, effectiveState: after.effectiveState });
    } catch (err) {
      log.error({ err }, 'Error setting figure review state');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/accept
 * Record a per-segment MT acceptance ("Staðfesta vélþýðingu", item 20b).
 * Chain mirrors the edit save. acceptedContent must equal the current
 * baseline byte-for-byte (409 STALE_CONTENT — doubles as the saveRetry
 * replay guard); an active edit wins (409 EDIT_EXISTS); an open discussion
 * blocks (409 DISCUSS_OPEN) and so does published human text that is still the
 * live baseline (409 HUMAN_CONTENT). Eligibility is enforced HERE, not in the
 * client — this endpoint is directly reachable (MTA-R3).
 * G1.1 (spec §5.6 Accept): placement runs first (409 BOOK_NOT_MINTED, NO_LAYER,
 * DUPLICATE_ID; 404 for an id not served), and a new acceptance row records the
 * served version it was made on and its occurrence.
 */
router.post(
  '/:book/:chapter/:moduleId/accept',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    const { segmentId, acceptedContent } = req.body || {};
    if (!segmentId) {
      return res.status(400).json({ error: 'segmentId is required' });
    }
    if (typeof acceptedContent !== 'string' || acceptedContent === '') {
      return res.status(400).json({ error: 'acceptedContent is required' });
    }
    if (acceptedContent.length > 10000) {
      return res.status(400).json({ error: 'Content too long (max 10,000 characters)' });
    }

    let placed = null;
    try {
      // Spec §5.6 Accept: steps 1–3 first, so a duplicated id is refused before acceptSegment's
      // existing lookup would return the first copy's row as alreadyAccepted, and organic and a
      // module with no layer are refused before anything is written. acceptOrigin is the research
      // event's (PR3); nothing here reads it.
      placed = servedEdit.placeOnServedBase({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentId,
      });
      const result = acceptanceService.acceptSegment({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentId,
        acceptedContent,
        userId: String(req.user.id),
        username: req.user.username,
        occurrence: placed.occurrence,
      });

      if (!result.alreadyAccepted) {
        activityLog.log({
          type: 'segment_accepted',
          userId: String(req.user.id),
          username: req.user.username,
          book: req.params.book,
          chapter: String(req.chapterNum),
          section: req.params.moduleId,
          description: `${req.user.username} staðfesti vélþýðingu á ${req.params.moduleId}:${segmentId}`,
        });
      }

      // Finishing never waits on suggestions: closeLeftOpen never throws, and the response is unchanged.
      let leftOpen = [];
      if (!result.alreadyAccepted) {
        const a = result.acceptance;
        leftOpen = suggestionView.closeLeftOpen(segmentEditor.getDb(), {
          book: a.book,
          chapter: a.chapter,
          moduleId: a.module_id,
          segmentId: a.segment_id,
          occurrence: a.occurrence ?? null,
          servedVersionId: a.served_version_id ?? null,
          act: 'stadfesta-mt',
          finishingKind: 'segment_acceptance',
          finishingId: a.id,
          finishedText: a.accepted_content,
          acceptedOps: [],
          closedBy: String(req.user.id),
          nowMs: Date.now(),
        });
      }

      researchEmission.emitAccept(req, { result });
      researchEmission.emitSuggestionLeftOpen(req, {
        rows: leftOpen,
        act: 'stadfesta-mt',
        servedVersionId: result.acceptance?.served_version_id ?? null,
      });
      res.json({
        success: true,
        ...result,
        unit: unitAt(req, {
          book: req.params.book,
          chapter: req.chapterNum,
          moduleId: req.params.moduleId,
          segmentIds: [segmentId],
        }),
      });
    } catch (err) {
      if (err.refusal) {
        researchEmission.emitRefused(req, { action: 'accept', segmentId, refusal: err.refusal });
      } else if (err.code === 'STALE_CONTENT' && placed) {
        // spec §5.6: the accept's base check is the value check; its refusal is logged as one (decision 49).
        researchEmission.emitRefused(req, {
          action: 'accept',
          segmentId,
          refusal: {
            code: 'STALE_CONTENT',
            echoedText: acceptedContent,
            currentText: placed.seg.is,
          },
        });
      } else if (researchEmission.ACCEPT_ELIGIBILITY_REFUSALS.includes(err.code)) {
        // Decision 49 ([USER] 2026-11-04, spec AMENDED 2026-11-04): an eligibility refusal is logged too, with no hash.
        researchEmission.emitRefused(req, {
          action: 'accept',
          segmentId,
          refusal: { code: err.code, echoedSha256: null, currentSha256: null },
        });
      }
      if (sendRefusal(res, err)) return;
      // MTA-R3 adds DISCUSS_OPEN / HUMAN_CONTENT to the eligibility guard;
      // they are conflict states like the other two, not server errors.
      if (
        err.code === 'STALE_CONTENT' ||
        err.code === 'EDIT_EXISTS' ||
        err.code === 'DISCUSS_OPEN' ||
        err.code === 'HUMAN_CONTENT'
      ) {
        return res.status(409).json({ error: err.code, message: err.message });
      }
      if (err.code === 'NO_TRANSLATION') {
        return res.status(400).json({ error: err.code, message: err.message });
      }
      if (err.code === 'SEGMENT_NOT_FOUND' || err.message.includes('not found')) {
        return res.status(404).json({ error: err.message });
      }
      log.error({ err }, 'Error accepting segment');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /acceptance/:id/revoke
 * Revoke an active acceptance. Route gate is editor-tier; the owner-or-
 * book-scoped-head-editor rule lives in the service (owner-OR-HE cannot be
 * expressed as middleware — same pattern as DELETE /edit/:editId).
 */
router.post(
  '/acceptance/:id/revoke',
  requireAuth,
  requireRole(ROLES.EDITOR),
  refuseClosedAcceptanceBook,
  (req, res) => {
    try {
      const revoked = acceptanceService.revokeAcceptance(parseInt(req.params.id, 10), {
        actorId: String(req.user.id),
        actorRole: req.user.role,
        actorBooks: req.user.books || [],
      });
      const row = withoutResearchKeys(revoked);
      researchEmission.emitRevoke(req, { row, before: revoked.before });
      res.json({
        success: true,
        acceptance: row,
        unit: unitAt(req, {
          book: row.book,
          chapter: row.chapter,
          moduleId: row.module_id,
          segmentIds: [row.segment_id],
        }),
      });
      activityLog.log({
        type: 'acceptance_revoked',
        userId: String(req.user.id),
        username: req.user.username,
        book: row.book,
        chapter: String(row.chapter),
        section: row.module_id,
        description: `${req.user.username} afturkallaði staðfestingu á ${row.module_id}:${row.segment_id}`,
      });
      // item 20b final-review F1: a revoke changes the segment's review status,
      // so refresh the durable sidecar (parity with apply/restore). Best-effort
      // and never fails the revoke — regenSidecarSafe swallows the expected
      // "no faithful file yet" case and logs (never throws) anything else.
      acceptanceService.regenSidecarSafe(row.book, row.chapter, row.module_id);
    } catch (err) {
      if (err.code === 'FORBIDDEN') {
        return res.status(403).json({ error: err.message });
      }
      res.status(err.message.includes('not found') ? 404 : 400).json({ error: err.message });
    }
  }
);

/**
 * DELETE /edit/:editId
 * Delete a pending segment edit.
 */
router.delete(
  '/edit/:editId',
  requireAuth,
  requireRole(ROLES.EDITOR),
  refuseClosedEditBook,
  (req, res) => {
    try {
      const editId = parseInt(req.params.editId, 10);
      // Read edit before deletion for logging
      const edit = segmentEditor.getEditById(editId);
      const { before } = segmentEditor.deleteSegmentEdit(editId, req.user.id);
      researchEmission.emitDelete(req, { before });
      res.json({ success: true });
      activityLog.log({
        type: 'segment_edit_deleted',
        userId: String(req.user.id),
        username: req.user.username,
        book: edit?.book || '',
        chapter: String(edit?.chapter || ''),
        section: edit?.module_id || '',
        description: `${req.user.username} eyddi breytingu á ${edit?.segment_id || editId}`,
      });
    } catch (err) {
      if (err.code === 'HAS_DISCUSSION') {
        return res.status(409).json({ error: 'HAS_DISCUSSION', message: err.message });
      }
      if (err.message === 'Not your edit') {
        return res
          .status(403)
          .json({ error: err.message, message: 'Þú getur aðeins eytt þinni eigin breytingu.' });
      }
      res.status(400).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/done
 * "Merkja sem lokið": the editor marks the unit finished (register §C222; design
 * docs/superpowers/specs/2026-11-17-c222-unit-done-signal-design.md). A recorded moment, never a status: every
 * press succeeds, and nothing is opened that would need closing. It replaced POST …/submit, whose review row was
 * never closed by any screen, so it worked once per unit (ED-07).
 *
 * The activity row is written BEFORE the response, because the editor's trace reads it; activityLog.log never
 * throws and answers null on failure, so a null is a press that did not record, and nothing else is written.
 * Once the row is written the press has happened: the read-back of its time is never-throw (lastDoneAt), so its
 * failure answers success with `doneAt: null` rather than "not recorded", which the editor would retry.
 */
router.post(
  '/:book/:chapter/:moduleId/done',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    try {
      const { book, moduleId } = req.params;
      const userId = String(req.user.id);
      const chapter = String(req.chapterNum);
      const row = activityLog.log({
        type: activityLog.MODULE_MARKED_DONE,
        userId,
        username: req.user.username,
        book,
        chapter,
        section: moduleId,
        description: `${req.user.username} merkti ${moduleId} sem lokið`,
      });
      if (row === null) {
        return res.status(500).json({ error: 'Not recorded', code: 'DONE_NOT_RECORDED' });
      }
      // The open edits are the research event's detail only, so they are read inside the never-throw emission: a
      // failed read is a counted loss for a consenting editor, never a failed press (§C222's final review).
      researchEmission.emitSubmit(req, {
        readOpenEditIds: () => segmentEditor.openEditIds(book, req.chapterNum, moduleId),
      });
      res.json({ success: true, doneAt: lastDoneAt(req.user, book, req.chapterNum, moduleId) });
    } catch (err) {
      log.error({ err }, 'Error marking a unit done');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * When `user` last pressed "Merkja sem lokið" in this unit, or null (register §C222). Never throws: the module GET
 * did not depend on the activity log before §C222 and must still open a unit if it cannot be read, and /done reads
 * it only after the press is recorded. A failure is logged and answers null.
 *
 * @param {{id: (string|number)}} user `req.user`; its id is bound as a string, as the activity row stores it
 * @param {string} book
 * @param {number} chapterNum `req.chapterNum` (-1 for appendices); bound as a string, as the row stores it
 * @param {string} moduleId
 * @returns {string|null} SQLite UTC "YYYY-MM-DD HH:MM:SS", or null
 */
function lastDoneAt(user, book, chapterNum, moduleId) {
  try {
    return activityLog.latestOfTypeByUser(
      activityLog.MODULE_MARKED_DONE,
      String(user.id),
      book,
      String(chapterNum),
      moduleId
    );
  } catch (err) {
    log.error(
      { err, book, moduleId },
      'Could not read the last "Merkja sem lokið" (register §C222)'
    );
    return null;
  }
}

// =====================================================================
// REVIEW ENDPOINTS (Head Editor)
// =====================================================================

/**
 * GET /reviews
 * List pending module reviews.
 */
router.get('/reviews', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const reviews = segmentEditor.getPendingModuleReviews(req.query.book);
    res.json({ reviews });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /review-list
 * The units with edits waiting for a decision, oldest first, for "Yfirlestrar" (interface audit 2026-11-13,
 * ED-08; register §C222). Held to the books the reader works on, by the activity log's rule
 * (lib/activityScope: an admin sees every book). Each row carries its section title where the book's data has
 * one, and the link that opens the unit filtered to pending edits.
 */
router.get('/review-list', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const modules = dashboardReadModel.getModulesWithPendingEdits({
      books: readableLogBooks(req.user),
      excludeOwnFor: { userId: req.user.id },
    });
    const byBook = new Map();
    for (const m of modules) {
      if (!byBook.has(m.book)) byBook.set(m.book, []);
      byBook.get(m.book).push(m);
    }
    for (const [book, rows] of byBook) {
      try {
        enrichModules(book, rows, (m) => m.chapter);
      } catch (err) {
        log.warn({ err, book }, 'review-list: no section titles for this book');
      }
    }
    res.json({
      modules: modules.map((m) => ({
        book: m.book,
        bookLabel: BOOK_LABELS[m.book] || m.book,
        chapter: m.chapter,
        moduleId: m.moduleId,
        title: m.titleIs || m.title || null,
        // IR-28: the name the card gives the unit; the page's own column shows the chapter.
        name: unitName(m),
        section: m.section || null,
        pendingCount: m.pendingCount,
        oldestAt: m.oldestAt,
        url:
          `/editor?book=${encodeURIComponent(m.book)}&chapter=${m.chapter}` +
          `&module=${encodeURIComponent(m.moduleId)}&view=reviews`,
      })),
    });
  } catch (err) {
    log.error({ err }, 'Error getting review list');
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /review-queue
 * Cross-chapter review queue with edit counts and SLA indicators.
 */
router.get('/review-queue', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const { book } = req.query;
    const reviews = segmentEditor.getReviewQueue(book || undefined);

    // Add SLA indicators
    const now = Date.now();
    const SLA_TARGET_MS = 2 * 24 * 60 * 60 * 1000; // 2 days
    const SLA_WARNING_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
    const SLA_CRITICAL_MS = 5 * 24 * 60 * 60 * 1000; // 5 days

    const items = reviews.map((r) => {
      const ageMs = now - new Date(r.submitted_at).getTime();
      let sla = 'on-track';
      if (ageMs > SLA_CRITICAL_MS) sla = 'critical';
      else if (ageMs > SLA_WARNING_MS) sla = 'overdue';
      else if (ageMs > SLA_TARGET_MS) sla = 'at-risk';

      return { ...r, sla, age_days: Math.floor(ageMs / (24 * 60 * 60 * 1000)) };
    });

    res.json({ reviews: items });
  } catch (err) {
    log.error({ err }, 'Error getting review queue');
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /edit/:editId/approve
 * Approve a segment edit.
 */
router.post(
  '/edit/:editId/approve',
  requireAuth,
  requireHeadEditorFor(bookFromEditId),
  refuseClosedEditBook,
  (req, res) => {
    const reviewedEditSha256 = req.body?.reviewedEditSha256 ?? null;
    let result;
    try {
      result = segmentEditor.approveEditChecked(parseInt(req.params.editId, 10), {
        reviewerId: req.user.id,
        reviewerUsername: req.user.username,
        note: req.body?.note,
        reviewedEditSha256,
      });
    } catch (err) {
      return sendApprovalRefusal(req, res, err, reviewedEditSha256);
    }
    const edit = withoutResearchKeys(result);
    try {
      afterApproval(req, result, { reviewedEditSha256, via: 'row' });
      notifyDecision(edit, 'approved', req);
      res.json({ success: true, edit, unit: unitForEdit(req, result) });
    } catch (err) {
      // The approval is committed: never answer it with an error. Without `unit` the editor reloads.
      // No edit or user id in the journal line: an edit id resolves to its author.
      log.error(
        { reason: (err && (err.code || err.name)) || 'error' },
        'approve: a step after the commit failed; answered without unit'
      );
      if (!res.headersSent) res.json({ success: true, edit });
    }
  }
);

/**
 * Everything one approval does after its commit and before the response, apart from telling the
 * author (G1.21 + s25; spec §8). The single approve route and the unit approval both call it, so a
 * unit approval records exactly what the same approvals made one by one record:
 * - close the suggestion groups the approved edit did not take;
 * - write its `segment_edit_approved` activity row;
 * - record `edit-approve`, with the hash the reviewer echoed for this edit and the route (`via`);
 * - record `suggestion-left-open` for each group it closed.
 *
 * Every step is never-throw. `before` is the research event's and never reaches a response
 * (decision 44).
 *
 * @param {object} req the approving request (req.user is the reviewer)
 * @param {object} result the row after the write, with `before` (the row before it)
 * @param {{ reviewedEditSha256: string|null, via: 'row'|'unit' }} approval
 * @returns {void}
 */
function afterApproval(req, result, { reviewedEditSha256, via }) {
  const place = {
    book: result.book,
    chapter: result.chapter,
    moduleId: result.module_id,
    segmentId: result.segment_id,
  };
  const leftOpen = suggestionView.closeLeftOpen(segmentEditor.getDb(), {
    ...place,
    occurrence: result.occurrence ?? null,
    servedVersionId: result.served_version_id ?? null,
    act: 'approval',
    finishingKind: 'segment_edit',
    finishingId: result.id,
    finishedText: result.edited_content,
    acceptedOps: suggestionView.acceptedOpIds(
      result.accepted_suggestions,
      result.occurrence,
      place
    ),
    closedBy: String(req.user.id),
    nowMs: Date.now(),
  });
  activityLog.log({
    type: 'segment_edit_approved',
    userId: String(req.user.id),
    username: req.user.username,
    book: result.book,
    chapter: result.chapter,
    section: result.module_id,
    description: `${req.user.username} samþykkti breytingu á ${result.module_id}:${result.segment_id}`,
  });
  researchEmission.emitReview(req, 'edit-approve', {
    edit: result,
    before: result.before,
    reviewedEditSha256,
    via,
  });
  researchEmission.emitSuggestionLeftOpen(req, {
    rows: leftOpen,
    act: 'approval',
    servedVersionId: result.served_version_id ?? null,
  });
}

/**
 * One refused approval's `write-refused` (decision 49) at the edit row's place, with the echoed and
 * the current hash (G1.21 + s25; spec §7; controller ruling P9). Never throws.
 *
 * @param {object} req the approving request
 * @param {object} edit the refused edit's row
 * @param {{ code: string, echoedSha256: string|null, currentSha256: string|null }} refusal
 * @returns {void}
 */
function emitApprovalRefusal(req, edit, { code, echoedSha256, currentSha256 }) {
  researchEmission.emitRefused(req, {
    action: 'approve',
    segmentId: edit.segment_id,
    refusal: { code, echoedSha256, currentSha256 },
    place: { book: edit.book, chapter: edit.chapter, moduleId: edit.module_id },
  });
}

/**
 * The approve route's answer to a thrown approveEditChecked (G1.21 + s25; spec §6, §7). A
 * SELF_APPROVAL, REVIEW_TEXT_CHANGED or SUPERSEDED_BY_NEWER refusal is recorded as one
 * `write-refused` at the edit row's place (after the transaction ended, before the response) and
 * answers with `unit`, so the reviewer sees the row as it is now. SELF_APPROVAL and
 * REVIEW_TEXT_CHANGED answer `{ error, code, message, unit }`; SUPERSEDED_BY_NEWER keeps the 409
 * body it had, `{ error, unit }`. Anything else (NOT_PENDING included) answers 400 with its
 * message, as before, and records nothing. A NOT_PENDING edit that still exists (someone decided
 * it already) answers with `unit` too, so the reviewer's row drops the ✓ it can no longer use.
 */
function sendApprovalRefusal(req, res, err, reviewedEditSha256) {
  const status = APPROVAL_REFUSAL_STATUS[err.code];
  if (err.code === 'NOT_PENDING' && err.edit) {
    return res.status(400).json({ error: err.message, unit: unitForEdit(req, err.edit) });
  }
  if (!status || !err.edit) return res.status(400).json({ error: err.message });
  const e = err.edit;
  emitApprovalRefusal(req, e, {
    code: err.code,
    echoedSha256: reviewedEditSha256,
    currentSha256: err.currentSha256,
  });
  const unit = unitForEdit(req, e);
  if (err.code === 'SUPERSEDED_BY_NEWER') {
    return res.status(status).json({ error: err.message, unit });
  }
  return res
    .status(status)
    .json({ error: err.message, code: err.code, message: err.message, unit });
}

// G1.21 + s25 (spec §8): one unit approval carries 1 to 2,000 items (the largest chemistry unit has
// 1,485 segments).
const MAX_UNIT_APPROVAL_ITEMS = 2000;
const UNIT_APPROVAL_FAILED_MESSAGE = 'Samþykkt mistókst. Engin breyting var samþykkt.';
// The top-level keys a unit approval's body may carry (readUnitApprovalBody; `sessionId` is B1 spec §7.7).
const UNIT_APPROVAL_BODY_KEYS = Object.freeze(['items', 'sessionId']);

/**
 * The unit approval's body, validated at the boundary before the service is called (spec §8):
 * `{ items: [{ editId, reviewedEditSha256 }] }`, 1 to 2,000 items, each id a positive integer and
 * none twice, each hash a string or null (a null hash is decided, and refused, per item).
 *
 * Nothing else may sit at the top level: the review emitters read `note` from the body, and the unit
 * approval writes none, so a stray note would be recorded on every event while no row held it. The one
 * exception is `sessionId`, the tick session the page sends with every act (B1 spec §7.7): the emitters
 * read it from the body on purpose, so each approval's event names the session it was made in, and it is
 * never a reason to refuse (readSessionId treats any malformed value as none).
 *
 * @param {unknown} body req.body
 * @returns {{ items: Array<{ editId: number, reviewedEditSha256: string|null }> } | { error: string }}
 */
function readUnitApprovalBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Beiðnin þarf að vera hlutur með lista af breytingum (items).' };
  }
  if (Object.keys(body).some((key) => !UNIT_APPROVAL_BODY_KEYS.includes(key))) {
    return {
      error:
        'Beiðnin má aðeins innihalda lista af breytingum (items) og auðkenni lotu (sessionId).',
    };
  }
  const { items } = body;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_UNIT_APPROVAL_ITEMS) {
    return { error: `Senda þarf 1 til ${MAX_UNIT_APPROVAL_ITEMS} breytingar.` };
  }
  const seen = new Set();
  const read = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Hver breyting þarf að hafa auðkenni (editId) og hakkagildi.' };
    }
    const { editId, reviewedEditSha256 } = item;
    if (!Number.isSafeInteger(editId) || editId < 1) {
      return { error: 'Auðkenni breytingar (editId) þarf að vera jákvæð heiltala.' };
    }
    if (seen.has(editId)) return { error: `Breyting ${editId} er send tvisvar.` };
    seen.add(editId);
    if (typeof reviewedEditSha256 !== 'string' && reviewedEditSha256 !== null) {
      return {
        error: 'Hakkagildi breytingar (reviewedEditSha256) þarf að vera strengur eða null.',
      };
    }
    read.push({ editId, reviewedEditSha256 });
  }
  return { items: read };
}

/**
 * POST /:book/:chapter/:moduleId/approve-edits
 * The unit approval (G1.21 + s25; spec §8, §9): a head editor who did not write a unit's waiting
 * edits approves them together, in one action. Body: `{ items: [{ editId, reviewedEditSha256 }] }`.
 *
 * One IMMEDIATE transaction (`approveEdits`) decides and writes every item, in request order. An
 * existing edit of another book, chapter or module answers 400 EDIT_OUTSIDE_UNIT with nothing
 * written. After the commit and before the response, never-throw:
 * - each approved edit gets what a single approval gives it (`afterApproval`, `via: 'unit'`);
 * - each left-out item except NOT_PENDING (someone decided it already, which is not a refusal)
 *   gets one `write-refused`;
 * - each author gets one notification, saying how many of their edits were approved.
 *
 * No opening gate, as the single approve route has none.
 *
 * Answers `{ approved: [editId], leftOut: [{ editId, code }], unit }`, where `unit` covers every
 * segment of an existing edit named in `items`, so a left-out row shows its current state.
 */
router.post(
  '/:book/:chapter/:moduleId/approve-edits',
  requireAuth,
  validateBookChapter,
  refuseClosedParamBook,
  requireHeadEditorFor((req) => req.params.book),
  validateModule,
  (req, res) => {
    const body = readUnitApprovalBody(req.body);
    if (body.error) {
      return res
        .status(400)
        .json({ error: body.error, code: 'INVALID_ITEMS', message: body.error });
    }
    const { book, moduleId } = req.params;
    let result;
    try {
      result = segmentEditor.approveEdits({
        book,
        chapter: req.chapterNum,
        moduleId,
        items: body.items,
        reviewerId: req.user.id,
        reviewerUsername: req.user.username,
      });
    } catch (err) {
      if (err.code === 'EDIT_OUTSIDE_UNIT') {
        return res.status(400).json({
          error: err.message,
          code: err.code,
          message: err.message,
          editIds: err.editIds,
        });
      }
      log.error({ err, book, moduleId }, 'Unit approval failed; nothing was approved');
      return res.status(500).json({ error: UNIT_APPROVAL_FAILED_MESSAGE });
    }

    for (const approved of result.approved) {
      // Each step is never-throw; the catch keeps one edit's surprise from costing the others
      // their records, or the reviewer their answer, after the approvals have committed.
      try {
        afterApproval(req, approved, {
          reviewedEditSha256: approved.reviewedEditSha256,
          via: 'unit',
        });
      } catch (err) {
        log.error(
          { err, book, moduleId, editId: approved.id },
          'An after-approval step failed in a unit approval'
        );
      }
    }
    for (const left of result.leftOut) {
      if (left.edit && Object.hasOwn(APPROVAL_REFUSAL_STATUS, left.code)) {
        emitApprovalRefusal(req, left.edit, left);
      }
    }
    notifications
      .notifyEditsApproved(result.approved.map(withoutResearchKeys), req.user.id, req.user.username)
      .catch((err) => log.error({ err }, 'Unit-approval notifications failed'));

    const segmentOf = new Map();
    for (const a of result.approved) segmentOf.set(a.id, a.segment_id);
    for (const l of result.leftOut) if (l.edit) segmentOf.set(l.editId, l.edit.segment_id);
    const segmentIds = [
      ...new Set(body.items.map((i) => segmentOf.get(i.editId)).filter((id) => id !== undefined)),
    ];
    res.json({
      approved: result.approved.map((a) => a.id),
      leftOut: result.leftOut.map(({ editId, code }) => ({ editId, code })),
      unit: unitAt(req, { book, chapter: req.chapterNum, moduleId, segmentIds }),
    });
  }
);

/**
 * POST /edit/:editId/reject
 * Reject a segment edit.
 */
router.post(
  '/edit/:editId/reject',
  requireAuth,
  requireHeadEditorFor(bookFromEditId),
  refuseClosedEditBook,
  (req, res) => {
    try {
      const result = segmentEditor.rejectEdit(
        parseInt(req.params.editId, 10),
        req.user.id,
        req.user.username,
        req.body?.note
      );
      const edit = withoutResearchKeys(result);
      activityLog.log({
        type: 'segment_edit_rejected',
        userId: String(req.user.id),
        username: req.user.username,
        book: edit.book,
        chapter: edit.chapter,
        section: edit.module_id,
        description: `${req.user.username} hafnaði breytingu á ${edit.module_id}:${edit.segment_id}`,
      });
      notifyDecision(edit, 'rejected', req);
      researchEmission.emitReview(req, 'edit-reject', { edit: result, before: result.before });
      res.json({ success: true, edit, unit: unitForEdit(req, result) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

/**
 * POST /edit/:editId/discuss
 * Mark a segment edit for discussion.
 */
router.post(
  '/edit/:editId/discuss',
  requireAuth,
  requireHeadEditorFor(bookFromEditId),
  refuseClosedEditBook,
  (req, res) => {
    try {
      const result = segmentEditor.markForDiscussion(
        parseInt(req.params.editId, 10),
        req.user.id,
        req.user.username,
        req.body?.note
      );
      const edit = withoutResearchKeys(result);
      activityLog.log({
        type: 'segment_edit_discuss',
        userId: String(req.user.id),
        username: req.user.username,
        book: edit.book,
        chapter: edit.chapter,
        section: edit.module_id,
        description: `${req.user.username} merkti ${edit.module_id}:${edit.segment_id} til umræðu`,
      });
      notifyDecision(edit, 'discuss', req);
      researchEmission.emitReview(req, 'edit-discuss', { edit: result, before: result.before });
      res.json({ success: true, edit, unit: unitForEdit(req, result) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

/**
 * POST /edit/:editId/unapprove
 * Revert an approved edit back to pending (only if not yet applied to files).
 */
router.post(
  '/edit/:editId/unapprove',
  requireAuth,
  requireHeadEditorFor(bookFromEditId),
  refuseClosedEditBook,
  (req, res) => {
    try {
      const result = segmentEditor.unapproveEdit(parseInt(req.params.editId, 10));
      const edit = withoutResearchKeys(result);
      researchEmission.emitReview(req, 'edit-unapprove', { edit: result, before: result.before });
      res.json({ success: true, edit, unit: unitForEdit(req, result) });
      activityLog.log({
        type: 'segment_edit_unapproved',
        userId: String(req.user.id),
        username: req.user.username,
        book: edit.book || '',
        chapter: String(edit.chapter || ''),
        section: edit.module_id || '',
        description: `${req.user.username} afturkallaði samþykki á ${edit.segment_id}`,
      });
    } catch (err) {
      res.status(err.code === 'PENDING_EXISTS' ? 409 : 400).json({ error: err.message });
    }
  }
);

/**
 * POST /edit/:editId/return-to-pending
 * Return a discussed/rejected edit to pending for re-review (manual exit path).
 */
router.post(
  '/edit/:editId/return-to-pending',
  requireAuth,
  requireHeadEditorFor(bookFromEditId),
  refuseClosedEditBook,
  (req, res) => {
    try {
      const result = segmentEditor.returnEditToPending(parseInt(req.params.editId, 10));
      const edit = withoutResearchKeys(result);
      activityLog.log({
        type: activityLog.ACTIVITY_TYPES.SEGMENT_EDIT_REOPENED,
        userId: String(req.user.id),
        username: req.user.username,
        book: edit.book,
        chapter: edit.chapter,
        section: edit.module_id,
        description: `${req.user.username} opnaði aftur breytingu á ${edit.module_id}:${edit.segment_id}`,
      });
      researchEmission.emitReview(req, 'edit-return-to-pending', {
        edit: result,
        before: result.before,
      });
      res.json({ success: true, edit, unit: unitForEdit(req, result) });
    } catch (err) {
      res.status(err.code === 'PENDING_EXISTS' ? 409 : 400).json({ error: err.message });
    }
  }
);

/**
 * POST /reviews/:reviewId/complete
 * Complete a module review. If all edits are approved, automatically
 * applies them to 03-faithful-translation/ segment files.
 */
router.post(
  '/reviews/:reviewId/complete',
  requireAuth,
  requireHeadEditorFor(bookFromReviewId),
  refuseClosedReviewBook,
  (req, res) => {
    try {
      const result = segmentEditor.completeModuleReview(
        parseInt(req.params.reviewId, 10),
        req.user.id,
        req.user.username,
        req.body?.notes
      );

      // Auto-apply when review is fully approved
      let applied = null;
      let applyOutcome = 'not-attempted';
      let applyBefore = null;
      let place = null;
      if (result.status === 'approved') {
        try {
          const review = segmentEditor.getModuleReviewWithEdits(parseInt(req.params.reviewId, 10));
          const appliedRaw = segmentEditor.applyApprovedEdits(
            review.review.book,
            review.review.chapter,
            review.review.module_id,
            { appliedBy: req.user.username || (req.user.id != null ? String(req.user.id) : null) }
          );
          applied = withoutResearchKeys(appliedRaw);
          applyBefore = appliedRaw.before;
          applyOutcome = 'applied';
          place = review.review;
        } catch (applyErr) {
          // Auto-apply is best-effort; don't fail the review completion.
          // Head-editor can retry via POST /:book/:chapter/:moduleId/apply
          // — except under a §C203 hold, where a retry is refused the same way.
          log.error({ err: applyErr }, 'Auto-apply after review failed');
          applyOutcome = applyErr.code === 'APPLY_HELD' ? 'held' : 'failed';
          applied =
            applyErr.code === 'APPLY_HELD'
              ? { error: applyErr.message, held: true, retryable: false }
              : { error: applyErr.message, retryable: true };
        }
      }

      const reviewId = parseInt(req.params.reviewId, 10);
      researchEmission.emitReviewComplete(req, {
        reviewId,
        result,
        notes: req.body?.notes,
        apply: applyOutcome,
      });
      if (applyBefore) {
        researchEmission.emitApply(req, {
          book: place.book,
          chapter: place.chapter,
          moduleId: place.module_id,
          before: applyBefore,
          trigger: 'review-complete',
          reviewId,
        });
      }

      res.json({ success: true, ...result, applied });
      activityLog.log({
        type: 'review_completed',
        userId: String(req.user.id),
        username: req.user.username,
        book: result.book || '',
        chapter: String(result.chapter || ''),
        section: result.module_id || '',
        description: `${req.user.username} lauk yfirlestri á ${result.module_id || req.params.reviewId}`,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

// =====================================================================
// DISCUSSION ENDPOINTS
// =====================================================================

/**
 * POST /edit/:editId/comment
 * Add a comment to a segment edit discussion.
 */
router.post(
  '/edit/:editId/comment',
  requireAuth,
  requireRole(ROLES.EDITOR),
  refuseClosedEditBook,
  (req, res) => {
    const { comment } = req.body;
    if (!comment) {
      return res.status(400).json({ error: 'comment is required' });
    }

    try {
      const result = segmentEditor.addDiscussionComment(
        parseInt(req.params.editId, 10),
        req.user.id,
        req.user.username,
        comment
      );
      // The comment IS saved: the research event, then the response (spec §5.11; emit cannot
      // throw), then the audit write. A context-lookup failure after the response must not flip a
      // committed mutation into a 400 — that is the nested-site defect class this batch fixes. Only
      // the lookup is guarded, with a log; the audit write goes bare with degraded context on lookup
      // failure (edit stays null → the || '' fallbacks apply).
      researchEmission.emitComment(req, { edit: result.edit, comment });
      res.json({ success: true, commentId: result.id });
      let edit = null;
      try {
        edit = segmentEditor.getEditById(parseInt(req.params.editId, 10));
      } catch (lookupErr) {
        log.error(
          { err: lookupErr, editId: req.params.editId },
          'Edit lookup for comment audit failed'
        );
      }
      activityLog.log({
        type: 'segment_edit_comment',
        userId: String(req.user.id),
        username: req.user.username,
        book: edit?.book || '',
        chapter: String(edit?.chapter || ''),
        section: edit?.module_id || '',
        description: `${req.user.username} bætti við athugasemd á ${edit?.segment_id || req.params.editId}`,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

// =====================================================================
// TERMINOLOGY INTEGRATION
// =====================================================================

const terminology = require('../services/terminologyService');

/**
 * GET /:book/:chapter/:moduleId/terms
 * Find terminology matches in a module's segments.
 * Returns per-segment term matches and consistency issues.
 */
router.get(
  '/:book/:chapter/:moduleId/terms',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const data = segmentParser.loadModuleForEditing(
        req.params.book,
        req.chapterNum,
        req.params.moduleId
      );

      // Build segment list for term matching
      const segments = data.segments.map((seg) => ({
        segmentId: seg.segmentId,
        enContent: seg.en || '',
        isContent: seg.is || '',
      }));

      // Pass book slug for domain-priority ranking
      const termMatches = terminology.findTermsInSegments(
        segments,
        req.params.book,
        req.chapterNum
      );

      res.json({
        moduleId: req.params.moduleId,
        termMatches,
      });
    } catch (err) {
      log.error({ err }, 'Error finding terms');
      res.status(err.message.includes('not found') ? 404 : 500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/repetitions
 * Exact-match review-deduplication suggestions: for each EN segment with a
 * human-approved translation of the same sentence in another module, return
 * that translation (outranks the MT draft). Editor confirms rather than
 * re-reviews. Cross-book matches included (boilerplate recurs across books).
 */
router.get(
  '/:book/:chapter/:moduleId/repetitions',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const repetitions = concordance.findRepetitions(
        req.params.book,
        req.chapterNum,
        req.params.moduleId
      );
      res.json({ moduleId: req.params.moduleId, repetitions });
    } catch (err) {
      log.error({ err }, 'Error finding repetitions');
      res.status(err.message.includes('not found') ? 404 : 500).json({ error: err.message });
    }
  }
);

// GET propagation preview — occurrences of this segment's EN across the book.
router.get(
  '/:book/:chapter/:moduleId/propagation-preview',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  refuseClosedParamBook,
  validateModule,
  (req, res) => {
    try {
      const { segmentId } = req.query;
      if (!segmentId) return res.status(400).json({ error: 'segmentId is required' });
      // PR1 review C3: the source is placed as POST /propagate places it, so the preview refuses
      // what the write refuses (organic, no layer, a duplicated id) instead of offering it.
      const { seg } = servedEdit.placeOnServedBase({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentId,
      });
      const enNorm = concordance.normalizeEn(seg.en);
      const propagatedText =
        propagation.latestEditedText(req.params.book, req.params.moduleId, segmentId) ??
        (seg.is || '');
      const occ = propagation.findOccurrences(req.params.book, enNorm, {
        excludeModuleId: req.params.moduleId,
        excludeSegmentId: segmentId,
      });
      const eligible = [];
      // Targets the caller may not write are listed, not offered (G1.13, spec §6.3).
      const scope = propagation.scopeOccurrences(occ, chapterWriter(req));
      const skipped = [...scope.skipped];
      for (const o of scope.inScope) {
        // Pass editorId so the preview's eligible/skipped split matches what
        // propagate actually writes (own pending edit → eligible-supersede).
        const verdict = propagation.classifyOccurrence(propagatedText, {
          ...o,
          editorId: req.user.id,
        });
        (verdict === 'eligible' ? eligible : skipped).push({
          moduleId: o.moduleId,
          chapter: o.chapter,
          segmentId: o.segmentId,
          reason: verdict === 'eligible' ? undefined : verdict,
        });
      }
      res.json({ enNorm, eligible, skipped });
    } catch (err) {
      if (sendAssignmentUnavailable(res, err)) return;
      if (sendRefusal(res, err)) return;
      log.error({ err }, 'propagation-preview failed');
      res.status(500).json({ error: err.message });
    }
  }
);

// POST propagate — create pending edits on eligible occurrences.
router.post(
  '/:book/:chapter/:moduleId/propagate',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  refuseClosedParamBook,
  requireBookAccess(),
  validateModule,
  (req, res) => {
    try {
      const { segmentId, editedContent, category, note } = req.body || {};
      if (!segmentId || !editedContent) {
        return res.status(400).json({ error: 'segmentId and editedContent are required' });
      }
      // Parity with the /edit route — bound the payload and constrain category.
      if (typeof editedContent === 'string' && editedContent.length > 10000) {
        return res.status(400).json({ error: 'Content too long (max 10,000 characters)' });
      }
      if (category && !VALID_CATEGORIES.includes(category)) {
        return res.status(400).json({
          error: `Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}`,
        });
      }
      // G1.1 (spec §11, T18): a book that is never minted takes no write, before any target is
      // loaded. createPropagatedEdits' mint refuses it too, as a second line.
      if (isNotMintedBook(req.params.book)) {
        researchEmission.emitRefused(req, {
          action: 'propagate',
          segmentId,
          refusal: { code: 'BOOK_NOT_MINTED', echoedSha256: null, currentSha256: null },
          origin: 'propagation',
        });
        return res.status(409).json({
          error: 'BOOK_NOT_MINTED',
          message: servedEdit.REFUSAL_MESSAGES.BOOK_NOT_MINTED,
        });
      }
      // PR1 review C3 (spec §5.7): the source is placed, not found by .find, which takes a
      // duplicated id's first copy's English although the occurrence cannot be told apart.
      // A duplicated id (a backstop since G1.12; the loader pairs the first Icelandic copy) or a
      // module with no layer is refused, an unknown id keeps today's 404.
      const { seg: sourceSeg } = servedEdit.placeOnServedBase({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        segmentId,
      });
      const enNorm = concordance.normalizeEn(sourceSeg?.en || '');
      if (!enNorm) return res.status(404).json({ error: 'segment not found' });
      const occurrences = propagation.findOccurrences(req.params.book, enNorm, {
        excludeModuleId: req.params.moduleId,
        excludeSegmentId: segmentId,
      });
      // G1.2 (spec §5.9): what the preview would classify now, read just before the write, for the event only.
      // Research must never fail the act (spec §5.11): if the read throws, the propagation proceeds exactly as
      // before and its events carry no preview.
      let latest = null;
      let previewUnknown = false;
      try {
        latest = propagation.latestLiveEdit(req.params.book, req.params.moduleId, segmentId);
      } catch (readErr) {
        previewUnknown = true;
        log.warn(
          { errorCode: (readErr && (readErr.code || readErr.name)) || null },
          'Propagation preview read failed; its research events carry no preview (spec §5.11)'
        );
      }
      // G1.13 (spec §6.3): each target chapter is checked; the scope skips come first.
      const scope = propagation.scopeOccurrences(occurrences, chapterWriter(req));
      const created = propagation.createPropagatedEdits(propagation.getDb(), {
        book: req.params.book,
        editorId: req.user.id,
        editorUsername: req.user.username,
        propagatedText: editedContent,
        category,
        note: note || 'Sjálfvirk fjölgun',
        occurrences: scope.inScope,
        sourceEn: sourceSeg?.en,
      });
      const skipped = [...scope.skipped, ...created.skipped];
      // G1.2: `created.writes` is the research event's; the response stays PR1's.
      const result = { ...withoutResearchKeys(created), skipped };
      researchEmission.emitPropagation(req, {
        sourceSegmentId: segmentId,
        sourceIs: sourceSeg?.is ?? '',
        latest,
        previewUnknown,
        editedContent,
        category,
        note: note || 'Sjálfvirk fjölgun',
        writes: created.writes,
        skipped,
      });
      // G1.21 (spec §5): the source plus every segment an edit was created in. A unit view is one
      // module's, so only the targets in this module can be in the editor's rows; the others are in
      // modules the editor does not hold.
      const touched = [
        segmentId,
        ...created.created
          .filter((c) => c.moduleId === req.params.moduleId)
          .map((c) => c.segmentId),
      ];
      res.json({
        ...result,
        unit: unitAt(req, {
          book: req.params.book,
          chapter: req.chapterNum,
          moduleId: req.params.moduleId,
          segmentIds: [...new Set(touched)],
        }),
      });
    } catch (err) {
      if (err.refusal) {
        // spec §5.6, decision 49: every refusal PR1 raises (the source's placement, the mint) is logged.
        researchEmission.emitRefused(req, {
          action: 'propagate',
          segmentId: req.body && req.body.segmentId,
          refusal: err.refusal,
          origin: 'propagation',
        });
      }
      if (sendAssignmentUnavailable(res, err)) return;
      if (sendRefusal(res, err)) return;
      log.error({ err }, 'propagate failed');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/terminology-report
 * Submit-gate terminology report (Unit 3.2): approved terms still violated in
 * the module's to-be-published content, grouped by term. Advisory — no block.
 */
router.get(
  '/:book/:chapter/:moduleId/terminology-report',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const report = segmentEditor.getModuleTerminologyReport(
        req.params.book,
        req.chapterNum,
        req.params.moduleId
      );
      res.json({ moduleId: req.params.moduleId, ...report });
    } catch (err) {
      log.error({ err }, 'Error building terminology report');
      res.status(err.message.includes('not found') ? 404 : 500).json({ error: err.message });
    }
  }
);

// =====================================================================
// STATISTICS
// =====================================================================

/**
 * GET /:book/:chapter/:moduleId/stats
 * Get editing statistics for a module.
 */
router.get(
  '/:book/:chapter/:moduleId/stats',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const stats = segmentEditor.getModuleStats(
        req.params.book,
        req.params.moduleId,
        req.chapterNum
      );
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// =====================================================================
// APPLY APPROVED EDITS TO FILES (Phase 9)
// =====================================================================

const pipelineService = require('../services/pipelineService');

/**
 * GET /:book/:chapter/:moduleId/apply-status
 * Check how many approved edits are pending application.
 */
router.get(
  '/:book/:chapter/:moduleId/apply-status',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    try {
      const status = segmentEditor.getApplyStatus(
        req.params.book,
        req.params.moduleId,
        req.chapterNum
      );
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/apply
 * Apply approved edits to 03-faithful-translation/ segment files.
 */
router.post(
  '/:book/:chapter/:moduleId/apply',
  requireAuth,
  requireHeadEditor(),
  validateBookChapter,
  refuseClosedParamBook,
  validateModule,
  (req, res) => {
    try {
      const applied = segmentEditor.applyApprovedEdits(
        req.params.book,
        req.chapterNum,
        req.params.moduleId,
        { appliedBy: req.user.username || (req.user.id != null ? String(req.user.id) : null) }
      );
      const result = withoutResearchKeys(applied);
      researchEmission.emitApply(req, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        before: applied.before,
        trigger: 'apply',
      });

      activityLog.log({
        type: 'segment_edits_applied',
        userId: String(req.user.id),
        username: req.user.username,
        book: req.params.book,
        chapter: String(req.chapterNum),
        section: req.params.moduleId,
        description: `${req.user.username} yfirfærði ${result.appliedCount} breytingu/ar${
          result.acceptedCount ? ` og ${result.acceptedCount} staðfestingar` : ''
        } á ${req.params.moduleId}`,
      });

      res.json({
        success: true,
        ...result,
      });
    } catch (err) {
      if (err.code === 'APPLY_HELD') {
        return res.status(423).json({ error: err.message, held: true }); // §C203
      }
      log.error({ err }, 'Error applying edits');
      const status =
        err.message.includes('No approved') || err.message.includes('already been') ? 400 : 500;
      res.status(status).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/apply-and-render
 * Apply approved edits, then run inject+render for the faithful track.
 * Returns a pipeline job ID for polling.
 */
router.post(
  '/:book/:chapter/:moduleId/apply-and-render',
  requireAuth,
  requireHeadEditor(),
  validateBookChapter,
  refuseClosedParamBook,
  validateModule,
  (req, res) => {
    try {
      // Guard FIRST (item 12, F6): a running pipeline means we could not
      // render what we apply, so nothing is applied either — the 409
      // truthfully reports a no-op and the head-editor just retries later.
      const existing = pipelineService.hasRunningJob(req.params.book, req.chapterNum, 'pipeline');
      if (existing) {
        return res.status(409).json({
          error: 'Pipeline already running for this chapter',
          jobId: existing.id,
        });
      }

      // Capacity guard (item 12 final review): runPipeline throws over
      // MAX_JOBS — that throw must land BEFORE edits are applied, not after,
      // or the applied-but-unrendered dead-end returns via 500.
      if (!pipelineService.hasCapacity(2)) {
        return res.status(409).json({
          error: 'Pipeline queue is full — try again shortly',
        });
      }

      // Apply edits to files
      const applyRaw = segmentEditor.applyApprovedEdits(
        req.params.book,
        req.chapterNum,
        req.params.moduleId,
        { appliedBy: req.user.username || (req.user.id != null ? String(req.user.id) : null) }
      );
      const applyResult = withoutResearchKeys(applyRaw);
      researchEmission.emitApply(req, {
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        before: applyRaw.before,
        trigger: 'apply-and-render',
      });

      // Run inject+render pipeline (async — returns job ID for polling)
      const { jobId } = pipelineService.runPipeline({
        book: req.params.book,
        chapter: req.chapterNum,
        moduleId: req.params.moduleId,
        track: 'faithful',
        userId: req.user.id,
      });

      activityLog.log({
        type: 'segment_edits_applied',
        userId: String(req.user.id),
        username: req.user.username,
        book: req.params.book,
        chapter: String(req.chapterNum),
        section: req.params.moduleId,
        description: `${req.user.username} yfirfærði ${applyResult.appliedCount} breytingu/ar${
          applyResult.acceptedCount ? ` og ${applyResult.acceptedCount} staðfestingar` : ''
        } á ${req.params.moduleId} og ræsti leiðslu`,
      });

      res.json({
        success: true,
        applied: applyResult,
        jobId,
        message: 'Edits applied and pipeline started',
      });
    } catch (err) {
      if (err.code === 'APPLY_HELD') {
        return res.status(423).json({ error: err.message, held: true }); // §C203
      }
      log.error({ err }, 'Error in apply-and-render');
      const status =
        err.message.includes('No approved') || err.message.includes('already been') ? 400 : 500;
      res.status(status).json({ error: err.message });
    }
  }
);

// =====================================================================
// CONTENT VERSIONING — history and rollback
// =====================================================================

const contentVersionService = require('../services/contentVersionService');

/**
 * GET /:book/:chapter/:moduleId/versions
 * List all content versions for a module.
 */
router.get(
  '/:book/:chapter/:moduleId/versions',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  (req, res) => {
    try {
      const versions = contentVersionService.getModuleVersions(
        req.params.book,
        req.chapterNum,
        req.params.moduleId
      );
      res.json({ versions });
    } catch (err) {
      log.error({ err }, 'Error loading versions');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/versions/:version
 * Get content for a specific version (all segments).
 */
router.get(
  '/:book/:chapter/:moduleId/versions/:version',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  (req, res) => {
    try {
      const segments = contentVersionService.getVersionContent(
        req.params.book,
        req.chapterNum,
        req.params.moduleId,
        parseInt(req.params.version, 10)
      );
      res.json({ segments });
    } catch (err) {
      log.error({ err }, 'Error loading version content');
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * POST /:book/:chapter/:moduleId/restore/:version
 * Restore a module's faithful translation to a previous snapshot version.
 * Book-scoped head-editor only (admin bypasses). Requires { confirm: true }
 * in the body so an accidental request can't overwrite published content.
 */
router.post(
  '/:book/:chapter/:moduleId/restore/:version',
  requireAuth,
  requireHeadEditor(),
  validateBookChapter,
  refuseClosedParamBook,
  validateModule,
  (req, res) => {
    const version = parseInt(req.params.version, 10);
    if (!Number.isInteger(version) || version < 1) {
      return res.status(400).json({ error: `Invalid version: ${req.params.version}` });
    }
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        error: 'Confirmation required',
        message: 'Pass { "confirm": true } to restore this module to a previous version',
      });
    }

    try {
      const restored = contentVersionService.restoreVersion(
        req.params.book,
        req.chapterNum,
        req.params.moduleId,
        version,
        { userId: req.user.id, username: req.user.username }
      );
      const result = withoutResearchKeys(restored);
      researchEmission.emitRestore(req, { version, before: restored.before });
      res.json({ success: true, ...result });
    } catch (err) {
      if (err.code === 'APPLY_HELD') {
        return res.status(423).json({ error: err.message, held: true }); // §C203
      }
      log.error({ err }, 'Error restoring version');
      const status = err.message.includes('not found') ? 404 : 500;
      res.status(status).json({ error: err.message });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/segment-history/:segmentId
 * Get version history for a specific segment.
 */
router.get(
  '/:book/:chapter/:moduleId/segment-history/:segmentId',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  (req, res) => {
    try {
      const history = contentVersionService.getSegmentHistory(
        req.params.book,
        req.params.moduleId,
        req.params.segmentId
      );
      res.json({ history });
    } catch (err) {
      log.error({ err }, 'Error loading segment history');
      res.status(500).json({ error: err.message });
    }
  }
);

// =====================================================================
// PREVIEW — render translated CNXML to HTML in-process
// =====================================================================

const renderService = require('../services/renderService');
const previewPictures = require('../lib/previewPictures');

/**
 * GET /:book/:chapter/:moduleId/preview
 * Render a module's translated CNXML to HTML for live preview.
 * Returns the rendered HTML as text/html.
 *
 * Query params:
 *   track (optional, default: 'mt-preview') — which translation track to render
 */
router.get(
  '/:book/:chapter/:moduleId/preview',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  async (req, res) => {
    const { book, moduleId } = req.params;
    const track = req.query.track || 'mt-preview';

    // Guard against path traversal via the track query param — it flows into
    // path.join(... '03-translated', track, ...) inside renderService.
    if (!VALID_TRACKS.includes(track)) {
      return res.status(400).json({
        error: `Invalid track. Must be one of: ${VALID_TRACKS.join(', ')}`,
      });
    }

    try {
      const { html } = await renderService.renderModule(book, req.chapterNum, moduleId, track);

      // IR-30 (design three): the pictures point at the address below, not the reader site's, and keep inside the
      // window. Book, chapter and unit come from the request.
      const shown = previewPictures.addPictureStyle(
        previewPictures.rewritePictures(html, {
          baseUrl: req.baseUrl,
          book,
          chapter: req.params.chapter,
          moduleId,
          track,
        })
      );
      res.type('html').send(shown);
    } catch (err) {
      log.error({ err, book, moduleId }, 'Preview render failed');

      if (err.message?.includes('not found')) {
        return res.status(404).json({
          error: 'Translated CNXML not found',
          message: 'Engin þýðing er tilbúin til forskoðunar í þessari einingu.',
        });
      }
      // §C307 A6 (c): the error can hold a server path, so it stays in the log above; the editor gets one short line.
      res
        .status(500)
        .json({ error: 'Preview render failed', message: 'Ekki tókst að sýna forskoðun.' });
    }
  }
);

/**
 * GET /:book/:chapter/:moduleId/preview/media/:name
 * One picture of the preview (design three, IR-30), read only, with the preview's four guards.
 *
 * Query params:
 *   track (optional, default: 'mt-preview') — the preview's track, whose published picture folder is looked in
 *
 * 🔴 Not express.static over books/, for the reason the figure image route gives: a URL segment would reach a
 * filesystem path with only the router between it and 01-source/. The name is checked before any I/O and refused,
 * never cleaned; the folders are fixed (previewPictures.pictureFile), and the file goes out by name from its folder,
 * res.sendFile(name, {root}), as the figure image does.
 */
router.get(
  '/:book/:chapter/:moduleId/preview/media/:name',
  requireAuth,
  requireRole(ROLES.EDITOR),
  validateBookChapter,
  validateModule,
  (req, res) => {
    const track = req.query.track || 'mt-preview';
    if (!VALID_TRACKS.includes(track)) {
      return res
        .status(400)
        .json({ error: `Invalid track. Must be one of: ${VALID_TRACKS.join(', ')}` });
    }
    const { name } = req.params;
    if (!previewPictures.isPictureName(name)) {
      return res.status(400).json({ error: 'Invalid picture name' });
    }
    try {
      const pic = previewPictures.pictureFile(
        figureReview.bookDirFor(req.params.book),
        req.chapterNum,
        track,
        name
      );
      if (!pic) return res.status(404).json({ error: `No picture: ${name}` });
      // The browser may keep it for five minutes: a preview opened again asks for none of its pictures.
      res.set('Cache-Control', 'private, max-age=300');
      res.sendFile(pic.name, { root: pic.root, cacheControl: false }, (err) => {
        if (!err) return;
        log.warn({ err, name }, 'Preview picture could not be sent');
      });
    } catch (err) {
      log.error({ err }, 'Error serving preview picture');
      res.status(500).json({ error: err.message });
    }
  }
);

module.exports = router;
