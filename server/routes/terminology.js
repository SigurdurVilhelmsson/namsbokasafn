/**
 * Terminology Routes — Multi-Subject Domain Model
 *
 * Handles terminology database operations:
 * - Search and lookup headwords with translations
 * - Create/update headwords and translations
 * - Approve/dispute translations
 * - Import from CSV/Excel
 * - Review board workflow
 */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');

const log = require('../lib/logger');
const { requireAuth } = require('../middleware/requireAuth');
const { createUpload } = require('../middleware/upload');
const { requireRole, ROLES } = require('../middleware/requireRole');
const { isBelowEditor, withoutKeys } = require('../lib/withoutPeople');

// Who proposed and who approved a translation, and a headword's discussion with its authors: left out of what
// a guest reads ([USER] 2026-11-14, answer 6). The glossary itself stays open to every sign-in.
const TERM_PEOPLE_KEYS = [
  'proposedBy',
  'proposedByName',
  'approvedBy',
  'approvedByName',
  'discussions',
];

/** A glossary answer as this reader gets it: whole for an editor and above, without the people for a guest. */
function forReader(req, payload) {
  return isBelowEditor(req.user) ? withoutKeys(payload, TERM_PEOPLE_KEYS) : payload;
}
const terminology = require('../services/terminologyService');
const binCredit = require('../public/js/bin-credit');
const { VALID_BOOKS } = require('../config');
const seed = require('../lib/arnastofnunSeed');
const termMining = require('../services/termMiningService');
const activityLog = require('../services/activityLog');

// Configure multer for file uploads
const upload = createUpload({
  storage: multer.memoryStorage(),
  fileSize: 5 * 1024 * 1024, // 5 MB; createUpload carries it on an over-size error
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.csv', '.xlsx', '.xls'];
    const ext = path.extname(file.originalname).toLowerCase();
    // The status makes the refusal a 400 with this message: without it, the app's error
    // handler answers a plain Error with a generic 500.
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(
        Object.assign(new Error('Only CSV and Excel files are allowed'), {
          status: 400,
          name: 'Invalid Upload',
        })
      );
    }
  },
});

// ============================================================================
// SEARCH AND LOOKUP
// ============================================================================

/**
 * The headwords a request for the list, or for the list's export, asks for. Both read their filters here and nowhere
 * else, so that the export holds the words of the list (§C313).
 */
function searchListed({ q, subject, bookSlug, status }, page) {
  return terminology.searchTerms(q, {
    subject: subject || terminology.getBookSearchSubjects(bookSlug),
    status,
    ...page,
  });
}

/**
 * GET /api/terminology
 * Search headwords with optional filters
 *
 * Query params:
 *   q: Search query (matches English or Icelandic)
 *   subject: Filter by subject domain (chemistry, biology, etc.)
 *   bookSlug: Search every subject the book's hints use (§C313); an explicit subject beats it
 *   status: Filter by translation status
 *   limit: Max results (default 50)
 *   offset: Pagination offset
 */
router.get('/', requireAuth, (req, res) => {
  const { limit, offset } = req.query;

  try {
    const result = searchListed(req.query, {
      limit: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200),
      offset: Math.max(parseInt(offset, 10) || 0, 0),
    });

    res.json(forReader(req, result));
  } catch (err) {
    log.error({ err }, 'Search terms error');
    res.status(500).json({ error: 'Failed to search terms', message: err.message });
  }
});

/**
 * GET /api/terminology/lookup
 * Fast lookup for editor popup
 *
 * Query params:
 *   q: Search query (required, min 2 chars)
 *   bookSlug: Book context for domain priority ranking
 */
router.get('/lookup', requireAuth, (req, res) => {
  const { q, bookSlug } = req.query;

  if (!q || q.length < 2) {
    return res.json({ terms: [] });
  }

  try {
    const terms = terminology.lookupTerm(q, bookSlug || null);
    res.json(forReader(req, { terms }));
  } catch (err) {
    log.error({ err }, 'Terminology lookup error');
    res.status(500).json({ error: 'Lookup failed', message: err.message });
  }
});

/**
 * GET /api/terminology/stats
 * Get terminology statistics
 *
 * Query params:
 *   subject: Filter stats by subject domain
 */
router.get('/stats', requireAuth, (req, res) => {
  try {
    const stats = terminology.getStats(req.query.subject || null);
    res.json(stats);
  } catch (err) {
    log.error({ err }, 'Terminology stats error');
    res.status(500).json({ error: 'Failed to get statistics', message: err.message });
  }
});

/**
 * GET /api/terminology/review-queue  (item 19 — translation-granular)
 * Query: status (comma-list, default proposed,disputed,needs_review),
 *        source, subject ('untagged' allowed), book, limit, offset.
 * Read = EDITOR; actions are HEAD_EDITOR (pinned RBAC asymmetry).
 */
router.get('/review-queue', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { status, source, subject, book, limit, offset } = req.query;

  const effLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const effOffset = Math.max(parseInt(offset, 10) || 0, 0);

  try {
    const statuses = status
      ? String(status)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const result = terminology.getTranslationReviewQueue({
      statuses,
      source: source || undefined,
      subject: subject || undefined,
      book: book || undefined,
      limit: effLimit,
      offset: effOffset,
    });

    res.json({ ...result, limit: effLimit, offset: effOffset });
  } catch (err) {
    log.error({ err }, 'Review queue error');
    const badRequest = err.message.includes('Invalid') || err.message.includes('must be');
    res.status(badRequest ? 400 : 500).json({
      error: 'Failed to get review queue',
      message: err.message,
    });
  }
});

/**
 * GET /api/terminology/review-queue/counts  (item 19)
 * Feeds the banner + queue chips; `subject` in the response is the resolved
 * effective subject for the client's tag-at-approval picker prefill.
 */
router.get('/review-queue/counts', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  try {
    const counts = terminology.getReviewQueueCounts({
      book: req.query.book || undefined,
      subject: req.query.subject || undefined,
    });
    res.json(counts);
  } catch (err) {
    log.error({ err }, 'Review queue counts error');
    res.status(500).json({ error: 'Failed to get review queue counts', message: err.message });
  }
});

/**
 * GET /api/terminology/subjects
 * Get available subjects and constants
 */
router.get('/subjects', requireAuth, (req, res) => {
  res.json({
    subjects: terminology.SUBJECTS,
    statuses: terminology.TERM_STATUSES,
    sources: terminology.TERM_SOURCES,
  });
});

// Keep old endpoint for backwards compatibility
router.get('/categories', requireAuth, (req, res) => {
  res.json({
    subjects: terminology.SUBJECTS,
    statuses: terminology.TERM_STATUSES,
    sources: terminology.TERM_SOURCES,
  });
});

// ============================================================================
// EXPORT (must be before /:id to avoid route shadowing)
// ============================================================================

/**
 * GET /api/terminology/export
 * Export the words of the list as JSON or CSV: all of them, however many
 *
 * Query params:
 *   q, subject, bookSlug, status: as for the list
 *   format: 'json' or 'csv' (default: json)
 */
router.get('/export', requireAuth, (req, res) => {
  const { format = 'json' } = req.query;

  try {
    const result = searchListed(req.query, { limit: null });

    const terms = forReader(req, result.terms);

    if (format === 'csv') {
      const header =
        'english,pos,definition_en,icelandic,definition_is,status,source,subjects,notes';
      const lines = [header];

      for (const hw of terms) {
        // The list shows a word without a translation too: one row, its Icelandic columns empty.
        for (const tr of hw.translations.length ? hw.translations : [{}]) {
          lines.push(
            [
              csvEscapeField(hw.english),
              csvEscapeField(hw.pos || ''),
              csvEscapeField(hw.definitionEn || ''),
              csvEscapeField(tr.icelandic),
              csvEscapeField(tr.definitionIs || ''),
              tr.status,
              tr.source,
              csvEscapeField((tr.subjects || []).join('; ')),
              csvEscapeField(tr.notes || ''),
            ].join(',')
          );
        }
      }

      const csv = lines.join('\n') + '\n';
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="glossary-export.csv"');
      return res.send(csv);
    }

    // JSON format. G1.16 ([USER] 2026-11-08): a file that carries BÍN forms carries BÍN's credit and
    // the statement of how the forms were modified. (The CSV carries no forms, so it needs none.)
    const carriesBinForms = terms.some((hw) =>
      (hw.translations || []).some((tr) => tr.inflections && tr.inflections.length)
    );
    res.json({
      generated: new Date().toISOString(),
      ...(carriesBinForms ? { binCredit: binCredit.OLD_MODEL } : {}),
      stats: {
        headwords: terms.length,
        translations: terms.reduce((n, hw) => n + (hw.translations || []).length, 0),
      },
      terms,
    });
  } catch (err) {
    log.error({ err }, 'Glossary export error');
    res.status(500).json({ error: 'Failed to export glossary', message: err.message });
  }
});

function csvEscapeField(str) {
  if (!str) return '';
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

/**
 * GET /added-terms/export?format=csv|json&subject=&book=
 * Árnastofnun submission seed: the project's approved, project-authored terms
 * not already in Íðorðabankinn, each classified new-translation | new-alternative
 * (item 21 PR-B). HEAD_EDITOR — relaying terms outward is a governance act.
 * MUST stay before the parametric /:id route (shadowing hazard).
 */
router.get('/added-terms/export', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  const { format = 'json', subject, book } = req.query;

  if (format !== 'csv' && format !== 'json') {
    return res
      .status(400)
      .json({ error: 'Invalid format', message: "format must be 'csv' or 'json'" });
  }
  if (subject && !terminology.SUBJECTS.includes(subject)) {
    return res
      .status(400)
      .json({ error: 'Invalid subject', message: `Unknown subject: ${subject}` });
  }

  try {
    const rows = terminology.getAddedTerms({ subject: subject || null, book: book || null });
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="arnastofnun-added-terms.csv"');
      return res.send(seed.serializeSeedCsv(rows));
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="arnastofnun-added-terms.json"');
    return res.send(seed.serializeSeedJson(rows, { date: new Date() }));
  } catch (err) {
    log.error({ err }, 'Added-terms export failed');
    return res.status(500).json({ error: 'Failed to export added terms', message: err.message });
  }
});

// ─── Term-decision mining (Unit 3.5, head-editor) ─────────────────────
// NOTE: these MUST be registered before the parametric `/:id` routes below,
// otherwise `/:id` captures `mined-candidates` as a headword id (→ 404) and
// the mining queue is unreachable. (Item L regression, 2026-06-23.)

/**
 * POST /mine  { book }
 * Mine the book's approved edits for recurring post-edit corrections.
 */
router.post('/mine', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  const book = req.body?.book;
  if (!book) return res.status(400).json({ error: 'book is required' });
  try {
    const result = termMining.mineBook(book);
    res.json({ book, ...result });
  } catch (err) {
    log.error({ err }, 'Term mining failed');
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /mined-candidates?book=&status=open
 * List mined term-decision candidates for review.
 */
router.get('/mined-candidates', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  const { book, status } = req.query;
  if (!book) return res.status(400).json({ error: 'book is required' });
  try {
    const candidates = termMining.listCandidates(book, status ? { status } : {});
    res.json({ book, candidates });
  } catch (err) {
    // Log server-side (parity with the sibling POST /mine handler). This catch
    // previously swallowed the error into the response body only, which made a
    // CI-only 500 here impossible to diagnose from server logs.
    log.error({ err, book }, 'listCandidates failed');
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /mined-candidates/:id/dismiss
 */
router.post(
  '/mined-candidates/:id/dismiss',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  (req, res) => {
    try {
      termMining.dismissCandidate(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

/**
 * POST /mined-candidates/:id/promote  { english, pos }
 * Promote to a *proposed* glossary term (head-editor supplies the EN headword).
 */
router.post(
  '/mined-candidates/:id/promote',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  (req, res) => {
    try {
      const result = termMining.promoteCandidate(
        parseInt(req.params.id, 10),
        { english: req.body?.english, pos: req.body?.pos },
        String(req.user.id),
        req.user.username
      );
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

// ============================================================================
// HEADWORD CRUD
// ============================================================================

/**
 * GET /api/terminology/:id
 * Get a single headword with all translations and discussions
 */
router.get('/:id', requireAuth, (req, res) => {
  const { id } = req.params;

  try {
    const term = terminology.getHeadword(parseInt(id, 10));

    if (!term) {
      return res.status(404).json({ error: 'Headword not found' });
    }

    if (isBelowEditor(req.user)) {
      // `discussionsWithheld` lets the page leave the discussion out instead of calling it empty.
      return res.json({ term: { ...forReader(req, term), discussionsWithheld: true } });
    }

    res.json({ term });
  } catch (err) {
    log.error({ err }, 'Get headword error');
    res.status(500).json({ error: 'Failed to get headword', message: err.message });
  }
});

/**
 * POST /api/terminology
 * Create a new headword with optional initial translation
 *
 * Body:
 *   english: English term (required)
 *   icelandic: Icelandic translation (optional — omit for placeholder)
 *   pos: Part of speech
 *   definitionEn: English definition
 *   definitionIs: Icelandic definition
 *   notes: Additional notes
 *   source: Term source
 *   subjects: Array of subject tags for the translation
 */
router.post('/', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { english, icelandic, pos, definitionEn, definitionIs, notes, source, subjects } = req.body;

  if (!english) {
    return res.status(400).json({
      error: 'Missing required fields',
      message: 'english is required',
    });
  }

  try {
    const term = terminology.createTerm(
      { english, icelandic, pos, definitionEn, definitionIs, notes, source, subjects },
      req.user.id,
      req.user.name
    );

    activityLog.log({
      type: 'create_term',
      userId: req.user.id,
      username: req.user.username,
      description: `Created headword: ${english}${icelandic ? ` → ${icelandic}` : ' (placeholder)'}`,
      metadata: { entityId: term.id, subjects },
    });

    res.status(201).json({ success: true, term });
  } catch (err) {
    log.error({ err }, 'Create headword error');
    res.status(err.message.includes('already exists') ? 409 : 500).json({
      error: 'Failed to create headword',
      message: err.message,
    });
  }
});

/**
 * PUT /api/terminology/:id
 * Update a headword's fields (english, pos, definitionEn)
 */
router.put('/:id', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { id } = req.params;

  try {
    const term = terminology.updateHeadword(parseInt(id, 10), req.body);

    activityLog.log({
      type: 'update_headword',
      userId: req.user.id,
      username: req.user.username,
      description: `Updated headword: ${term.english}`,
      metadata: { entityId: term.id, updates: Object.keys(req.body) },
    });

    res.json({ success: true, term });
  } catch (err) {
    log.error({ err }, 'Update headword error');
    res.status(err.message.includes('not found') ? 404 : 500).json({
      error: 'Failed to update headword',
      message: err.message,
    });
  }
});

/**
 * DELETE /api/terminology/:id
 * Delete a headword and all its translations (ADMIN only)
 */
router.delete('/:id', requireAuth, requireRole(ROLES.ADMIN), (req, res) => {
  const { id } = req.params;

  try {
    const result = terminology.deleteHeadword(parseInt(id, 10));

    if (result.success) {
      activityLog.log({
        type: 'delete_headword',
        userId: req.user.id,
        username: req.user.username,
        description: `Deleted headword ID ${id}`,
      });
    }

    res.json(result);
  } catch (err) {
    log.error({ err }, 'Delete headword error');
    res.status(500).json({ error: 'Failed to delete headword', message: err.message });
  }
});

// ============================================================================
// TRANSLATION CRUD
// ============================================================================

/**
 * POST /api/terminology/:headwordId/translations
 * Add a translation to a headword
 *
 * Body:
 *   icelandic: Icelandic translation (required)
 *   definitionIs: Icelandic definition
 *   inflections: Array of inflected forms
 *   notes: Notes
 *   source: Source
 *   subjects: Array of subject tags
 */
router.post('/:headwordId/translations', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { headwordId } = req.params;
  const { icelandic, definitionIs, inflections, notes, source, subjects } = req.body;

  if (!icelandic) {
    return res.status(400).json({
      error: 'Missing required fields',
      message: 'icelandic is required',
    });
  }

  try {
    const translation = terminology.addTranslation(
      parseInt(headwordId, 10),
      { icelandic, definitionIs, inflections, notes, source, subjects },
      req.user.id,
      req.user.name
    );

    activityLog.log({
      type: 'add_translation',
      userId: req.user.id,
      username: req.user.username,
      description: `Added translation: ${icelandic} (headword #${headwordId})`,
      metadata: { headwordId: parseInt(headwordId, 10), translationId: translation.id, subjects },
    });

    res.status(201).json({ success: true, translation });
  } catch (err) {
    log.error({ err }, 'Add translation error');
    res.status(err.message.includes('not found') ? 404 : 500).json({
      error: 'Failed to add translation',
      message: err.message,
    });
  }
});

/**
 * PUT /api/terminology/translations/:id
 * Correct a translation in place: its proposer until it is approved, or a head editor or admin while it is
 * not approved. An approved translation is never corrected in place (409 APPROVED_NOT_EDITABLE); someone
 * else's is refused to an editor (403 NOT_YOUR_TRANSLATION). The rule is terminologyService.correctTranslation.
 */
router.put('/translations/:id', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { id } = req.params;

  try {
    const translation = terminology.correctTranslation(parseInt(id, 10), req.body, req.user);

    activityLog.log({
      type: 'update_translation',
      userId: req.user.id,
      username: req.user.username,
      description: `Updated translation #${id}`,
      metadata: { translationId: parseInt(id, 10), updates: Object.keys(req.body) },
    });

    res.json({ success: true, translation });
  } catch (err) {
    if (err.code === 'APPROVED_NOT_EDITABLE' || err.code === 'NOT_YOUR_TRANSLATION') {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    log.error({ err }, 'Update translation error');
    res.status(err.message.includes('not found') ? 404 : 500).json({
      error: 'Failed to update translation',
      message: err.message,
    });
  }
});

/**
 * DELETE /api/terminology/translations/:id
 * Delete a single translation (ADMIN only)
 */
router.delete('/translations/:id', requireAuth, requireRole(ROLES.ADMIN), (req, res) => {
  const { id } = req.params;

  try {
    const result = terminology.deleteTranslation(parseInt(id, 10));

    if (result.success) {
      activityLog.log({
        type: 'delete_translation',
        userId: req.user.id,
        username: req.user.username,
        description: `Deleted translation #${id}`,
      });
    }

    res.json(result);
  } catch (err) {
    log.error({ err }, 'Delete translation error');
    res.status(500).json({ error: 'Failed to delete translation', message: err.message });
  }
});

// ============================================================================
// WORKFLOW (APPROVE/DISPUTE on translations)
// ============================================================================

/**
 * POST /api/terminology/translations/batch-approve  (item 19)
 * Body: { ids: number[], subjects?: string[] }.
 * All-or-nothing; batch subjects tag ONLY currently-untagged rows.
 */
router.post(
  '/translations/batch-approve',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  (req, res) => {
    const { ids, subjects } = req.body || {};

    try {
      const result = terminology.batchApproveTranslations(
        ids,
        req.user.id,
        req.user.name,
        subjects !== undefined ? { subjects } : {}
      );

      activityLog.log({
        type: 'batch_approve_translations',
        userId: req.user.id,
        username: req.user.username,
        description: `Batch-approved ${result.approved} translations (${result.tagged} tagged)`,
        metadata: { ids, subjects: subjects || null, ...result },
      });

      res.json({ success: true, ...result });
    } catch (err) {
      log.error({ err }, 'Batch approve error');
      const badRequest =
        err.message.includes('must be') ||
        err.message.includes('Invalid') ||
        err.message.includes('Too many');
      res
        .status(err.message.includes('not found') ? 404 : badRequest ? 400 : 500)
        .json({ error: 'Failed to batch-approve translations', message: err.message });
    }
  }
);

/**
 * POST /api/terminology/translations/:id/reject  (item 19)
 * Body: { reason?: string } (≤500 chars). Terminal-but-reversible.
 */
router.post('/translations/:id/reject', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  const { id } = req.params;
  const { reason } = req.body || {};

  try {
    const term = terminology.rejectTranslation(
      parseInt(id, 10),
      req.user.id,
      req.user.name,
      typeof reason === 'string' ? reason : ''
    );

    activityLog.log({
      type: 'reject_translation',
      userId: req.user.id,
      username: req.user.username,
      description: `Rejected translation #${id} for "${term.english}"`,
      metadata: { headwordId: term.id, translationId: parseInt(id, 10) },
    });

    res.json({ success: true, term });
  } catch (err) {
    log.error({ err }, 'Reject translation error');
    const badRequest = err.message.includes('must be');
    res
      .status(err.message.includes('not found') ? 404 : badRequest ? 400 : 500)
      .json({ error: 'Failed to reject translation', message: err.message });
  }
});

/**
 * POST /api/terminology/translations/:id/approve
 * Approve a translation (HEAD_EDITOR+)
 */
router.post(
  '/translations/:id/approve',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  (req, res) => {
    const { id } = req.params;

    try {
      const options =
        req.body && req.body.subjects !== undefined ? { subjects: req.body.subjects } : {};
      const term = terminology.approveTranslation(
        parseInt(id, 10),
        req.user.id,
        req.user.name,
        options
      );

      activityLog.log({
        type: 'approve_translation',
        userId: req.user.id,
        username: req.user.username,
        description: `Approved translation #${id} for "${term.english}"`,
        metadata: { headwordId: term.id, translationId: parseInt(id, 10) },
      });

      res.json({ success: true, term });
    } catch (err) {
      log.error({ err }, 'Approve translation error');
      const badRequest = err.message.includes('Invalid') || err.message.includes('must be');
      res
        .status(err.message.includes('not found') ? 404 : badRequest ? 400 : 500)
        .json({ error: 'Failed to approve translation', message: err.message });
    }
  }
);

/**
 * POST /api/terminology/translations/:id/dispute
 * Dispute a translation (escalate to review board)
 *
 * Body:
 *   comment: Reason for dispute (required)
 *   proposedTranslation: Alternative suggestion (optional)
 */
router.post('/translations/:id/dispute', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { id } = req.params;
  const { comment, proposedTranslation } = req.body;

  if (!comment) {
    return res.status(400).json({
      error: 'Missing comment',
      message: 'A comment explaining the dispute is required',
    });
  }

  try {
    const term = terminology.disputeTranslation(
      parseInt(id, 10),
      comment,
      req.user.id,
      req.user.name,
      proposedTranslation
    );

    activityLog.log({
      type: 'dispute_translation',
      userId: req.user.id,
      username: req.user.username,
      description: `Disputed translation #${id} — ${comment}`,
      metadata: { headwordId: term.id, translationId: parseInt(id, 10) },
    });

    res.json({ success: true, term });
  } catch (err) {
    log.error({ err }, 'Dispute translation error');
    res.status(err.message.includes('not found') ? 404 : 500).json({
      error: 'Failed to dispute translation',
      message: err.message,
    });
  }
});

/**
 * POST /api/terminology/:id/discuss
 * Add a discussion comment to a headword
 *
 * Body:
 *   comment: Comment text (required)
 *   proposedTranslation: Alternative suggestion (optional)
 */
router.post('/:id/discuss', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { id } = req.params;
  const { comment, proposedTranslation } = req.body;

  if (!comment) {
    return res.status(400).json({
      error: 'Missing comment',
      message: 'Comment text is required',
    });
  }

  try {
    const discussion = terminology.addDiscussion(
      parseInt(id, 10),
      comment,
      req.user.id,
      req.user.name,
      proposedTranslation
    );

    res.json({ success: true, discussion });
  } catch (err) {
    log.error({ err }, 'Add discussion error');
    res.status(err.message.includes('not found') ? 404 : 500).json({
      error: 'Failed to add discussion',
      message: err.message,
    });
  }
});

// ============================================================================
// IMPORT
// ============================================================================

const INVALID_BOOK = {
  error: 'Invalid book',
  message: 'The book is not one of the registered books.',
};

/**
 * A 400 body when `err` is the CSV parser refusing the upload, else null.
 *
 * A file the parser cannot read is the uploader's to fix, so it is a 400 that repeats the
 * parser's reason, not a 500 (whose message the error handler withholds). Decided by the
 * parser's error class: its codes do not share a prefix (INVALID_OPENING_QUOTE has no CSV_).
 */
function invalidCsv(err) {
  let CsvError;
  try {
    ({ CsvError } = require('csv-parse/sync'));
  } catch {
    return null;
  }
  if (!(err instanceof CsvError)) return null;
  return { error: 'Invalid CSV', message: `The file could not be read as CSV: ${err.message}` };
}

const INVALID_SUBJECTS = {
  error: 'Invalid subjects',
  message: 'Send subjects once, as one comma-separated value.',
};

/**
 * The subject tags an upload's new translations get, from its query.
 *
 * The import page sends the book it imports for as `bookSlug`; that book's subject tags the
 * terms, as the glossary import always did. An explicit `subjects` list (API callers) still
 * decides. A `bookSlug` that names no registered book is refused rather than imported untagged,
 * and so is a repeated `subjects` key, which reaches here as a list rather than the one value.
 *
 * @param {object} query - req.query
 * @returns {{ subjects: string[] } | { refusal: { error: string, message: string } }}
 */
function importSubjects({ subjects, bookSlug }) {
  if (bookSlug !== undefined && !VALID_BOOKS.includes(bookSlug)) return { refusal: INVALID_BOOK };
  if (subjects !== undefined && typeof subjects !== 'string') return { refusal: INVALID_SUBJECTS };
  if (typeof subjects === 'string' && subjects.trim() !== '') {
    return { subjects: subjects.split(',').map((s) => s.trim()) };
  }
  const subject = bookSlug ? terminology.getBookSubject(bookSlug) : null;
  return { subjects: subject ? [subject] : [] };
}

/**
 * POST /api/terminology/import/csv
 * Import terms from CSV file
 *
 * Query params:
 *   bookSlug: The registered book the terms are for; its subject tags them (the page sends it)
 *   subjects: Comma-separated subject tags (e.g., "chemistry,physics"); decides over bookSlug
 *   overwrite: Whether to overwrite existing non-approved terms
 */
router.post(
  '/import/csv',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  upload.single('file'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { overwrite, bookSlug } = req.query;
    const scope = importSubjects(req.query);
    if (scope.refusal) return res.status(400).json(scope.refusal);
    const { subjects } = scope;

    // importFromCSV reads a file (the existing-glossary route passes one from books/), so the
    // upload is written to a fresh directory only this process can name, and removed whatever
    // the import does. A fixed name in /tmp could be guessed, and was left behind on a throw.
    let tempDir;
    try {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminology-import-'));
      const tempPath = path.join(tempDir, 'upload.csv');
      fs.writeFileSync(tempPath, req.file.buffer);

      const result = terminology.importFromCSV(tempPath, req.user.id, req.user.name, {
        subjects,
        overwrite: overwrite === 'true',
      });

      activityLog.log({
        type: 'import_terminology_csv',
        userId: req.user.id,
        username: req.user.username,
        description: `Imported ${result.added} terms from CSV`,
        metadata: { bookSlug, subjects, ...result },
      });

      res.json(result);
    } catch (err) {
      const refusal = invalidCsv(err);
      if (refusal) return res.status(400).json(refusal);
      log.error({ err }, 'CSV import error');
      res.status(500).json({ error: 'Failed to import CSV', message: err.message });
    } finally {
      if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
);

/**
 * POST /api/terminology/import/glossary
 * Import glossary terms with definition merging and placeholder support.
 *
 * Query params:
 *   bookSlug: Book slug (required — determines subject tags)
 */
router.post(
  '/import/glossary',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  upload.single('file'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { bookSlug } = req.query;
    if (!bookSlug) {
      return res.status(400).json({ error: 'bookSlug is required' });
    }
    if (!VALID_BOOKS.includes(bookSlug)) return res.status(400).json(INVALID_BOOK);

    const bookSubject = terminology.getBookSubject(bookSlug);
    const subjects = bookSubject ? [bookSubject] : [];

    let csvParseSync;
    try {
      csvParseSync = require('csv-parse/sync').parse;
    } catch {
      return res.status(500).json({ error: 'csv-parse package not installed' });
    }

    try {
      const content = req.file.buffer.toString('utf8');
      const records = csvParseSync(content, { columns: true, skip_empty_lines: true, trim: true });

      const terms = records.map((r) => ({
        english: r.english || r.English || r.en,
        icelandic: r.icelandic || r.Icelandic || r.is || '',
        notes: r.notes || r.Notes || null,
        definition_en: r.definition_en || r.Definition_EN || null,
        definition_is: r.definition_is || r.Definition_IS || null,
      }));

      const result = terminology.importGlossaryTerms(terms, req.user.id, req.user.name, {
        subjects,
        source: 'openstax-glossary',
      });

      activityLog.log({
        type: 'import_terminology_glossary',
        userId: req.user.id,
        username: req.user.username,
        description: `Glossary import: ${result.added} added, ${result.enriched} enriched`,
        metadata: result,
      });

      res.json(result);
    } catch (err) {
      const refusal = invalidCsv(err);
      if (refusal) return res.status(400).json(refusal);
      log.error({ err }, 'Glossary import error');
      res.status(500).json({ error: 'Failed to import glossary', message: err.message });
    }
  }
);

/**
 * POST /api/terminology/import/excel
 * Import terms from Excel file
 *
 * Query params: bookSlug and subjects, as for /import/csv; sheetName picks a sheet.
 */
router.post(
  '/import/excel',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { sheetName, bookSlug } = req.query;
    const scope = importSubjects(req.query);
    if (scope.refusal) return res.status(400).json(scope.refusal);
    const { subjects } = scope;

    try {
      const result = await terminology.importFromExcel(
        req.file.buffer,
        req.user.id,
        req.user.name,
        { subjects, sheetName }
      );

      activityLog.log({
        type: 'import_terminology_excel',
        userId: req.user.id,
        username: req.user.username,
        description: `Imported ${result.added} terms from Excel`,
        metadata: { bookSlug, subjects, ...result },
      });

      res.json(result);
    } catch (err) {
      if (err instanceof terminology.InvalidUploadError) {
        return res.status(400).json({ error: 'Invalid Excel file', message: err.message });
      }
      log.error({ err }, 'Excel import error');
      res.status(500).json({ error: 'Failed to import Excel', message: err.message });
    }
  }
);

/**
 * POST /api/terminology/import/key-terms
 * Extract terms from key-terms markdown files
 *
 * Body:
 *   bookSlug: Book slug (required)
 *   chapterNum: Chapter number (optional)
 */
router.post('/import/key-terms', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  const { bookSlug, chapterNum } = req.body;

  if (!bookSlug) {
    return res.status(400).json({ error: 'Missing bookSlug' });
  }
  // The importer throws "Book not found" for an unregistered book, which reached the client as a
  // 500; the request is what is wrong, so it is the 400 the other imports give.
  if (!VALID_BOOKS.includes(bookSlug)) return res.status(400).json(INVALID_BOOK);

  try {
    const result = terminology.importFromKeyTerms(
      bookSlug,
      chapterNum ? parseInt(chapterNum, 10) : null,
      req.user.id,
      req.user.name
    );

    activityLog.log({
      type: 'import_terminology_keyterms',
      userId: req.user.id,
      username: req.user.username,
      description: `Imported ${result.added} key terms from ${bookSlug}`,
      metadata: { bookSlug, chapterNum, ...result },
    });

    res.json(result);
  } catch (err) {
    log.error({ err }, 'Key-terms import error');
    res.status(500).json({ error: 'Failed to import key terms', message: err.message });
  }
});

/**
 * POST /api/terminology/import/existing-glossary
 * Import the existing terminology-en-is.csv from the books directory
 */
router.post(
  '/import/existing-glossary',
  requireAuth,
  requireRole(ROLES.HEAD_EDITOR),
  (req, res) => {
    const { bookSlug } = req.body;

    if (!bookSlug) {
      return res.status(400).json({ error: 'Missing bookSlug' });
    }
    // Before the path is built from it: a slug holding `..` would reach any
    // terminology-en-is.csv on the machine.
    if (!VALID_BOOKS.includes(bookSlug)) return res.status(400).json(INVALID_BOOK);

    const glossaryPath = path.join(
      __dirname,
      '..',
      '..',
      'books',
      bookSlug,
      'glossary',
      'terminology-en-is.csv'
    );

    if (!fs.existsSync(glossaryPath)) {
      return res.status(404).json({
        error: 'Glossary not found',
        message: `No glossary found for book '${bookSlug}'`,
      });
    }

    const bookSubject = terminology.getBookSubject(bookSlug);
    const subjects = bookSubject ? [bookSubject] : [];

    try {
      const result = terminology.importFromCSV(glossaryPath, req.user.id, req.user.name, {
        subjects,
        overwrite: false,
      });

      activityLog.log({
        type: 'import_terminology_glossary',
        userId: req.user.id,
        username: req.user.username,
        description: `Imported ${result.added} terms from ${bookSlug} glossary`,
        metadata: { bookSlug, ...result },
      });

      res.json(result);
    } catch (err) {
      log.error({ err }, 'Glossary import error');
      res.status(500).json({ error: 'Failed to import glossary', message: err.message });
    }
  }
);

module.exports = router;
