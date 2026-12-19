/**
 * User Management Service
 *
 * Handles user CRUD operations and in-app role management.
 * Users are authenticated via Microsoft Entra ID (Azure AD) but roles
 * are managed in the local database.
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const log = require('../lib/logger');
const { ROLES, ROLE_HIERARCHY } = require('../constants');
const resolveDbPath = require('../lib/dbPath');
const { isAlwaysEnforced } = require('../lib/editorScope');
const { assignmentRefusal } = require('./assignmentGate');

const DB_PATH = resolveDbPath();

let _testDb = null;

function _setTestDb(db) {
  _testDb = db;
}

/**
 * Singleton database connection — reuses a single instance across all calls.
 */
let _db;
function getDb() {
  if (_testDb) return _testDb;
  if (!_db) {
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    _db = new Database(DB_PATH);
  }
  return _db;
}

/**
 * Check if the users table exists (migration has run)
 */
function isUserTableReady() {
  const db = getDb();
  try {
    const result = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'")
      .get();
    return !!result;
  } finally {
  }
}

/**
 * Find user by provider ID (Microsoft Entra object ID)
 */
function findByProviderId(providerId) {
  if (!isUserTableReady()) return null;

  const db = getDb();
  try {
    const user = db.prepare('SELECT * FROM users WHERE provider_id = ?').get(String(providerId));

    if (user) {
      user.bookAccess = getBookAccess(db, user.id);
    }

    return user;
  } finally {
  }
}

/**
 * Find user by username (provider_username column)
 */
function findByUsername(username) {
  if (!isUserTableReady()) return null;

  const db = getDb();
  try {
    const user = db
      .prepare('SELECT * FROM users WHERE provider_username = ?')
      .get(username.toLowerCase());

    if (user) {
      user.bookAccess = getBookAccess(db, user.id);
    }

    return user;
  } finally {
  }
}

/**
 * Find user by email address
 */
function findByEmail(email) {
  if (!isUserTableReady()) return null;

  const db = getDb();
  try {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());

    if (user) {
      user.bookAccess = getBookAccess(db, user.id);
    }

    return user;
  } finally {
  }
}

/**
 * Update provider info (used when matching by email on first Microsoft login)
 */
function updateProviderInfo(userId, providerId, email) {
  if (!isUserTableReady()) return;

  const db = getDb();
  try {
    db.prepare('UPDATE users SET provider_id = ?, email = ? WHERE id = ?').run(
      String(providerId),
      email.toLowerCase(),
      userId
    );
  } finally {
  }
}

/**
 * Find user by ID
 */
function findById(id) {
  if (!isUserTableReady()) return null;

  const db = getDb();
  try {
    const user = db
      .prepare(
        `
      SELECT * FROM users WHERE id = ?
    `
      )
      .get(id);

    if (user) {
      user.bookAccess = getBookAccess(db, user.id);
    }

    return user;
  } finally {
  }
}

/**
 * Get book access for a user
 */
function getBookAccess(db, userId) {
  const rows = db
    .prepare(
      `
    SELECT book_slug, role_for_book
    FROM user_book_access
    WHERE user_id = ?
  `
    )
    .all(userId);

  return rows.map((r) => ({
    book: r.book_slug,
    role: r.role_for_book,
  }));
}

/**
 * List users, newest first.
 *
 * @param {object} [options]
 * @param {string} [options.role]
 * @param {boolean} [options.isActive]
 * @param {number|null} [options.limit=100] - `null` returns every row. The admin page
 *   needs that: it filters in the browser, so a cut-off list hides the OLDEST accounts,
 *   which are the editors (register, SD2, 2026-10-24).
 * @param {number} [options.offset=0]
 */
function listUsers(options = {}) {
  if (!isUserTableReady()) return { users: [], total: 0 };

  const db = getDb();
  try {
    const { role, isActive, limit = 100, offset = 0 } = options;
    const rowLimit = limit === null ? -1 : limit; // SQLite: a negative LIMIT means none

    let whereClause = '1=1';
    const params = [];

    if (role) {
      whereClause += ' AND role = ?';
      params.push(role);
    }

    if (typeof isActive === 'boolean') {
      whereClause += ' AND is_active = ?';
      params.push(isActive ? 1 : 0);
    }

    const total = db
      .prepare(
        `
      SELECT COUNT(*) as count FROM users WHERE ${whereClause}
    `
      )
      .get(...params).count;

    const users = db
      .prepare(
        `
      SELECT * FROM users
      WHERE ${whereClause}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `
      )
      .all(...params, rowLimit, offset);

    // Add book access to each user
    for (const user of users) {
      user.bookAccess = getBookAccess(db, user.id);
    }

    return { users, total };
  } finally {
  }
}

/**
 * Create a new user
 */
function createUser(userData, createdBy = null) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    const {
      providerId,
      providerUsername,
      displayName,
      avatarUrl,
      email,
      role = ROLES.VIEWER,
    } = userData;

    // Validate role
    if (!Object.values(ROLES).includes(role)) {
      throw new Error(`Invalid role: ${role}`);
    }

    const result = db
      .prepare(
        `
      INSERT INTO users (provider_id, provider_username, display_name, avatar_url, email, role, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
      )
      .run(
        providerId ? String(providerId) : null,
        providerUsername.toLowerCase(),
        displayName || providerUsername,
        avatarUrl || '',
        email || '',
        role,
        createdBy
      );

    return findById(result.lastInsertRowid);
  } finally {
  }
}

/**
 * Update user
 */
function updateUser(id, updates, _updatedBy = null) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    const allowedFields = [
      'display_name',
      'avatar_url',
      'email',
      'role',
      'is_active',
      'school',
      'subject',
      'bio',
    ];
    const setClause = [];
    const params = [];

    for (const [key, value] of Object.entries(updates)) {
      const snakeKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
      if (allowedFields.includes(snakeKey)) {
        // Validate role if updating
        if (snakeKey === 'role' && !Object.values(ROLES).includes(value)) {
          throw new Error(`Invalid role: ${value}`);
        }
        setClause.push(`${snakeKey} = ?`);
        // SQLite can't bind booleans — coerce is_active to integer
        if (snakeKey === 'is_active' && typeof value === 'boolean') {
          params.push(value ? 1 : 0);
        } else {
          params.push(value);
        }
      }
    }

    if (setClause.length === 0) {
      return findById(id);
    }

    params.push(id);
    db.prepare(
      `
      UPDATE users SET ${setClause.join(', ')} WHERE id = ?
    `
    ).run(...params);

    return findById(id);
  } finally {
  }
}

/**
 * Delete user (soft delete - sets is_active = false)
 */
function deactivateUser(id) {
  return updateUser(id, { isActive: false });
}

/**
 * Reactivate user
 */
function reactivateUser(id) {
  return updateUser(id, { isActive: true });
}

/**
 * Hard delete user
 */
function deleteUser(id) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    // Book access is deleted via CASCADE
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return true;
  } finally {
  }
}

/**
 * Assign book access to user
 */
function assignBookAccess(userId, bookSlug, roleForBook, assignedBy = null) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    // Validate role
    const validBookRoles = [ROLES.HEAD_EDITOR, ROLES.EDITOR];
    if (!validBookRoles.includes(roleForBook)) {
      throw new Error(
        `Invalid book role: ${roleForBook}. Must be one of: ${validBookRoles.join(', ')}`
      );
    }

    // Upsert
    db.prepare(
      `
      INSERT INTO user_book_access (user_id, book_slug, role_for_book, assigned_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, book_slug)
      DO UPDATE SET role_for_book = excluded.role_for_book, assigned_by = excluded.assigned_by, assigned_at = CURRENT_TIMESTAMP
    `
    ).run(userId, bookSlug, roleForBook, assignedBy);

    // Send notification (async, don't block)
    try {
      const notifications = require('./notifications');
      notifications
        .notifyBookAccessAssigned(userId, bookSlug, roleForBook, assignedBy || 'kerfi')
        .catch((err) => log.error({ err }, 'Failed to send book access notification'));
    } catch (notifyErr) {
      log.error({ err: notifyErr }, 'Failed to notify book access');
    }

    return findById(userId);
  } finally {
  }
}

/**
 * Remove book access from user
 */
function removeBookAccess(userId, bookSlug) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    db.prepare(
      `
      DELETE FROM user_book_access WHERE user_id = ? AND book_slug = ?
    `
    ).run(userId, bookSlug);

    return findById(userId);
  } finally {
  }
}

/**
 * Update last login timestamp
 */
function updateLastLogin(id) {
  if (!isUserTableReady()) return;

  const db = getDb();
  try {
    db.prepare(
      `
      UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?
    `
    ).run(id);
  } finally {
  }
}

/** A Microsoft Entra object id, which is what Microsoft Graph returns as a user's `id`. */
const MICROSOFT_OBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * May a sign-in claim this row because its email matches? Only if no Microsoft account holds the
 * row yet: an admin-added stub (provider_id NULL) or a GitHub-era row (migration 022 copied the
 * numeric github_id into provider_id). A row bound to a Microsoft object id belongs to that account.
 *
 * Why it matters: a visitor has no row of their own (auth.js signInPolicy), so every visitor
 * sign-in reaches the email lookup. Without this check, whoever presents a member's address, say
 * through an address the school reused, takes over the member's row (PR #557 review).
 *
 * @param {{provider_id: (string|null)}} row - a users row found by email
 * @returns {boolean}
 */
function isClaimableByEmail(row) {
  return !row.provider_id || !MICROSOFT_OBJECT_ID.test(String(row.provider_id));
}

/**
 * Create or update user from OAuth provider (Microsoft Entra ID)
 * If user exists (by provider_id, or by an email whose row no Microsoft account holds yet),
 * update their info and return it. If the email belongs to a row another Microsoft account
 * holds, return null rather than rebind that row or insert a second row with the same address
 * (provider_username is UNIQUE). Otherwise create with viewer role.
 */
function upsertFromProvider(providerUser, options = {}) {
  if (!isUserTableReady()) return null;

  const email = (providerUser.mail || providerUser.userPrincipalName || '').toLowerCase();
  const displayName = providerUser.displayName || email;

  const db = getDb();
  try {
    // Find by provider_id first, then by email
    let existing = db
      .prepare('SELECT * FROM users WHERE provider_id = ?')
      .get(String(providerUser.id));

    if (!existing && email) {
      existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (existing && !isClaimableByEmail(existing)) return null;
    }

    if (existing) {
      // Update info but not role
      db.prepare(
        `
        UPDATE users
        SET display_name = ?, provider_id = ?, email = ?, last_login_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
      ).run(displayName, String(providerUser.id), email, existing.id);

      return findById(existing.id);
    }

    // Create new user
    if (options.autoCreate === false) {
      return null;
    }

    const defaultRole = options.defaultRole || ROLES.VIEWER;
    const result = db
      .prepare(
        `
      INSERT INTO users (provider_id, provider_username, display_name, email, role, last_login_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `
      )
      .run(String(providerUser.id), email, displayName, email, defaultRole);

    return findById(result.lastInsertRowid);
  } finally {
  }
}

/**
 * Get user's effective role (including book-specific roles)
 */
function getEffectiveRole(user, bookSlug = null) {
  if (!user) return null;

  // Base role
  let effectiveRole = user.role;

  // Check book-specific role if book is specified
  if (bookSlug && user.bookAccess) {
    const bookRole = user.bookAccess.find((ba) => ba.book === bookSlug);
    if (bookRole) {
      // Use higher of base role and book role
      if (ROLE_HIERARCHY[bookRole.role] > ROLE_HIERARCHY[effectiveRole]) {
        effectiveRole = bookRole.role;
      }
    }
  }

  return effectiveRole;
}

/**
 * Get books where user is head editor
 */
function getHeadEditorBooks(user) {
  if (!user || !user.bookAccess) return [];

  return user.bookAccess.filter((ba) => ba.role === ROLES.HEAD_EDITOR).map((ba) => ba.book);
}

/**
 * The books a user works on: every book they hold a book-access row for (head editor or editor) and every
 * book they are assigned a chapter of. Used to decide whose activity log they may read (lib/activityScope).
 *
 * @param {number} userId  the users row id
 * @returns {string[]}
 */
function getBooksWorkedOn(userId) {
  if (!isUserTableReady()) return [];
  return getDb()
    .prepare(
      `SELECT book_slug FROM user_book_access WHERE user_id = ?
       UNION
       SELECT book_slug FROM user_chapter_assignments WHERE user_id = ?`
    )
    .all(userId, userId)
    .map((r) => r.book_slug);
}

// ================================================================
// CHAPTER ASSIGNMENTS
// ================================================================

/**
 * Whether chapter-assignment enforcement is ON for a book (book_settings).
 * Default false, so books that never opt in keep the legacy fail-open behaviour.
 * A study book is always enforced, before any DB read, whatever its row says
 * (G1.13, spec §6.2): `hasChapterAccess`'s fail-open branches all sit under `!enforce`.
 */
function isAssignmentEnforced(bookSlug) {
  if (isAlwaysEnforced(bookSlug)) return true;
  const db = getDb();
  try {
    const row = db
      .prepare('SELECT enforce_assignments FROM book_settings WHERE book = ?')
      .get(bookSlug);
    return !!(row && row.enforce_assignments);
  } catch (err) {
    // Settings table/column not migrated yet → treat as not enforced.
    if (
      err.message &&
      (err.message.includes('no such table') || err.message.includes('no such column'))
    ) {
      return false;
    }
    throw err;
  }
}

/** Enable/disable assignment enforcement for a book (admin). Returns new state. */
function setAssignmentEnforced(bookSlug, enabled) {
  const db = getDb();
  db.prepare(
    `INSERT INTO book_settings (book, enforce_assignments, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(book) DO UPDATE SET
       enforce_assignments = excluded.enforce_assignments,
       updated_at = CURRENT_TIMESTAMP`
  ).run(bookSlug, enabled ? 1 : 0);
  return isAssignmentEnforced(bookSlug);
}

/**
 * Build a fail-closed error for when enforcement is on but assignments can't be
 * evaluated (missing user/assignment table). The middleware maps this to 503.
 */
function assignmentUnavailableError(detail) {
  const err = new Error(
    `Assignment enforcement is enabled but assignments are unavailable (${detail})`
  );
  err.code = 'ASSIGNMENT_TABLE_UNAVAILABLE';
  return err;
}

/**
 * Check if a user may access a specific chapter.
 *
 * When the book's `enforce_assignments` toggle is OFF (default), behaviour is
 * the legacy fail-open one: a user with NO assignments for the book can access
 * every chapter. When it is ON, access is default-deny — the user must be
 * explicitly assigned the chapter — and a missing assignment/user table is
 * fail-closed (throws `ASSIGNMENT_TABLE_UNAVAILABLE`) rather than allowed.
 *
 * `userId` may be `null`/`undefined` for a caller not resolvable to a DB user
 * (e.g. a still-valid JWT whose `users` row was hard-deleted mid-lifetime,
 * batch 4 D7). Under enforcement such a caller is denied — nobody unassignable
 * may pass; under the legacy model it stays fail-open, same as any other
 * caller with zero assignments.
 *
 * Note: admins and book head-editors never reach here — `requireBookAccess`
 * short-circuits them before the chapter check.
 */
function hasChapterAccess(userId, bookSlug, chapter) {
  const enforce = isAssignmentEnforced(bookSlug);

  if (!isUserTableReady()) {
    if (enforce) throw assignmentUnavailableError('user table not ready');
    return true;
  }

  // Caller not resolvable to a DB user. Under enforcement nobody unassignable
  // may pass; under the legacy model this stays fail-open regardless of
  // whether the book has assignments for OTHER users — pinned by
  // crossBookAuthz.test.js and assignmentEnforcement.test.js.
  if (userId === null || userId === undefined) {
    if (enforce) {
      log.warn({ bookSlug, chapter }, 'Enforcement denied caller with no users row');
      return false;
    }
    return true;
  }

  const db = getDb();
  let count;
  let assignment;
  try {
    count = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM user_chapter_assignments WHERE user_id = ? AND book_slug = ?'
      )
      .get(userId, bookSlug);
    assignment = db
      .prepare(
        'SELECT id FROM user_chapter_assignments WHERE user_id = ? AND book_slug = ? AND chapter = ?'
      )
      .get(userId, bookSlug, parseInt(chapter, 10));
  } catch (err) {
    if (err.message && err.message.includes('no such table')) {
      if (enforce) throw assignmentUnavailableError('assignment table missing');
      return true; // legacy fail-open
    }
    throw err;
  }

  if (enforce) {
    // Default-deny: must be explicitly assigned this chapter (zero assignments
    // for the book therefore means no access).
    return !!assignment;
  }

  // Legacy fail-open: no assignments for this book = full access.
  if (!count || count.cnt === 0) return true;
  return !!assignment;
}

/**
 * The error a gated write throws when the assign gate refuses (G1.13 spec §6.5). The routes answer it 409.
 * @param {string} reason
 */
function assignmentRefusedError(reason) {
  return Object.assign(new Error('assignment refused: ' + reason), {
    code: 'ASSIGNMENT_REFUSED',
    reason,
  });
}

/**
 * Add one assignment row. It replaces nobody, so on its own it does NOT keep the rule of one assignee per
 * chapter: the routes that assign use setChapterAssignee, and tests plant their fixture rows directly
 * (server/__tests__/helpers/plantAssignment.cjs). The assign gate is asked first, as on every path that
 * creates a row, and a refusal throws ASSIGNMENT_REFUSED.
 */
function assignChapter(userId, bookSlug, chapter, assignedBy = null) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  const ch = parseInt(chapter, 10);
  // The gate sees the number the row would carry (spec §6.5).
  const reason = assignmentRefusal(db, { userId, book: bookSlug, chapter: ch });
  if (reason) throw assignmentRefusedError(reason);
  db.prepare(
    `
    INSERT OR IGNORE INTO user_chapter_assignments (user_id, book_slug, chapter, assigned_by)
    VALUES (?, ?, ?, ?)
  `
  ).run(userId, bookSlug, ch, assignedBy);
}

/**
 * The assign gate (G1.13 spec §6.5) on this module's connection, for routes: why `userId` may not be given
 * `chapter` of `bookSlug`, or null. With no chapter, the answer the assignments page shows per editor.
 *
 * @param {number} userId
 * @param {string} bookSlug
 * @param {number} [chapter]
 * @returns {string|null} a reason from assignmentGate's REFUSAL_MESSAGES, or null
 */
function assignmentRefusalFor(userId, bookSlug, chapter) {
  return assignmentRefusal(getDb(), { userId, book: bookSlug, chapter });
}

/**
 * Remove a chapter assignment
 */
function removeChapterAssignment(userId, bookSlug, chapter) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  try {
    db.prepare(
      'DELETE FROM user_chapter_assignments WHERE user_id = ? AND book_slug = ? AND chapter = ?'
    ).run(userId, bookSlug, parseInt(chapter, 10));
  } finally {
  }
}

/**
 * Whether a chapter can be given to this user: an account that is active and holds the editor role or above.
 * Both doors that assign ask this before they replace anybody, so a guest, a deactivated account or an id
 * with no account cannot push a chapter's editor off it. (The assignments page lists fewer people than this
 * allows once a book has book-access rows; that is the page's list, not the rule.)
 */
function isAssignableUser(userId) {
  if (!isUserTableReady()) return false;
  const row = getDb()
    .prepare(
      `SELECT 1 FROM users
       WHERE id = ? AND is_active = 1 AND role IN ('editor', 'head-editor', 'admin')`
    )
    .get(userId);
  return !!row;
}

/**
 * The users who hold a chapter, with the name the screens show. LEFT JOIN: a row is reported (and removed) even
 * if its user were gone.
 */
function chapterHolders(db, bookSlug, chapter) {
  return db
    .prepare(
      `SELECT a.user_id AS id, u.display_name AS name
       FROM user_chapter_assignments a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.book_slug = ? AND a.chapter = ?
       ORDER BY a.id`
    )
    .all(bookSlug, chapter);
}

/**
 * The ids of the users who hold a chapter (B1 spec §7.6: the tick ingest sets a record's mode from them). Throws
 * when the read fails, so a caller can tell a failed lookup from a chapter no one holds.
 * @returns {number[]}
 */
function chapterHolderIds(bookSlug, chapter) {
  return chapterHolders(getDb(), bookSlug, chapter).map((h) => h.id);
}

/**
 * Make `userId` the one assignee of a chapter ([USER] 2026-11-14: one assignee per chapter, and choosing a new
 * person replaces the old one; docs/decisions/2026-11-14-interface-audit-answers.md, answer 9).
 *
 * Everyone else's row for that book and chapter goes in the same transaction as the new row arrives, so a row
 * the foreign key refuses (no such user) leaves the chapter exactly as it was. A chapter that held several
 * rows from before the rule is settled by this call. Returns the users it replaced.
 *
 * The assign gate (G1.13 spec §6.5) is asked inside the same transaction, before anything is deleted, so a
 * refusal (thrown as ASSIGNMENT_REFUSED) leaves the chapter exactly as it was too.
 *
 * @returns {{ replaced: Array<{id: number, name: string|null}> }}
 */
function setChapterAssignee(userId, bookSlug, chapter, assignedBy = null) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  const ch = parseInt(chapter, 10);
  return db.transaction(() => {
    const reason = assignmentRefusal(db, { userId, book: bookSlug, chapter: ch });
    if (reason) throw assignmentRefusedError(reason);
    const replaced = chapterHolders(db, bookSlug, ch).filter((u) => u.id !== userId);
    db.prepare(
      'DELETE FROM user_chapter_assignments WHERE book_slug = ? AND chapter = ? AND user_id != ?'
    ).run(bookSlug, ch, userId);
    db.prepare(
      `INSERT OR IGNORE INTO user_chapter_assignments (user_id, book_slug, chapter, assigned_by)
       VALUES (?, ?, ?, ?)`
    ).run(userId, bookSlug, ch, assignedBy);
    return { replaced };
  })();
}

/**
 * Leave a chapter with no assignee: every row for that book and chapter goes, however many there were.
 * Returns the users removed.
 *
 * @returns {Array<{id: number, name: string|null}>}
 */
function clearChapterAssignees(bookSlug, chapter) {
  if (!isUserTableReady()) {
    throw new Error('User management not available - run migrations first');
  }

  const db = getDb();
  const ch = parseInt(chapter, 10);
  return db.transaction(() => {
    const removed = chapterHolders(db, bookSlug, ch);
    db.prepare('DELETE FROM user_chapter_assignments WHERE book_slug = ? AND chapter = ?').run(
      bookSlug,
      ch
    );
    return removed;
  })();
}

/**
 * Get all chapter assignments for a user in a book
 */
function getChapterAssignments(userId, bookSlug) {
  if (!isUserTableReady()) return [];

  const db = getDb();
  return db
    .prepare(
      'SELECT * FROM user_chapter_assignments WHERE user_id = ? AND book_slug = ? ORDER BY chapter'
    )
    .all(userId, bookSlug);
}

/**
 * Get all chapter assignments for a user across all books
 */
function getAllChapterAssignments(userId) {
  if (!isUserTableReady()) return [];

  const db = getDb();
  return db
    .prepare('SELECT * FROM user_chapter_assignments WHERE user_id = ? ORDER BY book_slug, chapter')
    .all(userId);
}

/**
 * Get all chapter assignments for a book (chapter-centric view).
 * Returns one row per assignment with user info.
 */
function getBookAssignments(bookSlug) {
  if (!isUserTableReady()) return [];

  const db = getDb();
  return db
    .prepare(
      `SELECT a.chapter, a.assigned_by, a.assigned_at,
              u.id as user_id, u.display_name as user_name, u.role
       FROM user_chapter_assignments a
       JOIN users u ON a.user_id = u.id
       WHERE a.book_slug = ?
       ORDER BY a.chapter, a.id`
    )
    .all(bookSlug);
}

/**
 * Whether getEditorsForBook is held to the users with a book-access row for this book: true as soon as one
 * such row exists. The assignments page says so, because an editor without a row is then missing from its
 * list with no reason given (interface audit 2026-11-13, AS-02).
 */
function editorsLimitedToBookAccess(bookSlug) {
  if (!isUserTableReady()) return false;
  const row = getDb()
    .prepare('SELECT COUNT(*) as cnt FROM user_book_access WHERE book_slug = ?')
    .get(bookSlug);
  return !!row && row.cnt > 0;
}

/**
 * Get active editors who can be assigned to chapters in a book.
 * If user_book_access entries exist for this book, only those users.
 * Otherwise all active users with role >= editor.
 */
function getEditorsForBook(bookSlug) {
  if (!isUserTableReady()) return [];

  const db = getDb();
  if (editorsLimitedToBookAccess(bookSlug)) {
    return db
      .prepare(
        `SELECT u.id, u.display_name as name, u.role
         FROM users u
         JOIN user_book_access ba ON u.id = ba.user_id AND ba.book_slug = ?
         WHERE u.is_active = 1 AND u.role IN ('editor', 'head-editor', 'admin')
         ORDER BY u.display_name`
      )
      .all(bookSlug);
  }

  return db
    .prepare(
      `SELECT id, display_name as name, role
       FROM users
       WHERE is_active = 1 AND role IN ('editor', 'head-editor', 'admin')
       ORDER BY display_name`
    )
    .all();
}

/**
 * May this caller write chapter `chapter` of `book`? (G1.13, spec §6.3.) Propagation asks it once
 * per target chapter, because a propagated edit lands in a chapter other than the source's.
 *
 * `user` is `req.user` (the token's `{ id, role, books }`): admin and head editor are decided from
 * the token, as the middleware decides them. Anyone else is decided by `hasChapterAccess` on the
 * caller's users row, which may throw `ASSIGNMENT_TABLE_UNAVAILABLE`. `chapter` is a number and is
 * never tested by truthiness: 0 and -1 are chapters.
 *
 * @param {{user: {id: string, role: string, books?: string[]}, book: string, chapter: number}} args
 * @returns {boolean}
 */
function canWriteChapter({ user, book, chapter }) {
  if (user.role === ROLES.ADMIN) return true;
  if (user.role === ROLES.HEAD_EDITOR && user.books && user.books.includes(book)) return true;
  const dbUser = findByProviderId(user.id);
  return hasChapterAccess(dbUser ? dbUser.id : null, book, chapter);
}

/**
 * May this caller propagate ("Beita víðar") into chapter `chapter` of `book`? Design two, IR-16 (approved by [USER]
 * on 2026-12-18, its question 7): only into a chapter the caller holds, head editors included. Only an admin reaches
 * every chapter, so nobody else can change another editor's starting text this way. This reverses G1.13 §6.3's
 * head-editor reach for propagation alone (that design's dated amendment 11); `canWriteChapter`, the middleware's rule
 * for a single chapter, is unchanged.
 *
 * Everyone but an admin is decided by `hasChapterAccess` on the caller's users row, as an editor always was. In a
 * study book that is enforced, so a chapter nobody holds is closed and a head editor who holds no chapter gets nothing.
 * (A book under the legacy model stays fail-open for a caller with no rows there; no such book is open to editors.)
 * May throw `ASSIGNMENT_TABLE_UNAVAILABLE`, which the routes answer 503.
 *
 * @param {{user: {id: string, role: string, books?: string[]}, book: string, chapter: number}} args
 * @returns {boolean}
 */
function canPropagateInto({ user, book, chapter }) {
  if (user.role === ROLES.ADMIN) return true;
  const dbUser = findByProviderId(user.id);
  return hasChapterAccess(dbUser ? dbUser.id : null, book, chapter);
}

module.exports = {
  // Query
  findByProviderId,
  findByUsername,
  findByEmail,
  isClaimableByEmail,
  findById,
  listUsers,
  isUserTableReady,

  // CRUD
  createUser,
  updateUser,
  updateProviderInfo,
  deactivateUser,
  reactivateUser,
  deleteUser,

  // Book access
  assignBookAccess,
  removeBookAccess,

  // Chapter assignments
  hasChapterAccess,
  canWriteChapter,
  canPropagateInto,
  isAssignmentEnforced,
  setAssignmentEnforced,
  assignChapter,
  assignmentRefusalFor,
  isAssignableUser,
  chapterHolderIds,
  setChapterAssignee,
  clearChapterAssignees,
  removeChapterAssignment,
  getChapterAssignments,
  getAllChapterAssignments,
  getBookAssignments,
  getEditorsForBook,
  editorsLimitedToBookAccess,

  // Auth integration
  upsertFromProvider,
  updateLastLogin,

  // Role helpers
  getEffectiveRole,
  getHeadEditorBooks,
  getBooksWorkedOn,
  ROLES,
  ROLE_HIERARCHY,

  // Test helpers
  _setTestDb,
};
