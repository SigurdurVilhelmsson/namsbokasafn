/**
 * Status Routes
 *
 * Provides pipeline status information for books and chapters.
 *
 * Book parameter: :book (Icelandic slug, e.g., 'efnafraedi')
 *
 * Endpoints:
 *   GET /api/status/dashboard          Get unified dashboard data (Mission Control)
 *   GET /api/status/:book              Get aggregated status for a book
 *   GET /api/status/:book/:chapter     Get status for a specific chapter
 *   GET /api/status/:book/summary      Get summary statistics
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const log = require('../lib/logger');
const activityLog = require('../services/activityLog');
const { readableLogBooks, refuseOtherBook, headedBooks } = require('../lib/activityScope');
const { byName } = require('../lib/personOrder');
const { teamMetricsFrom } = require('../lib/teamMetrics');
const segmentEditorService = require('../services/segmentEditorService');
const dashboardReadModel = require('../services/dashboardReadModel');
const { requireAuth } = require('../middleware/requireAuth');
const { requireAdmin, requireRole, ROLES } = require('../middleware/requireRole');
const {
  extractBaseSectionId,
  sectionHasAnyFile,
  getUniqueSections,
} = require('../services/splitFileUtils');
const { VALID_BOOKS } = require('../config');
const userService = require('../services/userService');
const {
  PIPELINE_STAGE_NAMES: PIPELINE_STAGES,
  PUBLICATION_TRACKS,
  STAGES_NOT_PERFORMED_BY_SERVER,
} = require('../constants');
const pipelineStatusService = require('../services/pipelineStatusService');
// Through the module, not destructured, so a test can make it fail.
const bookDataLoader = require('../services/bookDataLoader');
const { unitName, unitLabel, chapterName } = require('../lib/unitName');
const segmentParser = require('../services/segmentParser');
const chapterLabel = require('../lib/chapterLabel');

// Project root
const PROJECT_ROOT = path.join(__dirname, '..', '..');

// The activity types the velocity figures count as work done (the dashboard's and the analytics').
const VELOCITY_TYPES = ['review_approved', 'segment_edit_approved', 'segment_edits_applied'];
const DAY_MS = 24 * 3600 * 1000;

/** A time as activity_log.created_at holds it: SQLite UTC "YYYY-MM-DD HH:MM:SS". */
function sqlUtc(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Read chapter status from the authoritative DB source via pipelineStatusService.
 * Returns data in the same shape as status.json: { status: { stage: { complete: bool } } }
 * so that formatChapterStatus() works unchanged.
 *
 * Falls back to status.json on DB error (e.g. table not yet created).
 */
function getStatusDataFromDb(bookSlug, chapterNum) {
  try {
    const { stages, publication } = pipelineStatusService.getChapterStage(bookSlug, chapterNum);

    const statusObj = {};
    for (const stage of PIPELINE_STAGES) {
      if (stage === 'publication') continue;
      statusObj[stage] = { complete: stages[stage] === 'complete' };
    }

    statusObj.publication = {};
    for (const track of PUBLICATION_TRACKS) {
      statusObj.publication[track] = { complete: publication[track] === 'complete' };
    }

    // Read status.json for non-pipeline metadata (title, sections, etc.)
    const chDir = chapterNum === -1 ? 'appendices' : `ch${String(chapterNum).padStart(2, '0')}`;
    const statusPath = path.join(PROJECT_ROOT, 'books', bookSlug, 'chapters', chDir, 'status.json');
    let metadata = {};
    try {
      metadata = JSON.parse(fs.readFileSync(statusPath, 'utf-8'));
    } catch {
      // No status.json — that's fine, we have DB data
    }

    return {
      title: metadata.title || metadata.titleIs || metadata.titleEn || null,
      status: statusObj,
    };
  } catch (err) {
    log.warn(
      { err, bookSlug, chapterNum },
      'Pipeline status DB read failed; serving cached status.json'
    );
    // Fallback: read status.json directly if DB is unavailable
    const chDir = chapterNum === -1 ? 'appendices' : `ch${String(chapterNum).padStart(2, '0')}`;
    const statusPath = path.join(PROJECT_ROOT, 'books', bookSlug, 'chapters', chDir, 'status.json');
    return JSON.parse(fs.readFileSync(statusPath, 'utf-8'));
  }
}

// Validate :book param on all routes that use it
router.param('book', (req, res, next, book) => {
  if (!VALID_BOOKS.includes(book)) {
    return res.status(400).json({
      error: 'Invalid book',
      message: `Book must be one of: ${VALID_BOOKS.join(', ')}`,
    });
  }
  next();
});

// Status symbols for display
const STATUS_SYMBOLS = {
  complete: '\u2705', // ✅
  'in-progress': '\ud83d\udd04', // 🔄
  pending: '\u23f3', // ⏳
  'not-started': '\u25cb', // ○
  blocked: '\u274c', // ❌
};

// ============================================================================
// DASHBOARD (Mission Control)
// ============================================================================

/**
 * GET /api/status/dashboard
 * Get unified dashboard data for admin overview
 * Returns: needsAttention, teamActivity (24h), chapterMatrix, metrics,
 *          workload, readyForAssignment, globalPendingCount
 */
// Head editors and admins only: the payload names each editor with their workload and notes, and
// Heim shows it to those two roles alone. A sign-in with no account row is a viewer (CLAUDE.md § Auth),
// so a route that asks only for a sign-in is open to everyone in the school tenant.
router.get('/dashboard', requireAuth, requireRole(ROLES.HEAD_EDITOR), async (req, res) => {
  try {
    const dashboard = {
      needsAttention: {
        pendingReviews: 0,
        blockedIssues: 0,
        unassignedWork: 0,
        items: [],
      },
      teamActivity: [],
      chapterMatrix: {},
      metrics: {
        velocity: null,
        projection: null,
        milestones: [],
      },
      workload: [],
      readyForAssignment: [],
      globalPendingCount: 0,
    };

    // Get all books
    for (const book of VALID_BOOKS) {
      const bookPath = path.join(PROJECT_ROOT, 'books', book);
      const chaptersPath = path.join(bookPath, 'chapters');

      if (!fs.existsSync(chaptersPath)) continue;

      const chapterDirs = fs
        .readdirSync(chaptersPath)
        .filter((d) => chapterLabel.chapterFromDir(d) !== null)
        .sort((a, b) =>
          chapterLabel.compareChapters(
            chapterLabel.chapterFromDir(a),
            chapterLabel.chapterFromDir(b)
          )
        );

      dashboard.chapterMatrix[book] = {
        totalChapters: chapterDirs.length,
        chapters: [],
      };

      // Load chapter assignments for this book to check unassigned status
      const assignmentMap = {};
      try {
        const assignments = userService.getBookAssignments(book);
        for (const a of assignments) {
          assignmentMap[a.chapter] = a;
        }
      } catch (err) {
        // Assignment data unavailable — treat all as unassigned
        log.error({ err, book }, 'Failed to load chapter assignments for dashboard');
      }

      for (const chapterDir of chapterDirs) {
        const chapterNum = chapterLabel.chapterFromDir(chapterDir);

        const chapterData = {
          chapter: chapterNum,
          stages: {},
          progress: 0,
          assignment: assignmentMap[chapterNum] || null,
        };

        try {
          const statusData = getStatusDataFromDb(book, chapterNum);
          const formatted = formatChapterStatus(statusData);
          chapterData.title = statusData.title;
          chapterData.progress = formatted.progress;
          chapterData.nextStage = formatted.nextStage;

          // Build stage map for matrix
          for (const stage of formatted.stages) {
            chapterData.stages[stage.stage] = stage.status;
          }

          // Check for unassigned in-progress work
          if (formatted.nextStage && !chapterData.assignment) {
            dashboard.needsAttention.unassignedWork++;
            dashboard.needsAttention.items.push({
              type: 'unassigned',
              book,
              chapter: chapterNum,
              stage: formatted.nextStage,
              message: `Kafli ${chapterNum} í vinnslu án úthlutunar`,
            });
          }
        } catch (err) {
          chapterData.error = err.message;
        }

        dashboard.chapterMatrix[book].chapters.push(chapterData);
      }
    }

    // Get recent team activity (last 24 hours), held to the books this reader works on (lib/activityScope:
    // an admin sees every book's).
    try {
      const result = activityLog.search({
        books: readableLogBooks(req.user),
        limit: 20,
        offset: 0,
      });

      dashboard.teamActivity = result.activities.map((activity) => ({
        ...activity,
        timeAgo: formatTimeAgo(activity.createdAt),
        icon: getActivityIcon(activity.type),
        color: getActivityColor(activity.type),
      }));
    } catch (err) {
      log.error({ err }, 'Failed to get team activity');
    }

    // Calculate velocity metrics
    try {
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);

      // Count completed actions in last 7 days (includes segment editor activity). Read by time, not by page
      // (register §C274): search() caps a page at 200 rows, so each type counted at most its newest 200. The read
      // takes a day more than the 7 days; the date cut below stays the exact rule.
      const completedThisWeek = activityLog
        .rowsSince({
          books: readableLogBooks(req.user),
          sinceSql: sqlUtc(new Date(weekAgo.getTime() - DAY_MS)),
          types: VELOCITY_TYPES,
        })
        .filter((a) => new Date(a.createdAt) >= weekAgo).length;

      dashboard.metrics.velocity = {
        sectionsPerWeek: completedThisWeek,
        description: `${completedThisWeek} hlutar kláraðir síðustu 7 daga`,
      };

      // Milestone tracking for pilot (Chapters 1-4)
      let pilotComplete = 0;
      const pilotTotal = 4;
      const dashPilotBook = VALID_BOOKS[0];

      if (dashPilotBook && dashboard.chapterMatrix[dashPilotBook]) {
        const pilotChapters = dashboard.chapterMatrix[dashPilotBook].chapters.slice(0, 4);
        pilotComplete = pilotChapters.filter((ch) => ch.progress === 100).length;
      }

      dashboard.metrics.milestones = [
        {
          name: 'Kaflar 1-4 fyrir tilraunakennslu',
          complete: pilotComplete,
          total: pilotTotal,
          percentage: Math.round((pilotComplete / pilotTotal) * 100),
        },
      ];
    } catch (err) {
      log.error({ err }, 'Failed to calculate metrics');
    }

    // Pending edits — counts segment_edits.status='pending' directly so an
    // editor's saved edit is visible without a module_reviews wrapper
    // (audit F2). Items list shows the oldest 5 pending edits.
    try {
      dashboard.needsAttention.pendingReviews = dashboardReadModel.getAdminHeadlineCount();

      const pendingEdits = dashboardReadModel.getGlobalPendingEdits({ limit: 5 });
      for (const edit of pendingEdits) {
        dashboard.needsAttention.items.push({
          type: 'review',
          book: edit.book,
          chapter: edit.chapter,
          section: edit.module_id,
          submittedBy: edit.editor_username,
          message: `Bíður yfirlestrar: ${edit.module_id} / ${edit.segment_id}`,
        });
      }
    } catch (err) {
      log.error({ err }, 'Failed to get pending edits');
    }

    // Get edits marked for discussion (replaces blocked issues)
    try {
      // The stat is a real COUNT; the items list below is a deliberate page of
      // 5. Deriving the count from the paged list saturated it (C10-R4).
      dashboard.needsAttention.blockedIssues = segmentEditorService.countDiscussEdits();

      for (const edit of segmentEditorService.getDiscussEdits(5)) {
        dashboard.needsAttention.items.push({
          type: 'blocked',
          description: edit.editor_note || `${edit.segment_id} til umræðu`,
          book: edit.book,
          chapter: edit.chapter,
          message: `Til umræðu: ${edit.module_id}:${edit.segment_id}`,
        });
      }
    } catch (err) {
      log.error({ err }, 'Failed to get discuss edits');
    }

    // Add global segment edit statistics
    try {
      dashboard.segmentEditStats = segmentEditorService.getGlobalEditStats();
    } catch (err) {
      log.error({ err }, 'Failed to get segment edit stats');
    }

    // Populate fields previously advertised but never returned (audit F3).
    // The headline counter (audit F2) reads segment_edits directly so a
    // saved edit is visible to admins without a module_reviews wrapper.
    try {
      dashboard.globalPendingCount = dashboardReadModel.getAdminHeadlineCount();
      // A per-person figure: the books the reader heads, listed by name (SD7, 2026-11-21 answers 2–3).
      dashboard.workload = dashboardReadModel.getEditorWorkload({
        days: 7,
        books: headedBooks(req.user),
      });
      dashboard.readyForAssignment = dashboardReadModel.getReadyToApply();
    } catch (err) {
      log.error({ err }, 'Failed to populate read-model fields');
    }

    res.json(dashboard);
  } catch (err) {
    log.error({ err }, 'Dashboard error');
    res.status(500).json({
      error: 'Failed to get dashboard',
      message: err.message,
    });
  }
});

// ============================================================================
// ACTIVITY TIMELINE (must be before /:book to avoid route conflicts)
// ============================================================================

/**
 * GET /api/status/activity/timeline
 * Get activity timeline with optional filters
 */
// Editors and above: each row says who did what and when. And only for the books the reader works on
// (lib/activityScope): a named book that is not theirs is refused, and with no book named the rows are held
// to their books, `?user=` included.
router.get('/activity/timeline', requireAuth, requireRole(ROLES.EDITOR), (req, res) => {
  const { book, type, user, limit = 50, offset = 0 } = req.query;

  const readable = readableLogBooks(req.user);
  if (book && readable !== null && !readable.includes(book)) {
    return refuseOtherBook(res, book);
  }

  try {
    const result = activityLog.search({
      book: book || null,
      books: book ? null : readable,
      type: type || null,
      userId: user || null,
      limit: Math.min(parseInt(limit, 10) || 50, 200),
      offset: parseInt(offset, 10) || 0,
    });

    // Format activities for display
    const formattedActivities = result.activities.map((activity) => ({
      ...activity,
      timeAgo: formatTimeAgo(activity.createdAt),
      icon: getActivityIcon(activity.type),
      color: getActivityColor(activity.type),
    }));

    res.json({
      activities: formattedActivities,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      hasMore: result.offset + result.activities.length < result.total,
    });
  } catch (err) {
    log.error({ err }, 'Activity timeline error');
    res.status(500).json({
      error: 'Failed to get activity timeline',
      message: err.message,
    });
  }
});

/**
 * GET /api/status/activity/types
 * Get available activity types for filtering
 */
router.get('/activity/types', requireAuth, (req, res) => {
  res.json({
    types: Object.entries(activityLog.ACTIVITY_TYPES).map(([key, value]) => ({
      key,
      value,
      label: formatActivityType(value),
    })),
  });
});

// ============================================================================
// ANALYTICS
// ============================================================================

/**
 * GET /api/status/analytics
 * Get detailed analytics for the project
 *
 * Returns:
 *   - velocity: Sections completed per period
 *   - burndown: Work remaining over time
 *   - projections: Estimated completion dates
 *   - teamMetrics: Per-user productivity
 *   - stageMetrics: Completion rates per stage
 */
// Head editors and admins only: teamMetrics is per-person productivity.
router.get('/analytics', requireAuth, requireRole(ROLES.HEAD_EDITOR), async (req, res) => {
  try {
    const analytics = {
      generatedAt: new Date().toISOString(),
      velocity: {},
      burndown: {},
      projections: {},
      teamMetrics: [],
      stageMetrics: [],
      weeklyProgress: [],
    };

    // Calculate velocity over different periods
    const periods = [
      { name: 'last7days', days: 7, label: 'Síðustu 7 dagar' },
      { name: 'last14days', days: 14, label: 'Síðustu 14 dagar' },
      { name: 'last30days', days: 30, label: 'Síðustu 30 dagar' },
    ];

    // One read by time for every period (register §C274): search() caps a page at 200 rows, so each type counted
    // at most its newest 200 whatever the period held. The read takes a day more than the longest period; each
    // period's date cut below stays the exact rule.
    const longestPeriodDays = Math.max(...periods.map((p) => p.days));
    const velocityRows = activityLog.rowsSince({
      books: readableLogBooks(req.user),
      sinceSql: sqlUtc(new Date(Date.now() - (longestPeriodDays + 1) * DAY_MS)),
      types: VELOCITY_TYPES,
    });

    for (const period of periods) {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - period.days);

      const completedInPeriod = velocityRows.filter(
        (a) => new Date(a.createdAt) >= startDate
      ).length;

      const avgPerDay = (completedInPeriod / period.days).toFixed(2);

      analytics.velocity[period.name] = {
        label: period.label,
        total: completedInPeriod,
        averagePerDay: parseFloat(avgPerDay),
        averagePerWeek: parseFloat((avgPerDay * 7).toFixed(2)),
      };
    }

    // Calculate burndown data (work remaining)
    let totalSections = 0;
    let completedSections = 0;
    let inProgressSections = 0;

    for (const book of VALID_BOOKS) {
      const bookPath = path.join(PROJECT_ROOT, 'books', book);
      const chaptersPath = path.join(bookPath, 'chapters');

      if (!fs.existsSync(chaptersPath)) continue;

      const chapterDirs = fs
        .readdirSync(chaptersPath)
        .filter((d) => chapterLabel.chapterFromDir(d) !== null);

      for (const chapterDir of chapterDirs) {
        // Count sections in this chapter
        const faithfulPath = path.join(bookPath, '03-faithful-translation', chapterDir);
        const mtOutputPath = path.join(bookPath, '02-mt-output', chapterDir);

        // Estimate sections based on files (normalize split files to base sections)
        if (fs.existsSync(faithfulPath)) {
          try {
            const faithfulFiles = fs.readdirSync(faithfulPath).filter((f) => f.endsWith('.is.md'));
            const uniqueFaithfulSections = getUniqueSections(faithfulFiles);
            completedSections += uniqueFaithfulSections.length;
            totalSections += uniqueFaithfulSections.length;
          } catch {
            /* ignore */
          }
        }

        if (fs.existsSync(mtOutputPath)) {
          try {
            const mtFiles = fs.readdirSync(mtOutputPath).filter((f) => f.endsWith('.is.md'));
            const uniqueMtSections = getUniqueSections(mtFiles);
            // Add sections that are in MT output but not in faithful
            const faithfulCount = fs.existsSync(faithfulPath)
              ? getUniqueSections(fs.readdirSync(faithfulPath).filter((f) => f.endsWith('.is.md')))
                  .length
              : 0;
            const mtOnlyCount = Math.max(0, uniqueMtSections.length - faithfulCount);
            inProgressSections += mtOnlyCount;
            totalSections += mtOnlyCount;
          } catch {
            /* ignore */
          }
        }
      }
    }

    analytics.burndown = {
      totalSections,
      completedSections,
      inProgressSections,
      remainingSections: totalSections - completedSections,
      percentComplete:
        totalSections > 0 ? Math.round((completedSections / totalSections) * 100) : 0,
    };

    // Calculate projections based on velocity
    const currentVelocity = analytics.velocity.last7days.averagePerDay;

    if (currentVelocity > 0) {
      const remaining = totalSections - completedSections;
      const daysToComplete = Math.ceil(remaining / currentVelocity);
      const projectedDate = new Date();
      projectedDate.setDate(projectedDate.getDate() + daysToComplete);

      analytics.projections = {
        sectionsRemaining: remaining,
        currentVelocity: currentVelocity,
        estimatedDaysToComplete: daysToComplete,
        estimatedWeeksToComplete: Math.ceil(daysToComplete / 7),
        projectedCompletionDate: projectedDate.toISOString(),
        projectedCompletionDateFormatted: projectedDate.toLocaleDateString('is-IS', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        }),
        confidence: daysToComplete <= 30 ? 'high' : daysToComplete <= 90 ? 'medium' : 'low',
      };
    } else {
      analytics.projections = {
        sectionsRemaining: totalSections - completedSections,
        currentVelocity: 0,
        estimatedDaysToComplete: null,
        message: 'Ófullnægjandi gögn til að spá fyrir um lokadagsetningu',
      };
    }

    // Per-user team metrics
    try {
      // Per-person figures come from the rows of the books this reader HEADS (lib/activityScope headedBooks;
      // SD7, 2026-11-21 answers 2–3), not every book they work on, which is the log's own rule.
      // lib/teamMetrics counts them, by name; it skips "Merkja sem lokið" presses (register §C222).
      // Read by time, not by page (§C222's final review): search() caps a page at 200 rows, so the 30 days were cut
      // to the newest 200, and presses took places in it. The read takes a day more than teamMetrics' own 30-day cut,
      // which stays the exact rule, and leaves the presses out in SQL.
      const now = new Date();
      const rows = activityLog.rowsSince({
        books: headedBooks(req.user),
        sinceSql: sqlUtc(new Date(now.getTime() - 31 * DAY_MS)),
        excludeTypes: [activityLog.MODULE_MARKED_DONE],
      });

      analytics.teamMetrics = teamMetricsFrom(rows, now);
    } catch (e) {
      log.error({ err: e }, 'Could not calculate team metrics');
    }

    // Per-stage metrics
    const stageStats = {};
    for (const stage of PIPELINE_STAGES) {
      stageStats[stage] = { complete: 0, inProgress: 0, pending: 0, notStarted: 0 };
    }

    for (const book of VALID_BOOKS) {
      const chaptersPath = path.join(PROJECT_ROOT, 'books', book, 'chapters');
      if (!fs.existsSync(chaptersPath)) continue;

      const chapterDirs = fs
        .readdirSync(chaptersPath)
        .filter((d) => chapterLabel.chapterFromDir(d) !== null);

      for (const chapterDir of chapterDirs) {
        const chapterNum = chapterLabel.chapterFromDir(chapterDir);

        try {
          const statusData = getStatusDataFromDb(book, chapterNum);
          const status = statusData.status || {};

          for (const stage of PIPELINE_STAGES) {
            const stageData = status[stage] || {};
            let isComplete;
            if (stage === 'publication') {
              isComplete =
                stageData.mtPreview?.complete === true &&
                stageData.faithful?.complete === true &&
                stageData.localized?.complete === true;
            } else {
              isComplete = stageData.complete === true;
            }
            if (isComplete) stageStats[stage].complete++;
            else stageStats[stage].notStarted++;
          }
        } catch {
          /* ignore */
        }
      }
    }

    const totalChapters = Object.values(stageStats)[0]
      ? Object.values(stageStats[PIPELINE_STAGES[0]]).reduce((a, b) => a + b, 0)
      : 0;

    analytics.stageMetrics = PIPELINE_STAGES.map((stage) => ({
      stage,
      ...stageStats[stage],
      total: totalChapters,
      percentComplete:
        totalChapters > 0 ? Math.round((stageStats[stage].complete / totalChapters) * 100) : 0,
    }));

    // Weekly progress over last 8 weeks
    const weekSpans = [];
    for (let i = 7; i >= 0; i--) {
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - i * 7 - weekStart.getDay());
      weekStart.setHours(0, 0, 0, 0);

      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 7);

      weekSpans.push({ i, weekStart, weekEnd });
    }

    // One read by time for the eight weeks (register §C274): search() caps a page at 200 rows, so every week saw only
    // the newest 200 approvals. The read starts a day before the first week; each week's date cut stays the rule.
    const approvals = activityLog.rowsSince({
      books: readableLogBooks(req.user),
      sinceSql: sqlUtc(new Date(weekSpans[0].weekStart.getTime() - DAY_MS)),
      types: ['review_approved'],
    });

    const weeks = weekSpans.map(({ i, weekStart, weekEnd }) => ({
      weekStart: weekStart.toISOString(),
      weekLabel: `Vika ${8 - i}`,
      completedSections: approvals.filter((a) => {
        const d = new Date(a.createdAt);
        return d >= weekStart && d < weekEnd;
      }).length,
    }));

    analytics.weeklyProgress = weeks;

    // Pilot milestone tracking (historical: janúar 2026 milestone has passed)
    const pilotChapters = [1, 2, 3, 4];
    const pilotBook = req.query.book || VALID_BOOKS[0];
    let pilotSectionsTotal = 0;
    let pilotSectionsComplete = 0;

    for (const chNum of pilotChapters) {
      const chDir = `ch${String(chNum).padStart(2, '0')}`;
      const faithfulPath = path.join(
        PROJECT_ROOT,
        'books',
        pilotBook,
        '03-faithful-translation',
        chDir
      );
      const mtOutputPath = path.join(PROJECT_ROOT, 'books', pilotBook, '02-mt-output', chDir);

      if (fs.existsSync(mtOutputPath)) {
        try {
          const mtFiles = fs.readdirSync(mtOutputPath).filter((f) => f.endsWith('.is.md'));
          // Count unique base sections (collapse split parts)
          pilotSectionsTotal += getUniqueSections(mtFiles).length;
        } catch {
          /* ignore */
        }
      }

      if (fs.existsSync(faithfulPath)) {
        try {
          const faithfulFiles = fs.readdirSync(faithfulPath).filter((f) => f.endsWith('.is.md'));
          // Count unique base sections (collapse split parts)
          pilotSectionsComplete += getUniqueSections(faithfulFiles).length;
        } catch {
          /* ignore */
        }
      }
    }

    analytics.pilotMilestone = {
      name: 'Kaflar 1-4 fyrir janúar 2026',
      chapters: pilotChapters,
      totalSections: pilotSectionsTotal,
      completedSections: pilotSectionsComplete,
      percentComplete:
        pilotSectionsTotal > 0 ? Math.round((pilotSectionsComplete / pilotSectionsTotal) * 100) : 0,
      onTrack: pilotSectionsComplete >= pilotSectionsTotal * 0.5, // Simple heuristic
    };

    res.json(analytics);
  } catch (err) {
    log.error({ err }, 'Analytics error');
    res.status(500).json({
      error: 'Failed to generate analytics',
      message: err.message,
    });
  }
});

// ============================================================================
// MEETING AGENDA (must be before /:book to avoid route conflicts)
// ============================================================================

/**
 * GET /api/status/meeting-agenda
 * Generate a meeting agenda from pipeline status data.
 * Aggregates attention items, pending reviews, and progress across all books.
 *
 * Returns:
 *   { meetingDate, summary: { highPriorityCount, mediumPriorityCount },
 *     sections: [{ priority, icon, title, count, items }] }
 */
router.get('/meeting-agenda', requireAuth, requireRole(ROLES.HEAD_EDITOR), (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const sections = [];

    // ── HIGH PRIORITY: items needing immediate attention ──
    const highItems = [];

    // Check for pending module reviews (from DB)
    try {
      const pendingReviews = segmentEditorService.getPendingModuleReviews();
      for (const review of pendingReviews) {
        const daysPending = review.submitted_at
          ? Math.floor((Date.now() - new Date(review.submitted_at).getTime()) / 86400000)
          : 0;
        highItems.push({
          section: review.module_id,
          book: review.book,
          chapter: review.chapter,
          daysPending,
          description: `Yfirlestur í bið: ${review.module_id}`,
        });
      }
    } catch (err) {
      log.error({ err }, 'Failed to get pending reviews for agenda');
    }

    // Check for edits marked for discussion (from DB)
    try {
      const discussEdits = segmentEditorService.getDiscussEdits(20);
      for (const edit of discussEdits) {
        highItems.push({
          description: edit.editor_note || `${edit.module_id}:${edit.segment_id} til umræðu`,
          book: edit.book,
          chapter: edit.chapter,
        });
      }
    } catch (err) {
      log.error({ err }, 'Failed to get discuss edits for agenda');
    }

    if (highItems.length > 0) {
      sections.push({
        priority: 'high',
        icon: '🔴',
        title: 'Mikilvæg atriði',
        count: highItems.length,
        items: highItems,
      });
    }

    // ── MEDIUM PRIORITY: unassigned work + chapters needing next step ──
    const mediumItems = [];

    for (const book of VALID_BOOKS) {
      const chaptersPath = path.join(PROJECT_ROOT, 'books', book, 'chapters');
      if (!fs.existsSync(chaptersPath)) continue;

      const chapterDirs = fs
        .readdirSync(chaptersPath)
        .filter((d) => chapterLabel.chapterFromDir(d) !== null)
        .sort((a, b) =>
          chapterLabel.compareChapters(
            chapterLabel.chapterFromDir(a),
            chapterLabel.chapterFromDir(b)
          )
        );

      for (const chDir of chapterDirs) {
        const chapterNum = chapterLabel.chapterFromDir(chDir);

        try {
          const statusData = getStatusDataFromDb(book, chapterNum);
          const formatted = formatChapterStatus(statusData);

          // Find chapters that are in-progress but not fully complete
          if (formatted.progress > 0 && formatted.progress < 100 && formatted.nextStage) {
            mediumItems.push({
              section: `K${chapterNum}`,
              book,
              chapter: chapterNum,
              description: `Næsta skref: ${formatted.nextStage} (${formatted.progress}% lokið)`,
            });
          }
        } catch {
          /* skip */
        }
      }
    }

    if (mediumItems.length > 0) {
      sections.push({
        priority: 'medium',
        icon: '🟡',
        title: 'Kaflar í vinnslu',
        count: mediumItems.length,
        items: mediumItems,
      });
    }

    // ── LOW PRIORITY: recent activity + velocity ──
    const lowItems = [];

    try {
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);

      // A per-person count: the books the reader heads, listed by name (SD7, 2026-11-21 answers 2–3).
      const recentActivity = activityLog.search({ books: headedBooks(req.user), limit: 10 });
      const recentUsers = new Map();

      for (const activity of recentActivity.activities) {
        const activityDate = new Date(activity.createdAt);
        if (activityDate >= weekAgo) {
          const name = activity.username || activity.userId || 'Óþekktur';
          recentUsers.set(name, (recentUsers.get(name) || 0) + 1);
        }
      }

      for (const [username, totalActions] of [...recentUsers].sort((a, b) => byName(a[0], b[0]))) {
        lowItems.push({ username, totalActions });
      }
    } catch {
      /* skip */
    }

    if (lowItems.length > 0) {
      sections.push({
        priority: 'low',
        icon: '🟢',
        title: 'Virkni síðustu 7 daga',
        count: lowItems.length,
        items: lowItems,
      });
    }

    res.json({
      meetingDate: today,
      summary: {
        highPriorityCount: highItems.length,
        mediumPriorityCount: mediumItems.length,
      },
      sections,
    });
  } catch (err) {
    log.error({ err }, 'Meeting agenda error');
    res.status(500).json({
      error: 'Failed to generate meeting agenda',
      message: err.message,
    });
  }
});

// ============================================================================
// BOOK STATUS
// ============================================================================

/**
 * GET /api/status/:book/editorial-progress
 * Editorial progress for a book — segment-level edit counts per chapter/module.
 * Primary data source for the refocused status dashboard.
 */
router.get('/:book/editorial-progress', requireAuth, (req, res) => {
  const { book } = req.params;

  if (!VALID_BOOKS.includes(book)) {
    return res.status(400).json({ error: `Invalid book: ${book}` });
  }

  try {
    // 1. Get centralized progress (distinct segment counts, not edit records)
    const progress = segmentEditorService.getEditorialProgress(book);

    // 2. Get per-module edit stats for attention items and module status.
    // Keyed by chapter, then module id: `chapter-metadata` is one module id in
    // every chapter, and keyed by module id alone one chapter's row stood in
    // for all of them (register §C209 residue). The same holds for the pending
    // reviews below.
    const byChapterAndModule = (rows) => {
      const lookup = {};
      for (const row of rows) {
        if (!lookup[row.chapter]) lookup[row.chapter] = {};
        lookup[row.chapter][row.module_id] = row;
      }
      return lookup;
    };
    const editLookup = byChapterAndModule(segmentEditorService.getBookEditsByModule(book));

    // item 20b final-review F3: per-module completion must use the same
    // reviewed = approved-edit ∪ active-acceptance UNION as the book-wide
    // summary (getEditorialProgress), or an accept-only module can show
    // `complete` in summary.modulesComplete but `not-started` here — same
    // JSON payload, same page.
    const reviewedByModule = segmentEditorService.getReviewedSegmentsByModule(book);
    // IR-28: the rows handled (any edit or an active acceptance), as the unit's own progress bar counts them.
    const handledByModule = segmentEditorService.getHandledSegmentsByModule(book);

    // 3. Get pending reviews
    const pendingReviews = segmentEditorService.getPendingModuleReviews(book);
    const reviewLookup = byChapterAndModule(pendingReviews);

    // 4. Get this book's discuss edits for attention items: a book-scoped count
    // and a book-scoped page. A page across every book, filtered here, dropped a
    // book's edits once 50 newer ones existed elsewhere (register C15 b).
    const discussEditCount = segmentEditorService.countBookDiscussEdits(book);
    const bookDiscussEdits = segmentEditorService.getBookDiscussEdits(book, 10);

    // 5. Build per-chapter attention items and module status (separate from progress numbers)
    const chapterNums = segmentParser.listChapters(book);
    let totalModulesInProgress = 0;
    let totalModulesNotStarted = 0;

    const chapterProgress = chapterNums.map((chapterNum) => {
      const modules = segmentParser.listChapterModules(book, chapterNum);
      // IR-28: each unit's name and label (lib/unitName), looked up on copies: enrichModules sorts the array it is
      // given, and the table keeps the route's order. A failure names no unit and changes no number.
      const named = new Map();
      try {
        const units = modules.map((m) => ({ moduleId: m.moduleId, chapter: chapterNum }));
        bookDataLoader.enrichModules(book, units, chapterNum);
        for (const u of units) named.set(u.moduleId, u);
      } catch (err) {
        log.warn(
          { err, book, chapter: chapterNum },
          'editorial-progress: no unit names for this chapter'
        );
      }
      const chProgress = progress.chapters[chapterNum] || {
        approvedSegments: 0,
        editedSegments: 0,
        handledSegments: 0,
        totalSegments: 0,
        percentComplete: 0,
      };

      let chModulesComplete = 0;
      let chModulesInProgress = 0;
      let chModulesNotStarted = 0;
      const needsAttention = [];

      const moduleDetails = modules.map((mod) => {
        const segCount = segmentParser.countModuleSegments(book, chapterNum, mod.moduleId);
        const edits = editLookup[chapterNum]?.[mod.moduleId];
        const review = reviewLookup[chapterNum]?.[mod.moduleId];

        const edited = edits ? edits.segments_edited : 0;
        const rejected = edits ? edits.rejected : 0;
        const pending = edits ? edits.pending : 0;
        const discuss = edits ? edits.discuss : 0;

        // item 20b final-review F3: "reviewed" = approved-edit ∪ active-acceptance
        // (same UNION as getEditorialProgress), so per-module/per-chapter status
        // agrees with the book-wide summary. Was edits-only (approved >= segCount).
        const reviewed = reviewedByModule[chapterNum]?.[mod.moduleId] || 0;
        const handled = handledByModule[chapterNum]?.[mod.moduleId] || 0;
        let status = 'not-started';
        if (reviewed >= segCount && segCount > 0) {
          status = 'complete';
          chModulesComplete++;
        } else if (edited > 0 || reviewed > 0 || review) {
          status = 'in-progress';
          chModulesInProgress++;
        } else {
          chModulesNotStarted++;
        }

        // Attention items (IR-28: in Icelandic, and named by the unit's label, which carries the chapter; a unit with
        // no title keeps its chapter beside its id).
        const unit = named.get(mod.moduleId) || { moduleId: mod.moduleId, chapter: chapterNum };
        const lineName = unitLabel(unit) || `${chapterName(chapterNum)}, ${mod.moduleId}`;
        if (rejected > 0) {
          needsAttention.push(`${lineName}: ${rejected} hafnað`);
        }
        if (discuss > 0) {
          needsAttention.push(`${lineName}: ${discuss} í umræðu`);
        }
        if (review && review.status === 'pending') {
          needsAttention.push(`${lineName}: bíður yfirlestrar`);
        }

        return {
          moduleId: mod.moduleId,
          // IR-28: the name the unit's card shows, "9.1 Gasþrýstingur"; null when the unit has no title.
          name: unitName(unit),
          hasFaithful: mod.hasFaithful,
          segmentCount: segCount,
          segmentsEdited: edited,
          // IR-28: the reviewed rows, as the badge counts them (an approved edit or an active acceptance, each row
          // once), where this used to count approved edit records.
          segmentsApproved: reviewed,
          segmentsHandled: handled,
          pending,
          rejected,
          discuss,
          status,
          reviewStatus: review ? review.status : null,
        };
      });

      totalModulesInProgress += chModulesInProgress;
      totalModulesNotStarted += chModulesNotStarted;

      return {
        chapter: chapterNum,
        modules: modules.length,
        segmentsTotal: chProgress.totalSegments,
        segmentsEdited: chProgress.editedSegments,
        segmentsApproved: chProgress.approvedSegments,
        segmentsHandled: chProgress.handledSegments,
        percentComplete: chProgress.percentComplete,
        modulesComplete: chModulesComplete,
        modulesInProgress: chModulesInProgress,
        modulesNotStarted: chModulesNotStarted,
        needsAttention,
        moduleDetails,
      };
    });

    res.json({
      book,
      summary: {
        totalModules: progress.summary.totalModules,
        totalSegments: progress.summary.totalSegments,
        segmentsEdited: progress.summary.editedSegments,
        segmentsApproved: progress.summary.approvedSegments,
        segmentsHandled: progress.summary.handledSegments,
        modulesComplete: progress.summary.modulesComplete,
        modulesInProgress: totalModulesInProgress,
        modulesNotStarted: totalModulesNotStarted,
        percentComplete: progress.summary.percentComplete,
      },
      chapters: chapterProgress,
      attention: {
        discussEdits: discussEditCount,
        pendingReviews: pendingReviews.length,
        items: bookDiscussEdits.map((e) => ({
          type: 'discuss',
          moduleId: e.module_id,
          chapter: e.chapter,
          segmentId: e.segment_id,
          note: e.editor_note,
        })),
      },
    });
  } catch (err) {
    log.error({ err }, 'Error building editorial progress');
    res.status(500).json({ error: 'Failed to build editorial progress' });
  }
});

/**
 * GET /api/status/:book
 * Get aggregated status for all chapters in a book
 */
router.get('/:book', requireAuth, (req, res) => {
  const { book } = req.params;

  try {
    const bookPath = path.join(PROJECT_ROOT, 'books', book);
    const chaptersPath = path.join(bookPath, 'chapters');

    if (!fs.existsSync(chaptersPath)) {
      return res.json({
        book,
        chapters: [],
        message: 'No chapter status data found',
      });
    }

    // Read all chapter directories
    const chapterDirs = fs
      .readdirSync(chaptersPath)
      .filter((d) => chapterLabel.chapterFromDir(d) !== null)
      .sort((a, b) =>
        chapterLabel.compareChapters(chapterLabel.chapterFromDir(a), chapterLabel.chapterFromDir(b))
      );

    const chapters = [];

    for (const chDir of chapterDirs) {
      const chapterNum = chapterLabel.chapterFromDir(chDir);

      try {
        const statusData = getStatusDataFromDb(book, chapterNum);
        chapters.push({
          chapter: chapterNum,
          chapterDir: chDir,
          ...formatChapterStatus(statusData),
        });
      } catch (err) {
        chapters.push({
          chapter: chapterNum,
          chapterDir: chDir,
          error: `Failed to get status: ${err.message}`,
        });
      }
    }

    // Calculate summary
    const summary = calculateSummary(chapters);

    res.json({
      book,
      totalChapters: chapters.length,
      summary,
      chapters,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to get status',
      message: err.message,
    });
  }
});

/**
 * GET /api/status/:book/summary
 * Get summary statistics for a book
 */
router.get('/:book/summary', requireAuth, (req, res) => {
  const { book } = req.params;

  try {
    const chaptersPath = path.join(PROJECT_ROOT, 'books', book, 'chapters');

    if (!fs.existsSync(chaptersPath)) {
      return res.json({
        book,
        summary: {
          totalChapters: 0,
          stagesComplete: {},
          overallProgress: 0,
        },
      });
    }

    const chapterDirs = fs
      .readdirSync(chaptersPath)
      .filter((d) => chapterLabel.chapterFromDir(d) !== null);

    const stageCounts = {};
    PIPELINE_STAGES.forEach((stage) => {
      stageCounts[stage] = { complete: 0, inProgress: 0, pending: 0, notStarted: 0 };
    });

    for (const chDir of chapterDirs) {
      const chapterNum = chapterLabel.chapterFromDir(chDir);

      try {
        const statusData = getStatusDataFromDb(book, chapterNum);
        const status = statusData.status || {};

        for (const stage of PIPELINE_STAGES) {
          const stageData = status[stage] || {};
          let isComplete;
          if (stage === 'publication') {
            isComplete =
              stageData.mtPreview?.complete === true &&
              stageData.faithful?.complete === true &&
              stageData.localized?.complete === true;
          } else {
            isComplete = stageData.complete === true;
          }

          if (isComplete) stageCounts[stage].complete++;
          else stageCounts[stage].notStarted++;
        }
      } catch {
        // Skip chapters with no status data
      }
    }

    // Calculate overall progress
    const totalChapters = chapterDirs.length;
    const publicationComplete = stageCounts.publication.complete;
    const overallProgress =
      totalChapters > 0 ? Math.round((publicationComplete / totalChapters) * 100) : 0;

    res.json({
      book,
      summary: {
        totalChapters,
        stages: stageCounts,
        overallProgress,
        chaptersFullyComplete: publicationComplete,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to get summary',
      message: err.message,
    });
  }
});

/**
 * GET /api/status/:book/:chapter
 * Get detailed status for a specific chapter
 */
router.get('/:book/:chapter', requireAuth, (req, res) => {
  const { book, chapter } = req.params;
  const chapterNum = chapterLabel.normalizeChapter(chapter);

  if (chapterNum === null || (chapterNum !== -1 && chapterNum < 1)) {
    return res.status(400).json({
      error: 'Invalid chapter',
      message: 'Chapter must be a positive number',
    });
  }

  try {
    const chapterDir = chapterLabel.chapterDir(chapterNum);

    let statusData;
    try {
      statusData = getStatusDataFromDb(book, chapterNum);
    } catch {
      return res.status(404).json({
        error: 'Status not found',
        message: `No status data found for ${book} chapter ${chapterNum}`,
      });
    }

    // Include files data if available
    const filesPath = path.join(PROJECT_ROOT, 'books', book, 'chapters', chapterDir, 'files.json');
    let filesData = null;
    if (fs.existsSync(filesPath)) {
      try {
        filesData = JSON.parse(fs.readFileSync(filesPath, 'utf-8'));
      } catch {
        // Ignore files.json errors
      }
    }

    const formatted = formatChapterStatus(statusData);

    res.json({
      book,
      chapter: chapterNum,
      chapterDir,
      ...formatted,
      files: filesData,
      actions: suggestNextActions(formatted.nextStage, book, chapterNum),
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to get chapter status',
      message: err.message,
    });
  }
});

/**
 * GET /api/status/:book/:chapter/sections
 * Get section-level status for a specific chapter
 * Returns per-section stage status for expandable view
 */
router.get('/:book/:chapter/sections', requireAuth, (req, res) => {
  const { book, chapter } = req.params;
  const chapterNum = chapterLabel.normalizeChapter(chapter);

  if (chapterNum === null || chapterNum === 0 || chapterNum < -1) {
    return res.status(400).json({
      error: 'Invalid chapter',
      message: 'Chapter must be a positive number or appendices',
    });
  }

  try {
    const chapterDir =
      chapterNum === -1 ? 'appendices' : `ch${String(chapterNum).padStart(2, '0')}`;
    const bookPath = path.join(PROJECT_ROOT, 'books', book);

    // Define directories to check for sections/modules
    const chapterStr = chapterNum === -1 ? 'appendices' : String(chapterNum).padStart(2, '0');
    const stagePaths = {
      extraction: path.join(bookPath, '02-for-mt', chapterDir),
      mtReady: path.join(bookPath, '02-for-mt', chapterDir), // Check for -links.json
      mtOutput: path.join(bookPath, '02-mt-output', chapterDir),
      linguisticReview: path.join(bookPath, '03-faithful-translation', chapterDir),
      tmCreated: path.join(bookPath, 'tm', chapterDir),
      injection: path.join(bookPath, '03-translated', 'mt-preview', chapterDir),
      rendering: path.join(bookPath, '05-publication', 'mt-preview', 'chapters', chapterStr),
      publication: path.join(bookPath, '05-publication', 'faithful', 'chapters', chapterStr),
    };

    // Does a book-level TMX exist? tools/generate-tm.js emits a single
    // `tm/<book>-<date>.tmx` covering every faithful module, so the per-section
    // `tm/chNN/<section>.tmx` files below never appear under the current model.
    // Treat the book TMX as covering this chapter's reviewed sections.
    let hasBookTmx = false;
    try {
      const tmDir = path.join(bookPath, 'tm');
      if (fs.existsSync(tmDir)) {
        const re = new RegExp(`^${book.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-.*\\.tmx$`);
        hasBookTmx = fs.readdirSync(tmDir).some((f) => re.test(f));
      }
    } catch {
      hasBookTmx = false;
    }

    // Collect all unique section IDs from all directories
    const sectionSet = new Set();

    // Check MT output first (primary source of sections)
    // Use extractBaseSectionId to normalize split files (e.g., "1-2(a).is.md" → "1-2")
    if (fs.existsSync(stagePaths.mtOutput)) {
      const files = fs.readdirSync(stagePaths.mtOutput).filter((f) => f.endsWith('.is.md'));
      files.forEach((f) => {
        // Extract base section ID, collapsing splits to their parent
        const sectionId = extractBaseSectionId(f);
        sectionSet.add(sectionId);
      });
    }

    // Also check EN source for sections not yet translated
    if (fs.existsSync(stagePaths.extraction)) {
      const files = fs.readdirSync(stagePaths.extraction).filter((f) => f.endsWith('.en.md'));
      files.forEach((f) => {
        // Extract base section ID, collapsing splits to their parent
        const sectionId = extractBaseSectionId(f);
        sectionSet.add(sectionId);
      });
    }

    // Sort sections naturally (intro first, then 1-1, 1-2, etc.)
    const sections = Array.from(sectionSet).sort((a, b) => {
      if (a === 'intro') return -1;
      if (b === 'intro') return 1;
      // Extract numeric parts for natural sort
      const [aMain, aSub] = a.split('-').map(Number);
      const [bMain, bSub] = b.split('-').map(Number);
      if (aMain !== bMain) return aMain - bMain;
      return (aSub || 0) - (bSub || 0);
    });

    // Build section status for each section
    const sectionStatuses = sections.map((sectionId) => {
      const stages = {};

      // Check extraction (EN source — may be split into parts like "1-2(a).en.md")
      const enFileExists = sectionHasAnyFile(stagePaths.extraction, sectionId, '.en.md');
      stages.extraction = enFileExists ? 'complete' : 'not-started';

      // Check mtReady (protected files with -links.json sidecars)
      const linksFile = path.join(stagePaths.mtReady, `${sectionId}-links.json`);
      stages.mtReady = fs.existsSync(linksFile)
        ? 'complete'
        : stages.extraction === 'complete'
          ? 'pending'
          : 'not-started';

      // Check MT output (may be split into parts like "1-2(a).is.md")
      const mtFileExists = sectionHasAnyFile(stagePaths.mtOutput, sectionId, '.is.md');
      stages.mtOutput = mtFileExists ? 'complete' : 'not-started';

      // Check faithful translation (Pass 1 review)
      const faithfulFile = path.join(stagePaths.linguisticReview, `${sectionId}.is.md`);
      if (fs.existsSync(faithfulFile)) {
        stages.linguisticReview = 'complete';
      } else if (stages.mtOutput === 'complete') {
        stages.linguisticReview = 'pending'; // Ready for review
      } else {
        stages.linguisticReview = 'not-started';
      }

      // Check TM. The book-level TMX (generate-tm.js) covers reviewed sections;
      // the legacy per-section paths are kept for backward compatibility.
      const tmxFile = path.join(stagePaths.tmCreated, `${sectionId}.tmx`);
      const tmxAlternate = path.join(bookPath, 'tm', `${chapterDir}-${sectionId}.tmx`);
      if (
        (hasBookTmx && stages.linguisticReview === 'complete') ||
        fs.existsSync(tmxFile) ||
        fs.existsSync(tmxAlternate)
      ) {
        stages.tmCreated = 'complete';
      } else if (stages.linguisticReview === 'complete') {
        stages.tmCreated = 'pending';
      } else {
        stages.tmCreated = 'not-started';
      }

      // Check injection (translated CNXML exists)
      if (fs.existsSync(stagePaths.injection)) {
        // Look for any CNXML file matching this section's module
        const injectedFiles = fs
          .readdirSync(stagePaths.injection)
          .filter((f) => f.endsWith('.cnxml'));
        stages.injection = injectedFiles.length > 0 ? 'complete' : 'not-started';
      } else {
        stages.injection = stages.linguisticReview === 'complete' ? 'pending' : 'not-started';
      }

      // Check rendering (HTML exists in publication dir)
      if (fs.existsSync(stagePaths.rendering)) {
        const htmlFiles = fs.readdirSync(stagePaths.rendering).filter((f) => f.endsWith('.html'));
        stages.rendering = htmlFiles.length > 0 ? 'complete' : 'not-started';
      } else {
        stages.rendering = stages.injection === 'complete' ? 'pending' : 'not-started';
      }

      // Check publication (faithful HTML published)
      if (fs.existsSync(stagePaths.publication)) {
        const pubHtmlFiles = fs
          .readdirSync(stagePaths.publication)
          .filter((f) => f.endsWith('.html'));
        stages.publication = pubHtmlFiles.length > 0 ? 'complete' : 'not-started';
      } else if (stages.rendering === 'complete') {
        stages.publication = 'pending';
      } else {
        stages.publication = 'not-started';
      }

      return {
        id: sectionId,
        stages,
      };
    });

    // Calculate summary
    const summary = {
      totalSections: sections.length,
      byStage: {},
    };

    for (const stage of PIPELINE_STAGES) {
      summary.byStage[stage] = {
        complete: sectionStatuses.filter((s) => s.stages[stage] === 'complete').length,
        inProgress: sectionStatuses.filter((s) => s.stages[stage] === 'in-progress').length,
        pending: sectionStatuses.filter((s) => s.stages[stage] === 'pending').length,
        notStarted: sectionStatuses.filter((s) => s.stages[stage] === 'not-started').length,
      };
    }

    res.json({
      book,
      chapter: chapterNum,
      chapterDir,
      sections: sectionStatuses,
      summary,
      stages: PIPELINE_STAGES.map((s) => ({
        id: s,
        shortLabel:
          {
            extraction: 'Ext',
            mtReady: 'Rdy',
            mtOutput: 'MT',
            linguisticReview: 'Y1',
            tmCreated: 'TM',
            injection: 'Inj',
            rendering: 'Ren',
            publication: 'Pub',
          }[s] || s,
      })),
    });
  } catch (err) {
    log.error({ err }, 'Error getting section status');
    res.status(500).json({
      error: 'Failed to get section status',
      message: err.message,
    });
  }
});

/**
 * Format chapter status for API response
 */
function formatChapterStatus(statusData) {
  const rawStatus = statusData.status || {};

  const stages = PIPELINE_STAGES.map((stage) => {
    const stageData = rawStatus[stage] || {};
    let isComplete;
    if (stage === 'publication') {
      // Publication is complete when all sub-tracks are complete
      isComplete =
        stageData.mtPreview?.complete === true &&
        stageData.faithful?.complete === true &&
        stageData.localized?.complete === true;
    } else {
      isComplete = stageData.complete === true;
    }
    const status = isComplete ? 'complete' : 'not-started';
    const entry = {
      stage,
      status,
      symbol: STATUS_SYMBOLS[status] || STATUS_SYMBOLS['not-started'],
      complete: isComplete,
      date: stageData.date || null,
      editor: stageData.editor || null,
      notes: stageData.notes || null,
    };
    // Preserve publication sub-tracks so the client can check individual tracks
    if (stage === 'publication') {
      entry.mtPreview = stageData.mtPreview || {};
      entry.faithful = stageData.faithful || {};
      entry.localized = stageData.localized || {};
    }
    return entry;
  });

  // Calculate next stage. The stages nothing on the server performs or advances
  // are skipped (constants.STAGES_NOT_PERFORMED_BY_SERVER): including one would pin
  // nextStage there forever — and nextStage feeds the dashboard's assignment
  // proposals and the meeting agenda's "Næsta skref" line.
  //
  // Linguistic review is NOT skipped, although it is non-sequential and the DB
  // read model's currentStage steps over it. It gates nothing, but it is real
  // work, so a chapter under review names the review here, not injection.
  let nextStage = null;

  for (let i = 0; i < stages.length; i++) {
    if (STAGES_NOT_PERFORMED_BY_SERVER.includes(stages[i].stage)) continue;
    if (stages[i].status !== 'complete') {
      nextStage = stages[i].stage;
      break;
    }
  }

  // Calculate progress percentage over the same stages: the skipped ones would
  // otherwise cap a fully published chapter below 100% forever. Linguistic
  // review counts.
  const PROGRESS_STAGES = stages.filter((s) => !STAGES_NOT_PERFORMED_BY_SERVER.includes(s.stage));
  const completedStages = PROGRESS_STAGES.filter((s) => s.complete).length;
  const progress = Math.round((completedStages / PROGRESS_STAGES.length) * 100);

  return {
    title: statusData.title || null,
    progress,
    nextStage,
    stages,
  };
}

/**
 * Calculate summary statistics from chapters
 */
function calculateSummary(chapters) {
  const summary = {
    totalChapters: chapters.length,
    complete: 0,
    inProgress: 0,
    notStarted: 0,
    avgProgress: 0,
  };

  let totalProgress = 0;

  for (const chapter of chapters) {
    if (chapter.error) continue;

    totalProgress += chapter.progress || 0;

    if (chapter.progress === 100) {
      summary.complete++;
    } else if (chapter.progress > 0) {
      summary.inProgress++;
    } else {
      summary.notStarted++;
    }
  }

  summary.avgProgress = chapters.length > 0 ? Math.round(totalProgress / chapters.length) : 0;

  return summary;
}

/**
 * The action for each stage `formatChapterStatus` can name as `nextStage`, as a
 * function of the book and the canonical chapter number.
 *
 * There is no entry for the stages nothing on the server performs
 * (constants.STAGES_NOT_PERFORMED_BY_SERVER): `nextStage` never names one. The
 * old entries for them named a CLI call that exits 1, the archived protect tool
 * and a manual upload (register §C224, §C141 ③).
 *
 * Every command names something that exists: the segment editor page
 * (`routes/views.js`) and the three publication routes (`routes/publication.js`).
 * actionsFollowNextStage.test.js checks them against those routers.
 */
const NEXT_STAGE_ACTIONS = {
  linguisticReview: (book, chapter) => ({
    action: 'Linguistic review (Pass 1) in segment editor',
    command: `/editor?book=${book}&chapter=${chapter}`,
  }),
  injection: () => ({
    action: 'Inject translations into CNXML',
    command: 'Pipeline API: POST /api/pipeline/inject',
  }),
  rendering: () => ({
    action: 'Render CNXML to HTML',
    command: 'Pipeline API: POST /api/pipeline/render',
  }),
  publication: (book, chapter) => ({
    action: 'Publish to web',
    commands: ['mt-preview', 'faithful', 'localized'].map(
      (track) => `Publication API: POST /api/publication/${book}/${chapter}/${track}`
    ),
  }),
};

/**
 * Suggest the action for the next stage.
 *
 * Takes the `nextStage` that `formatChapterStatus` computed, so the two answers
 * in one response cannot disagree. It used to re-derive the stage with its own
 * chain over every stage, which named CLI-side steps while `nextStage` named the
 * review, and kept saying "Publish to web" after every track was published.
 *
 * @param {string|null} nextStage
 * @param {string} book - validated book slug
 * @param {number} chapter - canonical chapter number (-1 for the appendices)
 * @returns {Array<{stage: string, action: string, command?: string, commands?: string[]}>}
 *   one action, or none when nothing is next. The publication action carries
 *   `commands` (one route per track); the others carry `command`.
 */
function suggestNextActions(nextStage, book, chapter) {
  const build = NEXT_STAGE_ACTIONS[nextStage];
  return build ? [{ stage: nextStage, ...build(book, chapter) }] : [];
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Format time ago for display
 */
function formatTimeAgo(dateString) {
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now - date) / 1000);

  if (seconds < 60) return 'rétt í þessu';
  if (seconds < 3600) return `fyrir ${Math.floor(seconds / 60)} mín`;
  if (seconds < 86400) return `fyrir ${Math.floor(seconds / 3600)} klst`;
  if (seconds < 604800) return `fyrir ${Math.floor(seconds / 86400)} dögum`;
  return date.toLocaleDateString('is-IS');
}

/**
 * Get icon for activity type
 */
function getActivityIcon(type) {
  const icons = {
    draft_saved: '💾',
    review_submitted: '📤',
    version_restored: '🔄',
    review_approved: '✅',
    changes_requested: '📝',
    commit_created: '📦',
    push_completed: '🚀',
    workflow_started: '▶️',
    workflow_completed: '🏁',
    file_uploaded: '📁',
    upload: '📤',
    assign_reviewer: '👤',
    segment_edit_saved: '✏️',
    segment_edit_approved: '✅',
    segment_edit_rejected: '❌',
    segment_edit_discuss: '💬',
    segment_edits_applied: '📥',
    segment_accepted: '🟢',
    acceptance_revoked: '↩️',
    assign_localizer: '🌍',
    status_change: '🔀',
    submit_review: '📋',
    approve_review: '✅',
    request_changes: '✏️',
    submit_localization: '🌐',
    approve_localization: '✅',
    request_localization_changes: '✏️',
  };
  return icons[type] || '📌';
}

/**
 * Get color class for activity type
 */
function getActivityColor(type) {
  if (type.includes('approved') || type.includes('completed')) return 'success';
  if (type.includes('request') || type.includes('changes')) return 'warning';
  if (type.includes('submit') || type.includes('assign')) return 'info';
  return 'default';
}

/**
 * Format activity type for display
 */
function formatActivityType(type) {
  const labels = {
    draft_saved: 'Drög vistuð',
    review_submitted: 'Yfirlestur sendur inn',
    version_restored: 'Útgáfa endurheimt',
    review_approved: 'Yfirlestur samþykktur',
    changes_requested: 'Breytingar óskast',
    commit_created: 'Commit búin til',
    push_completed: 'Push lokið',
    workflow_started: 'Verkflæði hafið',
    workflow_completed: 'Verkflæði lokið',
    file_uploaded: 'Skrá hlaðið upp',
    upload: 'Upphleðsla',
    assign_reviewer: 'Yfirlesari úthlutaður',
    segment_edit_saved: 'Breyting vistuð',
    segment_edit_approved: 'Breyting samþykkt',
    segment_edit_rejected: 'Breyting hafnað',
    segment_edit_discuss: 'Til umræðu',
    segment_edits_applied: 'Breytingar yfirfærðar',
    assign_localizer: 'Staðfærandi úthlutaður',
    status_change: 'Staða breytt',
    submit_review: 'Yfirlestur sendur',
    approve_review: 'Yfirlestur samþykktur',
    request_changes: 'Breytingar óskast',
    submit_localization: 'Staðfæring send',
    approve_localization: 'Staðfæring samþykkt',
    request_localization_changes: 'Breytingar á staðfæringu óskast',
    book_glossary_changed: 'Orðasafni bókar breytt',
    book_glossary_inflections: 'Beygingar orðasafns sóttar',
  };
  return labels[type] || type;
}

// ============================================================================
// STATUS SYNC (Filesystem scanning)
// ============================================================================

// Import bookRegistration for scan functions
let bookRegistration;
try {
  bookRegistration = require('../services/bookRegistration');
} catch {
  // Service may not be available in all contexts
  bookRegistration = null;
}

/**
 * GET /api/status/:book/scan
 * Dry-run: show what would change if status were synced
 */
router.get('/:book/scan', requireAuth, (req, res) => {
  const { book } = req.params;

  if (!bookRegistration || !bookRegistration.scanStatusDryRun) {
    return res.status(501).json({
      error: 'Not implemented',
      message: 'Status scanning requires bookRegistration service',
    });
  }

  try {
    const result = bookRegistration.scanStatusDryRun(book);

    // Calculate summary
    const summary = {
      totalChapters: result.chapters.length,
      wouldUpdate: 0,
      unchanged: 0,
      stagesAffected: {},
    };

    for (const chapter of result.chapters) {
      let chapterWouldUpdate = false;
      for (const [stage, info] of Object.entries(chapter.stages)) {
        if (info.wouldUpdate) {
          chapterWouldUpdate = true;
          summary.stagesAffected[stage] = (summary.stagesAffected[stage] || 0) + 1;
        }
      }
      if (chapterWouldUpdate) {
        summary.wouldUpdate++;
      } else {
        summary.unchanged++;
      }
    }

    res.json({
      book,
      dryRun: true,
      summary,
      chapters: result.chapters,
      errors: result.errors,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Scan failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/status/:book/sync
 * Actually update status.json files based on filesystem
 */
router.post('/:book/sync', requireAuth, requireAdmin(), (req, res) => {
  const { book } = req.params;

  if (!bookRegistration || !bookRegistration.scanAndUpdateStatus) {
    return res.status(501).json({
      error: 'Not implemented',
      message: 'Status sync requires bookRegistration service',
    });
  }

  try {
    const result = bookRegistration.scanAndUpdateStatus(book);

    res.json({
      book,
      success: result.errors.length === 0,
      updated: result.updated,
      unchanged: result.unchanged,
      changes: result.changes || [],
      errors: result.errors,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Sync failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/status/:book/:chapter/sync
 * Update status for a single chapter
 */
router.post('/:book/:chapter/sync', requireAuth, requireAdmin(), (req, res) => {
  const { book, chapter } = req.params;
  const chapterNum = parseInt(chapter, 10);

  if (isNaN(chapterNum) || chapterNum < 1) {
    return res.status(400).json({
      error: 'Invalid chapter',
      message: 'Chapter must be a positive number',
    });
  }

  if (!bookRegistration || !bookRegistration.scanAndUpdateStatus) {
    return res.status(501).json({
      error: 'Not implemented',
      message: 'Status sync requires bookRegistration service',
    });
  }

  try {
    const chapterStr = String(chapterNum).padStart(2, '0');
    const result = bookRegistration.scanAndUpdateStatus(book, chapterStr);

    res.json({
      book,
      chapter: chapterNum,
      success: result.errors.length === 0,
      updated: result.updated,
      unchanged: result.unchanged,
      changes: result.changes || [],
      errors: result.errors,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Sync failed',
      message: err.message,
    });
  }
});

module.exports = router;
