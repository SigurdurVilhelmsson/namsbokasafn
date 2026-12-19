/**
 * Dashboard Read Model
 *
 * Single source of truth for all "what's waiting?" counters and lists shown
 * on the home page (`/`) and the inbox (`/yfirferd`). Reads exclusively from
 * `segment_edits` — never from the `module_reviews` wrapper — so an editor's
 * saved edit becomes visible to admins immediately, with no separate "Submit
 * for review" gesture required.
 *
 * Callers: `server/routes/my-work.js`, `server/routes/status.js`,
 * `server/routes/views.js` (`/yfirferd`), and Phase 6 invariant tests.
 *
 * See:
 *   - `docs/audit/2026-05-10-editorial-workflow-audit.md` §4 (F1, F2, F3)
 *   - `docs/plans/2026-05-10-editorial-workflow-redesign-plan.md` Phase 1
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const resolveDbPath = require('../lib/dbPath');
const { faithfulWriteHold } = require('../lib/applyHold');
const { byName } = require('../lib/personOrder');
const { refusesSelfApproval, isSameAuthor } = require('../lib/reviewPolicy');
const { isNewer } = require('../lib/editRecency');

const DB_PATH = resolveDbPath();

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

function tableExists(conn, name) {
  return !!conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

// =====================================================================
// Global pending queue — what every admin/head-editor needs to act on.
// =====================================================================

/**
 * Pending segment edits across the system, optionally filtered.
 * Reads `segment_edits.status='pending'` directly. No `module_reviews` join.
 *
 * @param {object} [filter]
 * @param {string} [filter.book]    — book slug
 * @param {number} [filter.chapter] — chapter number
 * @param {string} [filter.editor]  — editor_username
 * @param {number} [filter.limit=200]
 * @returns {Array<object>} — newest first
 */
function getGlobalPendingEdits(filter = {}) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];

  const where = [`status = 'pending'`];
  const params = [];
  if (filter.book) {
    where.push(`book = ?`);
    params.push(filter.book);
  }
  if (filter.chapter != null) {
    where.push(`chapter = ?`);
    params.push(filter.chapter);
  }
  if (filter.editor) {
    where.push(`editor_username = ?`);
    params.push(filter.editor);
  }
  const limit = Math.min(filter.limit || 200, 500);

  const sql = `
    SELECT id, book, chapter, module_id, segment_id, category,
           editor_username, editor_note, created_at,
           CAST((julianday('now') - julianday(created_at)) * 24 AS INTEGER) AS hours_waiting
    FROM segment_edits
    WHERE ${where.join(' AND ')}
    ORDER BY created_at DESC
    LIMIT ?
  `;
  return conn.prepare(sql).all(...params, limit);
}

/**
 * Single integer for the home-page admin headline tile.
 * @returns {number}
 */
function getAdminHeadlineCount() {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return 0;
  const row = conn
    .prepare(`SELECT COUNT(*) AS c FROM segment_edits WHERE status = 'pending'`)
    .get();
  return row ? row.c : 0;
}

// =====================================================================
// Per-user queue — what an editor needs to act on personally.
// =====================================================================

/**
 * Rejected or discuss-flagged edits for a specific editor — work they need
 * to revisit. Used by the editor headline tile and `/yfirferd` editor view.
 *
 * @param {string} username — editor_username
 * @param {number} [limit=50]
 * @returns {Array<object>}
 */
function getUserActionableEdits(username, limit = 50) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];

  return conn
    .prepare(
      `SELECT id, book, chapter, module_id, segment_id, status,
              reviewer_username, reviewer_note, reviewed_at
       FROM segment_edits
       WHERE editor_username = ? AND status IN ('rejected', 'discuss')
       ORDER BY reviewed_at DESC, id DESC
       LIMIT ?`
    )
    .all(username, Math.min(limit, 200));
}

/**
 * A question's newest reply made at or after it was asked, or null. Replies are compared by time, then id
 * (CURRENT_TIMESTAMP is 1-second granular). A reply made before `reviewed_at` belongs to an earlier question:
 * "Opna aftur" keeps the thread.
 *
 * @param {import('better-sqlite3').Statement} repliesOf  (segment_edit_id, since) → replies
 * @param {{id: number, reviewed_at: string|null}} edit
 * @returns {{id: number, user_id: string, username: string, comment: string, created_at: string}|null}
 */
function newestReplySinceAsked(repliesOf, edit) {
  let latest = null;
  for (const r of repliesOf.all(edit.id, edit.reviewed_at || '')) {
    if (
      !latest ||
      r.created_at > latest.created_at ||
      (r.created_at === latest.created_at && r.id > latest.id)
    ) {
      latest = r;
    }
  }
  return latest;
}

function repliesStatement(conn) {
  return tableExists(conn, 'segment_discussions')
    ? conn.prepare(
        `SELECT id, user_id, username, comment, created_at FROM segment_discussions
         WHERE segment_edit_id = ? AND created_at >= ?`
      )
    : null;
}

/**
 * The reader's returned rows (IR-21, design three 2026-12-13; approved with its question 2 on 2026-12-19):
 * every edit of theirs that a reviewer rejected or asked about, newest decision first, with NO limit. Heim
 * used to read the 20 newest decisions and only then look for returned rows among them, so after 20
 * approvals an older returned row was gone.
 *
 * - The author is compared by account id (isSameAuthor, numeric-aware), never by sign-in address.
 * - A rejected row leaves once its segment has an active confirmation ("Staðfesta"). A saved edit
 *   supersedes the segment's active confirmation (acceptanceService.supersedeForEdit), so an active one
 *   was made after this row: the reader has answered the rejection by confirming the text. A question
 *   stays; a confirmation does not answer it.
 * - A question leaves once the reader's own reply is its newest since it was asked (question 3): it is then
 *   on the asker's Heim (getAnswersForAsker), and it comes back when the asker, or anyone else, writes. A
 *   question the reader asked on their own edit stays, as before; otherwise it would be on nobody's Heim.
 * - Any returned row leaves once someone else has since edited the same segment (question 2): Heim would
 *   open the row on a newer edit that shows no reason. "Since" is editRecency's isNewer; the segment key is
 *   (book, module_id, segment_id), the unit GET's. The reader's own newer save needs no rule here: it
 *   supersedes their returned rows on the segment (segmentEditorService's supersedeOwnStale).
 *
 * @param {string|number} userId  `req.user.id`
 * @returns {Array<object>} segment_edits rows, newest decision first
 */
function getUserReturnedEdits(userId) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];
  const own = conn
    .prepare(
      `SELECT id, book, chapter, module_id, segment_id, status, edited_content, editor_id,
              reviewer_id, reviewer_username, reviewer_note, reviewed_at, created_at
       FROM segment_edits
       WHERE status IN ('rejected', 'discuss')
       ORDER BY reviewed_at DESC, id DESC`
    )
    .all()
    .filter((r) => isSameAuthor(r.editor_id, userId));
  if (own.length === 0) return [];

  const confirmed = tableExists(conn, 'segment_acceptances')
    ? conn.prepare(
        `SELECT 1 FROM segment_acceptances
         WHERE status = 'active' AND book = ? AND module_id = ? AND segment_id = ?`
      )
    : null;
  const editsOn = conn.prepare(
    `SELECT id, editor_id, created_at FROM segment_edits
     WHERE book = ? AND module_id = ? AND segment_id = ?`
  );
  const repliesOf = repliesStatement(conn);
  return own.filter((r) => {
    if (r.status === 'rejected' && confirmed?.get(r.book, r.module_id, r.segment_id)) return false;
    if (r.status === 'discuss' && repliesOf && !isSameAuthor(r.reviewer_id, userId)) {
      const reply = newestReplySinceAsked(repliesOf, r);
      if (reply && isSameAuthor(reply.user_id, userId)) return false;
    }
    return !editsOn
      .all(r.book, r.module_id, r.segment_id)
      .some((e) => !isSameAuthor(e.editor_id, userId) && isNewer(e, r));
  });
}

/**
 * The answers waiting for the person who asked (IR-19, the rest; design three 2026-12-13, approved with its
 * question 3 on 2026-12-19). One row per question the reader asked ("Ræða") on an edit someone else wrote,
 * still open (`discuss`) and still the newest edit on its segment (editRecency's isNewer), whose newest reply
 * since it was asked is not the reader's. When the asker writes again it leaves their list and returns to the
 * author's (getUserReturnedEdits); when anyone else writes, it stays here.
 *
 * @param {string|number} userId  `req.user.id`
 * @returns {Array<{edit: object, reply: object}>} newest answer first
 */
function getAnswersForAsker(userId) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];
  const repliesOf = repliesStatement(conn);
  if (!repliesOf) return [];
  const asked = conn
    .prepare(
      `SELECT id, book, chapter, module_id, segment_id, editor_id, reviewer_id, reviewed_at, created_at
       FROM segment_edits WHERE status = 'discuss'`
    )
    .all()
    .filter((e) => isSameAuthor(e.reviewer_id, userId) && !isSameAuthor(e.editor_id, userId));
  const editsOn = conn.prepare(
    `SELECT id, created_at FROM segment_edits WHERE book = ? AND module_id = ? AND segment_id = ?`
  );
  const out = [];
  for (const e of asked) {
    if (editsOn.all(e.book, e.module_id, e.segment_id).some((o) => isNewer(o, e))) continue;
    const reply = newestReplySinceAsked(repliesOf, e);
    if (!reply || isSameAuthor(reply.user_id, userId)) continue;
    out.push({ edit: e, reply });
  }
  return out.sort((x, y) =>
    x.reply.created_at === y.reply.created_at
      ? y.reply.id - x.reply.id
      : x.reply.created_at < y.reply.created_at
        ? 1
        : -1
  );
}

/**
 * Aggregate counts for the editor's three home-page tiles.
 * @param {string} username
 * @returns {{actionable:number, pendingReview:number, completedThisWeek:number}}
 */
function getUserHeadlineCounts(username) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) {
    return { actionable: 0, pendingReview: 0, completedThisWeek: 0 };
  }

  const actionable = conn
    .prepare(
      `SELECT COUNT(*) AS c FROM segment_edits
       WHERE editor_username = ? AND status IN ('rejected', 'discuss')`
    )
    .get(username).c;

  const pendingReview = conn
    .prepare(
      `SELECT COUNT(*) AS c FROM segment_edits
       WHERE editor_username = ? AND status = 'pending'`
    )
    .get(username).c;

  const completedThisWeek = conn
    .prepare(
      `SELECT COUNT(*) AS c FROM segment_edits
       WHERE editor_username = ? AND status = 'approved'
         AND reviewed_at >= datetime('now', '-7 days')`
    )
    .get(username).c;

  return { actionable, pendingReview, completedThisWeek };
}

// =====================================================================
// Editor workload — for the admin "Vinnuálag yfirlesara" panel.
// =====================================================================

/**
 * Per-editor activity over a rolling window. Powers the previously-broken
 * Vinnuálag panel on the home page.
 *
 * SD7, as answered on 2026-11-21 (docs/decisions/2026-11-21-g115-editor-privacy-split-and-sd7-scope.md):
 * editors are listed by name, never by volume, and `books` holds the list to the books a head editor heads
 * (lib/activityScope.js headedBooks). `oldestPendingHours` stays: it measures how long work has waited for
 * review, not when a person worked.
 *
 * @param {object} [opts]
 * @param {number} [opts.days=7]
 * @param {string[]|null} [opts.books] the books whose edits count; null or absent = every book (an admin),
 *   [] = none
 * @returns {Array<{editor:string, active:number, pending:number,
 *   approved:number, rejected:number, oldestPendingHours:number|null}>}
 */
function getEditorWorkload(opts = {}) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];
  const days = opts.days || 7;
  const books = Array.isArray(opts.books) ? opts.books : null;
  if (books && books.length === 0) return [];

  const bookFilter = books ? `AND book IN (${books.map(() => '?').join(', ')})` : '';
  return conn
    .prepare(
      `SELECT editor_username AS editor,
              COUNT(*) AS active,
              SUM(CASE WHEN status = 'pending'  THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
              SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
              CAST(MAX(
                CASE WHEN status = 'pending'
                  THEN (julianday('now') - julianday(created_at)) * 24
                END
              ) AS INTEGER) AS oldestPendingHours
       FROM segment_edits
       WHERE created_at >= datetime('now', ?) ${bookFilter}
       GROUP BY editor_username`
    )
    .all(`-${days} days`, ...(books || []))
    .sort((a, b) => byName(a.editor, b.editor));
}

// =====================================================================
// Ready to apply — modules where all pending edits are decided AND at
// least one approved edit has not yet been written to disk.
// =====================================================================

/**
 * Modules that have approved edits awaiting `applyApprovedEdits()`.
 * Powers the previously-broken "Tilbúið til úthlutunar" panel.
 *
 * @returns {Array<{book:string, chapter:number, moduleId:string,
 *   approvedCount:number, pendingCount:number}>}
 */
function getReadyToApply() {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];

  return conn
    .prepare(
      `SELECT book, chapter, module_id AS moduleId,
              SUM(CASE WHEN status = 'approved' AND applied_at IS NULL THEN 1 ELSE 0 END) AS approvedCount,
              SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount
       FROM segment_edits
       GROUP BY book, chapter, module_id
       HAVING approvedCount > 0 AND pendingCount = 0
       ORDER BY book, chapter, moduleId`
    )
    .all()
    .filter((r) => !faithfulWriteHold(r.book)); // §C203: a held book has nothing ready to apply
}

/**
 * The units (book, chapter, module) that hold edits waiting for a decision, oldest first: what "Yfirlestrar"
 * lists (interface audit 2026-11-13, ED-08; [USER] 2026-11-14: an edit is reviewable when it is saved, so the
 * list is of pending edits, not of modules sent for review). A discussed or rejected edit waits on its editor,
 * not on a decision, and is not counted.
 *
 * @param {{books?: (string[]|null), excludeOwnFor?: ({userId: (string|number)}|null)}} [opts] `books`: only these
 * books; null = every book; [] = none. `excludeOwnFor`: count, per segment, only the edit the unit displays (the
 * newest, any status) when it is pending and is not this user's own in a book that refuses self-approval: what
 * the review bar can act on (ruling P19); null = count every pending edit.
 * @returns {Array<{book: string, chapter: number, moduleId: string, pendingCount: number, oldestAt: string}>}
 */
function getModulesWithPendingEdits({ books = null, excludeOwnFor = null } = {}) {
  const conn = getDb();
  if (!tableExists(conn, 'segment_edits')) return [];
  if (Array.isArray(books) && books.length === 0) return [];
  const bookList = books === null ? null : JSON.stringify(books);
  const select = `SELECT book, chapter, module_id AS moduleId, COUNT(*) AS pendingCount, MIN(created_at) AS oldestAt
       FROM segment_edits
       WHERE status = 'pending'
         AND (? IS NULL OR book IN (SELECT value FROM json_each(?)))
       GROUP BY book, chapter, module_id
       ORDER BY oldestAt ASC, book, chapter, moduleId`;
  if (!excludeOwnFor) return conn.prepare(select).all(bookList, bookList);

  // What the reader can act on (ruling P19). The editor's review bar and its ✓ act on each segment's
  // DISPLAYED edit only: the newest of that segment's edits, of any status, by the unit GET's own
  // comparator (lib/editRecency isNewer; unitView sorts edits[seg] with it). An older pending edit
  // beneath it (say, an owner's edit a head editor fixed instead of sending back) is on no screen, and
  // once the fix is approved the server refuses it as SUPERSEDED_BY_NEWER. So, per segment, only the
  // displayed edit counts, and only when it is pending and, where self-approval is refused, not the
  // reader's own. The segment key is the GET's: (book, module_id, segment_id), no chapter, as
  // getModuleEdits reads it; the counted edit lands on its own row's chapter. The author comparison is
  // isSameAuthor's (numeric-aware: TEXT "99999.0" is user 99999), so it runs in JS rather than SQL.
  // Only segments holding a pending edit are read.
  const rows = conn
    .prepare(
      `SELECT s.id, s.book, s.chapter, s.module_id, s.segment_id, s.status, s.editor_id, s.created_at
       FROM segment_edits s
       WHERE (? IS NULL OR s.book IN (SELECT value FROM json_each(?)))
         AND EXISTS (SELECT 1 FROM segment_edits p
                     WHERE p.status = 'pending' AND p.book = s.book
                       AND p.module_id = s.module_id AND p.segment_id = s.segment_id)`
    )
    .all(bookList, bookList);
  const displayed = new Map();
  for (const r of rows) {
    const seg = JSON.stringify([r.book, r.module_id, r.segment_id]);
    const cur = displayed.get(seg);
    if (!cur || isNewer(r, cur)) displayed.set(seg, r);
  }
  const units = new Map();
  for (const e of displayed.values()) {
    if (e.status !== 'pending') continue;
    if (refusesSelfApproval(e.book) && isSameAuthor(e.editor_id, excludeOwnFor.userId)) continue;
    const r = { book: e.book, chapter: e.chapter, moduleId: e.module_id, createdAt: e.created_at };
    const key = JSON.stringify([r.book, r.chapter, r.moduleId]);
    const u = units.get(key);
    if (!u) {
      units.set(key, {
        book: r.book,
        chapter: r.chapter,
        moduleId: r.moduleId,
        pendingCount: 1,
        oldestAt: r.createdAt,
      });
    } else {
      u.pendingCount += 1;
      if (r.createdAt < u.oldestAt) u.oldestAt = r.createdAt;
    }
  }
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return [...units.values()].sort(
    (x, y) =>
      cmp(x.oldestAt, y.oldestAt) ||
      cmp(x.book, y.book) ||
      cmp(x.chapter, y.chapter) ||
      cmp(x.moduleId, y.moduleId)
  );
}

// =====================================================================
// Test helper
// =====================================================================

function _setTestDb(testDb) {
  db = testDb;
}

module.exports = {
  getGlobalPendingEdits,
  getModulesWithPendingEdits,
  getAdminHeadlineCount,
  getUserActionableEdits,
  getUserReturnedEdits,
  getAnswersForAsker,
  getUserHeadlineCounts,
  getEditorWorkload,
  getReadyToApply,
  _setTestDb,
};
