#!/usr/bin/env node

/**
 * Námsbókasafn Editorial Workflow Server
 *
 * Provides REST endpoints for:
 * - Segment-level linguistic editing (Pass 1)
 * - Localization editing (Pass 2)
 * - Terminology management
 * - Editorial progress tracking
 * - User and book administration
 * - Publication management
 *
 * Pipeline orchestration (extract, translate, inject, render) is handled
 * via CLI tools. See tools/cnxml-extract.js, tools/api-translate.js, etc.
 *
 * Usage:
 *   npm start                    # Start on default port (3000)
 *   PORT=8080 npm start          # Start on custom port
 *   npm run dev                  # Start with watch mode (Node 18+)
 */

// Load environment variables first
require('dotenv').config();

const log = require('./lib/logger');

// Validate configuration before proceeding
const { validateSecrets, config, refreshValidBooks, VALID_BOOKS } = require('./config');
validateSecrets();

// Auto-run pending database migrations before starting the server
const { runAllMigrations, failLoudOnMigrationErrors } = require('./services/migrationRunner');
const migrationResult = runAllMigrations();
if (migrationResult.applied > 0) {
  log.info(
    { applied: migrationResult.applied, skipped: migrationResult.skipped },
    'Migrations applied'
  );
}
// Fail loud: refuse to serve on a broken schema. Migrations are idempotent
// (re-run asserted clean in CI), so any error here is real.
failLoudOnMigrationErrors(migrationResult, {
  onError: (errors) => log.error({ errors }, 'Migration errors — refusing to start'),
});

// The research file (G1.2, spec §5.1): its schema runs after the editorial migrations. A failure marks research
// unavailable (record() then counts losses) and is logged; it NEVER stops this server starting.
try {
  require('./services/researchDb').openAtBoot();
} catch (err) {
  log.error(
    { errorCode: err.code || err.name },
    'Research boot step failed; the server starts anyway (spec §5.1)'
  );
}

// The outage monitor logs the boot state once and then every change, and its timer drives reopening (spec §7.5).
// It records whether capture can happen (the open handle, then the health verdict less a stale backup), not
// /api/health's verdict: see services/researchOutageMonitor.js.
try {
  const researchDb = require('./services/researchDb');
  const { createOutageMonitor, createCaptureCheck } = require('./services/researchOutageMonitor');
  const { researchHealthNow } = require('./services/researchHealthNow');
  const { B1_PARAMS } = require('./lib/b1Params');
  createOutageMonitor({
    check: createCaptureCheck({ status: researchDb.status, health: researchHealthNow }),
    reopen: () => {
      try {
        researchDb.getHandle();
      } catch {
        /* the failure is the monitor's to observe */
      }
    },
    logger: log,
    intervalMs: B1_PARAMS.OUTAGE_CHECK_MS,
  }).start();
} catch (err) {
  log.error({ errorCode: err.code || err.name }, 'Research outage monitor failed to start');
}

// The running code's commit, read once (spec §5.12); research events stamp it.
try {
  const { serverCommit, commitSource, codeDirty } = require('./lib/serverCommit').getServerCommit();
  log.info({ serverCommit, commitSource, codeDirty }, 'Server commit (spec §5.12)');
} catch (err) {
  log.error({ errorCode: err.code || err.name }, 'Server commit could not be read (spec §5.12)');
}

const express = require('express');
const cors = require('cors');
const { corsOptions } = require('./lib/corsOptions');
const cookieParser = require('cookie-parser');
const path = require('path');
const helmet = require('helmet');

// ─── Route imports ──────────────────────────────────────────────────────────

const { createRequestTimer, DEFAULT_SLOW_REQUEST_MS } = require('./middleware/requestTiming');
const { refuseCompressedBodies } = require('./middleware/refuseCompressedBodies');
const { errorHandler } = require('./middleware/errorHandler');
const { noindex } = require('./middleware/noindex');
const { apiNotFound } = require('./middleware/apiNotFound');
const {
  createGeneralLimiter,
  createResearchLimiter,
  createAuthLimiter,
  createPublicSubmitLimiter,
} = require('./middleware/rateLimits');

// Every /api/* router, in mount order (routes/apiMounts.js). The route census reads the same list
// (G1.13 spec §6.1), so mount a new API router there, not here.
const { API_MOUNTS } = require('./routes/apiMounts');

// HTML views
const viewRoutes = require('./routes/views');

// Load version from package.json
const serverVersion = require('./package.json').version;

// Configuration (use validated config)
const PORT = config.port;
const HOST = config.host;

// Initialize Express app
const app = express();

// Trust first proxy (nginx) — required for express-rate-limit and req.ip behind reverse proxy
app.set('trust proxy', 1);

// Security middleware - must come before other middleware
// Helmet sets various HTTP headers for security
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
      },
    },
    // Allow cross-origin requests for API
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Search engines drop and stop adding Ritstjóri's pages (§C309, middleware/noindex.js). Mounted
// here, above everything that answers a request, so every response Express sends carries it.
app.use(noindex);

// Rate limiting - the general limiter covers every request but the session and tick POSTs, which have their
// own bucket so a ticking tab never spends the budget an editor's saves use, and a flood of ticks never
// refuses a consent route (middleware/rateLimits.js).
const generalLimiter = createGeneralLimiter(config);
const researchLimiter = createResearchLimiter(config);

// Stricter rate limiting for auth endpoints to prevent brute force (middleware/rateLimits.js)
const authLimiter = createAuthLimiter(config);

// Stricter rate limiting for public content-submission endpoints (middleware/rateLimits.js)
const publicSubmitLimiter = createPublicSubmitLimiter();

// Static file serving for public assets (CSS, JS) — BEFORE rate limiter
// so static assets don't consume rate limit budget
const publicPath = path.join(__dirname, 'public');
// G1.11: the bracket-marker taxonomy as a script, built from tools/lib/marker-types.json (its one owner).
app.get('/js/marker-types.js', require('./lib/markerTypesScript').markerTypesScript);
// §C304: a font's file name carries its version, so a browser may keep it for a year without asking again.
app.use(
  '/fonts',
  express.static(path.join(publicPath, 'fonts'), { maxAge: '1y', immutable: true })
);
app.use(express.static(publicPath));

// Request-duration logging (register C23) — mounted HERE, directly after
// static, on purpose. Everything below it is inside the measured window:
// cookie parsing, the rate limiter, CORS and body parsing, so the number
// logged is close to what nginx measures rather than route time alone. A
// rate-limited 429, which the old inline logger sat behind and so never
// recorded, is now visible too. Static assets terminate above and are still
// not logged, which keeps STATIC-ASSET volume where it was — but total volume
// is strictly higher than before, by exactly the requests that used to be
// rejected upstream of the old logger (429s, CORS rejections, failed body
// parses). That is the point: those are the ones that vanished silently.
// No error line holds a request body or a parse message, on any path; a research path's failure is also
// logged without its path (see middleware/errorHandler.js), because a parse error quotes the request body.
app.use(
  createRequestTimer({
    logger: log,
    // The default lives in the middleware, next to the comment explaining why
    // it is what it is. Repeating the literal here would let the two drift.
    thresholdMs: Number(process.env.SLOW_REQUEST_MS) || DEFAULT_SLOW_REQUEST_MS,
  })
);

// Cookie parser must run before rate limiter so skip() can check auth cookies
app.use(cookieParser());

// Apply general rate limiting to all routes (static assets already served above)
app.use(generalLimiter);
app.use('/api/research', researchLimiter);

// CORS: the reader's origins may call the API, never with credentials (Skerfur plan G1.19).
// The reasoning, and the origin rules, live in lib/corsOptions.js.
// The blocked-origin line is left as it is (§C269, measured): it carries the origin alone, with no path, no IP and no
// person, and Ritstjóri's own origin matches the reader-subdomain rule, so an editor's own request never reaches it
// (__tests__/corsOptions.test.js pins that). What reaches it is a foreign page, a sandboxed frame ("null") or a
// browser extension, none of which names an editor.
app.use(cors(corsOptions({ onBlocked: (origin) => log.warn({ origin }, 'CORS blocked origin') })));
// A compressed request body is refused before the parsers can inflate it, and
// the parsers are told not to inflate one either (§C200, Node2Shell).
app.use(refuseCompressedBodies);
app.use(express.json({ limit: '1mb', inflate: false }));
app.use(express.urlencoded({ extended: true, limit: '1mb', inflate: false }));

// ─── API Routes ─────────────────────────────────────────────────────────────

// Rate limiters first: they run before the router they guard.
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/callback', authLimiter);
app.post('/api/feedback', publicSubmitLimiter);

for (const { prefix, router } of API_MOUNTS) app.use(prefix, router);

// Health check — verifies DB, migrations, books, auth configuration
app.get('/api/health', (req, res) => {
  const checks = {};

  // Check DB connection
  try {
    const Database = require('better-sqlite3');
    const dbPath = require('./lib/dbPath')();
    const db = new Database(dbPath, { readonly: true });
    const row = db.prepare('SELECT COUNT(*) as n FROM users').get();
    checks.db = { ok: true, users: row.n };
    db.close();
  } catch (err) {
    checks.db = { ok: false, error: err.message };
  }

  // Check migrations
  try {
    const migrationsDir = path.join(__dirname, 'migrations');
    const fs = require('fs');
    const onDisk = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.js')).length;
    checks.migrations = { ok: true, total: onDisk };
  } catch (err) {
    checks.migrations = { ok: false, error: err.message };
  }

  // Check the editing schema (G1.1, spec §5.20): every table, column and index the
  // migrations since 053 add. checks.migrations only counts files, so a never-throw
  // migration that failed would otherwise show only as save errors.
  try {
    const Database = require('better-sqlite3');
    const { checkSchema } = require('./lib/schemaHealth');
    const db = new Database(require('./lib/dbPath')(), { readonly: true, fileMustExist: true });
    try {
      checks.schema = checkSchema(db);
    } finally {
      db.close();
    }
  } catch (err) {
    // The database could not be opened: checkSchema's own error shape.
    checks.schema = { ok: false, missing: null, error: err.code || err.name };
  }

  // Check books loaded
  checks.books = { ok: VALID_BOOKS.length > 0, count: VALID_BOOKS.length, list: VALID_BOOKS };

  // Check auth configured
  checks.auth = { ok: !!process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32 };

  // Check off-box backup heartbeat (Track A, Task A3) — surfaces a
  // silently-stopped backup-db.sh cron instead of it being discovered in a
  // disaster. Missing heartbeat => stale (handled by the helper).
  try {
    const {
      computeOffboxBackupHealth,
      DEFAULT_STALE_HOURS: OFFBOX_DEFAULT_STALE_HOURS,
    } = require('./lib/offboxBackupHealth');
    const fs = require('fs');
    let hbMtime = null;
    try {
      const hb = path.join(__dirname, '..', 'pipeline-output', 'backups', '.last-offbox-backup');
      hbMtime = fs.statSync(hb).mtimeMs;
    } catch {
      /* missing heartbeat => stale, handled by the helper */
    }
    const offbox = computeOffboxBackupHealth({
      heartbeatMtimeMs: hbMtime,
      nowMs: Date.now(),
      staleHours: Number(process.env.OFFBOX_BACKUP_STALE_HOURS) || OFFBOX_DEFAULT_STALE_HOURS,
    });
    // Spread {age_hours, stale} and add `ok` so this check gates `allOk` the
    // same way every other check here does — a stale/missing heartbeat must
    // flip overall status to "degraded", not just report a silent field.
    checks.offbox_backup = { ...offbox, ok: !offbox.stale };
  } catch (err) {
    checks.offbox_backup = { ok: false, error: err.message };
  }

  // Locked off-box copies (G1.20): is the oldest copy still inside the 12-month
  // lock? Missing status file => not-configured (ok) until the locked remote is
  // set up. Public endpoint: state only, never an error message.
  // Only a missing file is not-configured; one that exists and cannot be read is unreadable (the helper decides).
  try {
    const { readLockedBackupHealthFile } = require('./lib/lockedBackupHealth');
    const { DEFAULT_STALE_HOURS: LOCKED_DEFAULT_STALE_HOURS } = require('./lib/offboxBackupHealth');
    checks.offbox_backup_cap = readLockedBackupHealthFile({
      statusFile: path.join(
        __dirname,
        '..',
        'pipeline-output',
        'backups',
        '.offbox-locked-status.json'
      ),
      nowMs: Date.now(),
      staleHours: Number(process.env.OFFBOX_BACKUP_STALE_HOURS) || LOCKED_DEFAULT_STALE_HOURS,
    });
  } catch {
    checks.offbox_backup_cap = { ok: false, state: 'unavailable' };
  }

  // Check content-backup heartbeat (register C11(b)). scripts/git-backup.sh
  // is the ONLY route by which reviewed translations reach GitHub, and its
  // failures were previously invisible: it wrote `error` into a gitignored
  // backup-status.json that nothing read, with no MAILTO on the cron. The
  // heartbeat is written only on healthy runs, so staleness is the alarm.
  try {
    const { readContentBackupHealth, DEFAULT_STALE_HOURS } = require('./lib/contentBackupHealth');
    checks.content_backup = readContentBackupHealth({
      projectRoot: path.join(__dirname, '..'),
      nowMs: Date.now(),
      // The default lives in the lib, next to the comment explaining why it
      // is 6 (two missed 2 h cycles + margin). Repeating the literal here
      // would let the two drift apart silently.
      staleHours: Number(process.env.CONTENT_BACKUP_STALE_HOURS) || DEFAULT_STALE_HOURS,
    });
  } catch (err) {
    checks.content_backup = { ok: false, error: err.message };
  }

  // Check glossary-export heartbeat (register C14). The export is meant to run
  // from scripts/git-backup.sh in a contained way — a failure must not abort
  // the content backup — so this is the only place a persistently failing
  // export becomes visible. ./scripts/deploy.sh prints every not-ok check.
  try {
    const {
      readGlossaryExportHealth,
      DEFAULT_STALE_HOURS,
      DEFAULT_REFUSAL_STALE_DAYS,
    } = require('./lib/glossaryExportHealth');
    checks.glossary_export = readGlossaryExportHealth({
      projectRoot: path.join(__dirname, '..'),
      nowMs: Date.now(),
      staleHours: Number(process.env.GLOSSARY_EXPORT_STALE_HOURS) || DEFAULT_STALE_HOURS,
      // A book that has been REFUSING this long is no longer a guard doing its
      // job, it is unattended work (decision D6). The refusal itself does not
      // flip `ok` — only its age does. Defaults live in the lib, beside the
      // comments explaining the numbers; repeating a literal here would let
      // the two drift apart silently.
      refusalStaleDays:
        Number(process.env.GLOSSARY_REFUSAL_STALE_DAYS) || DEFAULT_REFUSAL_STALE_DAYS,
    });
  } catch (err) {
    checks.glossary_export = { ok: false, error: err.message };
  }

  // The editing tool's retention dates (G1.15(b), spec §4.6): not ok when a step has been due and unrecorded past two
  // backup cycles, or while a refusal for continued use stands. No table, reason or count: the endpoint is public.
  // While a step is due the answer is kept for a few minutes (the final review's I-1: each survey costs 0.10-0.15 s).
  try {
    const Database = require('better-sqlite3');
    const { readRetentionHealthCached, DEFAULT_STALE_HOURS } = require('./lib/retentionHealth');
    const dbPath = require('./lib/dbPath')();
    checks.retention = readRetentionHealthCached({
      key: dbPath,
      open: () => new Database(dbPath, { readonly: true, fileMustExist: true }),
      nowMs: Date.now(),
      staleHours: Number(process.env.RETENTION_STALE_HOURS) || DEFAULT_STALE_HOURS,
    });
  } catch (err) {
    checks.retention = { ok: false, error: err.code || err.name };
  }

  // The research file (G1.2, spec §5.20): { ok, reason } and nothing else — this endpoint is public, and a count of
  // anything research-related would tell the world that someone consented or withdrew.
  checks.research_db = require('./services/researchHealthNow').researchHealthNow();

  const allOk = Object.values(checks).every((c) => c.ok);

  res.json({
    status: allOk ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    version: serverVersion,
    checks,
  });
});

// API documentation
app.get('/api', (req, res) => {
  res.json({
    name: 'Námsbókasafn Editorial API',
    version: serverVersion,
    status: 'ok',
    health: '/api/health',
    documentation: 'https://github.com/SigurdurVilhelmsson/namsbokasafn-efni',
  });
});

// The JSON 404 for an /api path no route above answers (§C310, middleware/apiNotFound.js). It must
// sit above the views router, whose catch-all answers every path that reaches it with the HTML page.
app.use('/api/*path', apiNotFound);

// HTML Views (must be after API routes)
app.use('/', viewRoutes);

// The last error handler: middleware/errorHandler.js, moved there unchanged so a test can
// mount the real one (__tests__/multerUploadRoutes.test.js).
app.use(errorHandler);

// Start server
const server = app.listen(PORT, HOST, () => {
  console.log('');
  console.log('═'.repeat(55));
  console.log(`Námsbókasafn Editorial Server v${serverVersion}`);
  console.log('═'.repeat(55));
  console.log('');
  log.info({ host: HOST, port: PORT }, 'Server started');
  console.log('');
  console.log('Editorial Workflow:');
  console.log('  /editor           Segment editor (Pass 1)');
  console.log('  /localization     Localization editor (Pass 2)');
  console.log('  /terminology      Terminology manager');
  console.log('  /progress         Editorial progress dashboard');
  console.log('');
  console.log('Administration:');
  console.log('  /admin            User & book management');
  console.log('  /library          Book & chapter overview');
  console.log('');
  console.log('Press Ctrl+C to stop');
  console.log('');

  // Refresh VALID_BOOKS from DB so newly registered books are accessible
  try {
    const Database = require('better-sqlite3');
    const dbPath = require('./lib/dbPath')();
    const db = new Database(dbPath, { readonly: true });
    refreshValidBooks(db);
    db.close();
    log.info({ books: VALID_BOOKS }, 'Active books loaded');
  } catch {
    // DB may not exist yet on first run — defaults are fine
  }

  // Start the daily reviewer-queue digest scheduler (no-op under test).
  try {
    require('./services/teamDigestService').startScheduler();
  } catch (err) {
    log.error({ err }, 'Failed to start review-digest scheduler');
  }
});

// Graceful shutdown — let in-flight requests complete before exiting
function gracefulShutdown(signal) {
  log.info({ signal }, 'Shutting down gracefully');
  server.close(() => {
    log.info('All connections closed, exiting');
    process.exit(0);
  });
  // Force exit after 10 seconds if connections don't close
  setTimeout(() => {
    log.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;
