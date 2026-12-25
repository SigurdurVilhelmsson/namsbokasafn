/**
 * My Work Routes
 *
 * API endpoints for the translator's "My Work" dashboard.
 * Aggregates pending reviews, changes requested, and terminology proposals.
 *
 * Endpoints:
 *   GET /api/my-work          Get all work items for current user
 *   GET /api/my-work/chapters The chapters assigned to the current user
 *   GET /api/my-work/summary  Get summary counts
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const log = require('../lib/logger');
const { requireAuth } = require('../middleware/requireAuth');
const { BOOK_LABELS } = require('../config');
const activityLog = require('../services/activityLog');
const dashboardReadModel = require('../services/dashboardReadModel');
const userService = require('../services/userService');
const resolveDbPath = require('../lib/dbPath');
const { headedBooks } = require('../lib/activityScope');
const { isEditorWritableBook } = require('../lib/editorScope');
// Through the module, not destructured, so a test can make it fail.
const bookDataLoader = require('../services/bookDataLoader');
const segmentEditorService = require('../services/segmentEditorService');
const segmentParser = require('../services/segmentParser');
const { continuePoint } = require('../services/continueWork');
const { unitLabel } = require('../lib/unitName');

// Database path (same as other services)
const DB_PATH = resolveDbPath();

// Lazy database initialization
let db = null;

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

// Stage to editor pass mapping
const STAGE_TO_PASS = {
  linguisticReview: 'pass1',
};

/**
 * Build editor URL with stage parameter. With `segmentId`, the editor opens that row once the module is loaded
 * (interface audit 2026-11-13, HM-04: "Laga" opened the module and left the editor to find the row).
 */
function buildEditorUrl(book, chapter, section, stage, segmentId = null) {
  let url = `/segment-editor?book=${book}&chapter=${chapter}`;
  if (section) {
    url += `&module=${section}`;
  }
  if (stage && STAGE_TO_PASS[stage]) {
    url += `&stage=${STAGE_TO_PASS[stage]}`;
  }
  if (section && segmentId) {
    url += `&segment=${encodeURIComponent(segmentId)}`;
  }
  return url;
}

/**
 * The first words of a segment's text for a reader (HM-03): bracket markers become their visible text, and a
 * text longer than `max` is cut at a word and ends in "…".
 */
function excerptOf(text, max = 80) {
  const plain = String(text || '')
    .replace(/\[\[[a-z]+:([^\]|]*)(?:\|[^\]]*)?\]\]/gi, '$1')
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).trimEnd() + '…';
}

/**
 * What a reviewer's answer asks of the editor (HM-03): `discuss` is a question to answer, `rejected` is a
 * rejection to look at. Both used to read "Breytingar óskast".
 */
function reviewKind(status) {
  return status === 'discuss' ? 'question' : 'rejected';
}

/**
 * One returned row as Heim and the detailed view show it (HM-03, HM-04): the kind, the first words of the
 * text, the reviewer's note, and a link that opens the row.
 */
function formatReturned(r) {
  return {
    id: r.id,
    book: r.book,
    bookLabel: BOOK_LABELS[r.book] || r.book,
    chapter: r.chapter,
    section: r.module_id,
    status: r.status,
    reviewedBy: r.reviewer_username,
    reviewedAt: r.reviewed_at,
    notes: r.reviewer_note,
    hasNotes: !!r.reviewer_note,
    kind: reviewKind(r.status),
    excerpt: excerptOf(r.edited_content),
    editorUrl: buildEditorUrl(r.book, r.chapter, r.module_id, null, r.segment_id),
  };
}

/**
 * IR-28: each row's `label`, "9.1 Gasþrýstingur", "Kafli 9, Inngangur" (lib/unitName), with the unit's title read as
 * its heading reads it. Heim shows no chapter beside a row, so the label carries it. `section` stays the unit's id.
 *
 * A row it cannot name gets `label: null`, and the page shows what it showed before. A failure names none of that
 * book's rows and leaves every list whole and in its order: the units it looks up are copies, because enrichModules
 * sorts the array it is given.
 * @template {{book: string, chapter: number, section: string}} T
 * @param {T[]} rows
 * @returns {T[]} the same rows, each with `label`
 */
function withUnitLabels(rows) {
  const unitKey = (r) => JSON.stringify([r.book, r.chapter, r.section]);
  const units = new Map();
  const byBook = new Map();
  for (const r of rows) {
    const key = unitKey(r);
    if (units.has(key)) continue;
    const unit = { moduleId: r.section, chapter: r.chapter };
    units.set(key, unit);
    if (!byBook.has(r.book)) byBook.set(r.book, []);
    byBook.get(r.book).push(unit);
  }
  const failed = new Set();
  for (const [book, list] of byBook) {
    try {
      bookDataLoader.enrichModules(book, list, (u) => u.chapter);
    } catch (err) {
      log.warn({ err, book }, 'Heim: no unit labels for this book');
      failed.add(book);
    }
  }
  for (const r of rows) {
    r.label = failed.has(r.book) ? null : unitLabel(units.get(unitKey(r)));
  }
  return rows;
}

/**
 * One answer as Heim lists it for the person who asked (IR-19): the first words of the newest reply, who wrote
 * it (the sign-in address, as Heim names reviewers today), and a link to the row.
 */
function formatAnswer({ edit, reply }) {
  return {
    id: edit.id,
    book: edit.book,
    bookLabel: BOOK_LABELS[edit.book] || edit.book,
    chapter: edit.chapter,
    section: edit.module_id,
    excerpt: excerptOf(reply.comment),
    answeredBy: reply.username,
    answeredAt: reply.created_at,
    editorUrl: buildEditorUrl(edit.book, edit.chapter, edit.module_id, null, edit.segment_id),
  };
}

/**
 * The books whose waiting edits Heim counts as the reader's to decide (IR-21): every book for an admin, as
 * Yfirlestrar has it; for a head editor, the books they HEAD that are open to editors.
 *
 * ⚠️ Narrower than Yfirlestrar on purpose. Yfirlestrar lists every book the reader works in (activityScope's
 * readableLogBooks, the activity log's rule): a head editor who also edits a chapter in a book they do not
 * head sees that book's units there, but deciding them is not theirs, so Heim does not count them.
 * heimCounts.test.js shows the two side by side.
 *
 * @param {{role: string, books?: string[]}} user  `req.user`
 * @returns {string[]|null} `null` means every book
 */
function decidableBooks(user) {
  const headed = headedBooks(user);
  return headed === null ? null : headed.filter(isEditorWritableBook);
}

/**
 * The chapters assigned to the reader, each with a link into the editor (HM-01). Looked up by the session's
 * account row; a session with no row (a guest) has none.
 */
function getAssignedChapters(user) {
  try {
    const row = userService.findByProviderId(user.id);
    if (!row) return [];
    const handledByBook = new Map();
    return userService.getAllChapterAssignments(row.id).map((a) => {
      const chapter = {
        book: a.book_slug,
        bookLabel: BOOK_LABELS[a.book_slug] || a.book_slug,
        chapter: a.chapter,
        editorUrl: `/editor?book=${encodeURIComponent(a.book_slug)}&chapter=${a.chapter}`,
      };
      // IR-24 (design three, build note 6): the chapter's title, as the chapter box shows it, and its count, the sum of
      // its units' counts as each unit's own bar counts them. Each in a try inside the loop, so a chapter that cannot
      // be read keeps its link and empties nothing else.
      try {
        const [c] = bookDataLoader.enrichChapters(a.book_slug, [a.chapter]);
        const title = c && (c.titleIs || c.title);
        if (title) chapter.title = title;
      } catch (err) {
        log.warn({ err, book: a.book_slug, chapter: a.chapter }, 'Heim: no chapter title');
      }
      try {
        if (!handledByBook.has(a.book_slug)) {
          handledByBook.set(
            a.book_slug,
            segmentEditorService.getHandledSegmentsByModule(a.book_slug)
          );
        }
        const ids = segmentParser.listChapterModules(a.book_slug, a.chapter).map((m) => m.moduleId);
        const counts = segmentEditorService.getUnitCounts(
          a.book_slug,
          a.chapter,
          ids,
          handledByBook.get(a.book_slug)
        );
        let handled = 0;
        let total = 0;
        for (const c of Object.values(counts)) {
          handled += c.handled;
          total += c.total;
        }
        chapter.handled = handled;
        chapter.total = total;
      } catch (err) {
        log.warn({ err, book: a.book_slug, chapter: a.chapter }, 'Heim: no chapter count');
      }
      return chapter;
    });
  } catch (err) {
    log.error({ err }, 'Error getting assigned chapters');
    return [];
  }
}

/**
 * Heim's "Halda áfram: Kafli X, N eftir" (§C307 B7; services/continueWork). Null when there is nothing to continue, or
 * when it cannot be read: the rest of Heim stands without it.
 * @param {object} user `req.user`
 * @param {object[]} held getAssignedChapters(user)
 */
function getContinueWork(user, held) {
  try {
    const at = continuePoint(user, held);
    if (!at) return null;
    return {
      chapter: at.chapter,
      left: at.left,
      editorUrl: buildEditorUrl(at.book, at.chapter, at.moduleId, null, at.segmentId),
    };
  } catch (err) {
    log.warn({ err }, 'Heim: nowhere to continue');
    return null;
  }
}

/**
 * Get user's proposed terminology.
 *
 * NOTE: The terminology proposals feature is not yet implemented.
 * The actual table is 'terminology_terms' (migration 004) with a different
 * schema than this function expected. Returns empty until the feature is built.
 */
function getUserProposedTerms() {
  return [];
}

/**
 * Get user's pending segment edits (awaiting review)
 */
function getUserPendingSubmissions(username) {
  try {
    const database = getDb();

    const tableExists = database
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='segment_edits'")
      .get();
    if (!tableExists) return [];

    const stmt = database.prepare(`
      SELECT id, book, chapter, module_id as section, segment_id, status, created_at as submitted_at
      FROM segment_edits
      WHERE editor_username = ? AND status = 'pending'
      ORDER BY created_at DESC
      LIMIT 50
    `);
    return stmt.all(username);
  } catch (err) {
    log.error({ err }, 'Error getting user submissions');
    return [];
  }
}

/**
 * Get user's recently reviewed segment edits (approved, rejected, or discuss)
 */
function getUserRecentReviews(username, limit = 10) {
  try {
    const database = getDb();

    const tableExists = database
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='segment_edits'")
      .get();
    if (!tableExists) return [];

    const stmt = database.prepare(`
      SELECT id, book, chapter, module_id as section, segment_id, status, edited_content,
             reviewer_username as reviewed_by_username, reviewer_note as review_notes,
             reviewed_at
      FROM segment_edits
      WHERE editor_username = ? AND status IN ('approved', 'rejected', 'discuss')
      ORDER BY reviewed_at DESC, id DESC
      LIMIT ?
    `);
    return stmt.all(username, Math.min(limit, 200));
  } catch (err) {
    log.error({ err }, 'Error getting user recent reviews');
    return [];
  }
}

/**
 * GET /api/my-work
 * Get all work items for the current user
 */
router.get('/', requireAuth, async (req, res) => {
  try {
    const username = req.user.username;

    // Get pending submissions (awaiting review)
    const pendingSubmissions = getUserPendingSubmissions(username);
    const formattedSubmissions = withUnitLabels(
      pendingSubmissions.map((s) => ({
        id: s.id,
        book: s.book,
        bookLabel: BOOK_LABELS[s.book] || s.book,
        chapter: s.chapter,
        section: s.section,
        submittedAt: s.submitted_at,
        daysPending: Math.floor(
          (Date.now() - new Date(s.submitted_at).getTime()) / (1000 * 60 * 60 * 24)
        ),
        editorUrl: buildEditorUrl(s.book, s.chapter, s.section, null),
      }))
    );

    // Get recent review decisions (feedback)
    const recentReviews = getUserRecentReviews(username);
    const formattedReviews = recentReviews.map((r) => ({
      id: r.id,
      book: r.book,
      bookLabel: BOOK_LABELS[r.book] || r.book,
      chapter: r.chapter,
      section: r.section,
      status: r.status,
      reviewedBy: r.reviewed_by_username,
      reviewedAt: r.reviewed_at,
      notes: r.review_notes,
      hasNotes: !!r.review_notes,
      kind: reviewKind(r.status),
      excerpt: excerptOf(r.edited_content),
      editorUrl: buildEditorUrl(r.book, r.chapter, r.section, null, r.segment_id),
    }));

    // The returned rows: the same read as Heim's card (IR-21), so the two never disagree.
    const changesRequested = withUnitLabels(
      dashboardReadModel.getUserReturnedEdits(req.user.id).map(formatReturned)
    );

    // Get proposed terminology
    const proposedTerms = getUserProposedTerms(username);
    const formattedTerms = proposedTerms.map((t) => ({
      id: t.id,
      english: t.english,
      icelandic: t.icelandic,
      status: t.status,
      category: t.category,
      createdAt: t.created_at,
      discussionCount: t.discussion_count || 0,
    }));

    // Get recent activity
    const recentActivity = activityLog.getByUser(req.user.id, 10);

    res.json({
      user: {
        id: req.user.id,
        username: req.user.username,
        name: req.user.name || req.user.username,
      },
      pendingSubmissions: formattedSubmissions,
      recentReviews: formattedReviews,
      changesRequested,
      proposedTerms: formattedTerms,
      recentActivity,
      summary: {
        pendingSubmissionsCount: formattedSubmissions.length,
        changesRequestedCount: changesRequested.length,
        proposedTermsCount: formattedTerms.length,
      },
    });
  } catch (err) {
    log.error({ err }, 'My work error');
    res.status(500).json({
      error: 'Failed to load my work',
      message: err.message,
    });
  }
});

/**
 * GET /api/my-work/today
 * Get prioritized "what to work on now" view
 * Returns: currentTask, upNext, needsAttention, quickStats
 */
router.get('/today', requireAuth, (req, res) => {
  try {
    const username = req.user.username;

    // Every returned row the reader can still act on (IR-21): read without a limit, not filtered out of the
    // newest decisions, so an older one stays however many approvals come after it.
    const changesRequested = withUnitLabels(
      dashboardReadModel.getUserReturnedEdits(req.user.id).map((r) => ({
        ...formatReturned(r),
        type: 'changes_requested',
        priority: 1,
        // (read and approved by [USER] on 2026-11-14)
        priorityLabel: r.status === 'discuss' ? 'Spurning frá yfirlesara' : 'Breytingu hafnað',
      }))
    );

    const allTasks = changesRequested;

    // Current task is the most urgent
    const currentTask = allTasks.length > 0 ? allTasks[0] : null;

    // Up next is every task after the first (IR-21): it used to stop at five.
    const upNext = allTasks.slice(1);

    // Needs attention: changes requested (for alert banner)
    const needsAttention = changesRequested;

    // Quick stats, counted in the database (IR-21): "Bíður yfirlestrar" stopped at 50, and the week's
    // approvals were counted among the 20 newest decisions only.
    const counts = dashboardReadModel.getUserHeadlineCounts(username);
    const proposedTerms = getUserProposedTerms(username);

    // What a reviewer can decide (IR-21): the number Yfirlestrar's units add up to, over decidableBooks,
    // without the reader's own edits where self-approval is refused. Ready-to-apply is held to the same books.
    let adminStats = null;
    if (req.user.role === 'admin' || req.user.role === 'head-editor') {
      try {
        const books = decidableBooks(req.user);
        const units = dashboardReadModel.getModulesWithPendingEdits({
          books,
          excludeOwnFor: { userId: req.user.id },
        });
        adminStats = {
          globalPendingCount: units.reduce((n, u) => n + u.pendingCount, 0),
          readyToApplyCount: dashboardReadModel
            .getReadyToApply()
            .filter((r) => books === null || books.includes(r.book)).length,
        };
      } catch (err) {
        log.error({ err }, 'Failed to compute adminStats');
      }
    }

    const assignedChapters = getAssignedChapters(req.user);

    res.json({
      user: {
        id: req.user.id,
        username: req.user.username,
        name: req.user.name || req.user.username,
        role: req.user.role,
      },
      continueWork: getContinueWork(req.user, assignedChapters),
      currentTask,
      upNext,
      needsAttention,
      quickStats: {
        totalTasks: allTasks.length,
        changesRequested: changesRequested.length,
        pendingReview: counts.pendingReview,
        completedThisWeek: counts.completedThisWeek,
        proposedTerms: proposedTerms.length,
      },
      adminStats,
      allTasks,
      answers: withUnitLabels(dashboardReadModel.getAnswersForAsker(req.user.id).map(formatAnswer)),
      assignedChapters,
    });
  } catch (err) {
    log.error({ err }, 'My work today error');
    res.status(500).json({
      error: 'Failed to load today view',
      message: err.message,
    });
  }
});

/**
 * GET /api/my-work/chapters
 * The chapters assigned to the reader, as Heim lists them: the editor's chapter picker shows them first (§C307 B7).
 */
router.get('/chapters', requireAuth, (req, res) => {
  res.json({ chapters: getAssignedChapters(req.user) });
});

/**
 * GET /api/my-work/summary
 * Get summary counts only (for nav badges)
 */
router.get('/summary', requireAuth, (req, res) => {
  try {
    const username = req.user.username;

    const pendingSubmissions = getUserPendingSubmissions(username);
    const recentReviews = getUserRecentReviews(username, 5);
    const proposedTerms = getUserProposedTerms(username);

    res.json({
      pendingSubmissions: pendingSubmissions.length,
      changesRequested: recentReviews.filter(
        (r) => r.status === 'rejected' || r.status === 'discuss'
      ).length,
      proposedTerms: proposedTerms.length,
      total: pendingSubmissions.length + proposedTerms.length,
    });
  } catch (err) {
    log.error({ err }, 'My work summary error');
    res.status(500).json({
      error: 'Failed to load summary',
      message: err.message,
    });
  }
});

module.exports = router;
