// @ts-check
/**
 * Pick a real, editable segment out of a module at run time.
 *
 * WHY (C2): specs used to invent segment ids like `m68664:para:test-persist`.
 * That worked until the SR-OOS-2 backstop (2026-07-12) started resolving the
 * segment against the SERVER-loaded baseline before saving — invented ids now
 * 404, and `editor-workflow` + `ux-phase2` sat red on `main` for two weeks. A
 * hardcoded id is a standing bet that fixture content never moves; this helper
 * takes the bet off the table by reading the module the server actually serves.
 *
 * TWO INDEPENDENT CONSTRAINTS ARE ENCODED HERE.
 *
 * 1. The edit must survive the backstop. It re-runs `validateStructure` against
 *    its own baseline, so an edit that loses a structural marker is rejected
 *    with 400. Appending to the live baseline preserves every marker already in
 *    it — but it cannot conjure a marker that EN carries and the MT baseline
 *    dropped (`[[MATH:1]]`, `[#xref]`, `[doc#id]`, `[[MEDIA:1]]`). So candidates
 *    are screened with the REAL validator against the EXACT bytes that will be
 *    POSTed, not a hand-rolled regex approximation. New backstop rules are
 *    honoured automatically.
 *
 * 2. Sibling specs must not collide. `books/__e2e-fixture__` holds two modules
 *    and Playwright runs spec FILES in parallel, so several suites edit
 *    `m68664` at once. The claims as of 2026-07-25 (✏️ 2026-12-06: concurrent-editing and editor-lifecycle
 *    moved, and acceptance.spec.js's keyboard-stream row added; see the note below the table):
 *
 *      | spec                        | selector                     | resolves to     |
 *      |-----------------------------|------------------------------|-----------------|
 *      | concurrent-editing.spec.js  | `pickPastReservedBlock(…, 'concurrent-editing')` | first row past MTA-R3's block |
 *      | editor-lifecycle.spec.js    | `pickPastReservedBlock(…, 'editor-lifecycle')`, every test | second row past MTA-R3's block |
 *      | drafts-per-person.spec.js   | `pickPastReservedBlock(…, 'drafts-per-person')`, every test | third row past MTA-R3's block |
 *      | acceptance.spec.js          | `.btn-accept` `.last()`      | last segment    |
 *      | acceptance.spec.js (:50)    | Ctrl+Shift+Enter: the first virgin row | the first unhandled row, never past `MTA_R3_ROWS.before` |
 *      | segment-editor.spec.js      | literal id                   | `…:abstract:auto-2` |
 *      | served-base-client.spec.js  | virgin rows nearest the middle | mid-module rows |
 *      | unsaved-text.spec.js        | virgin rows nearest the three-quarter point (its freeRow 0..13) | third-quarter rows |
 *      | acceptance.spec.js (MTA-R3) | literal ids, `MTA_R3_ROWS`   | three consecutive first-quarter rows |
 *      | confirm-row-you-are-in.spec.js | the first six para rows and the first title row that take its suffix | first-quarter rows, read only |
 *      | edit-box-grows.spec.js      | the first virgin rows from index 27 on (`FIRST_OWN_INDEX`) | second-quarter rows, read only |
 *      | long-rows.spec.js           | Ctrl+Shift+Enter: the stream's first row, painted, never confirmed | a first-quarter row, read only |
 *
 *    ✏️ 2026-11-17 (register §C230): MTA-R3 used to take the first row offering "Staðfesta MT", which on the
 *    fixture is the same row this helper picks for editor-workflow and ux-phase2. When the two ran at the same
 *    moment, MTA-R3 rejected editor-workflow's edit. It now owns `MTA_R3_ROWS`, and `chooseSegment` never returns
 *    them.
 *
 *    ✏️ 2026-12-06 (register §C153): acceptance.spec.js:50's keyboard stream accepts the first virgin row, which on
 *    the fixture is the first segment unless a sibling has already handled it. concurrent-editing used to edit the
 *    first segment too. When its edit landed after :50's acceptance and before :173's cleanup clicked that row's
 *    revoke, the edit superseded the acceptance, the revoke got 400 ("Acceptance is not active"), and :173 failed.
 *    The stream walks in document order and cannot get past `MTA_R3_ROWS.before`, which is keyboard-acceptable and
 *    written only by MTA-R3, after :50. So concurrent-editing now takes the first `chooseSegment` row past the
 *    reserved block (`rowsThroughReservedBlock`). editor-lifecycle's first-segment edit can still meet :50's
 *    acceptance the same way; that is not fixed here.
 *    ✏️ Later the same day: it is now. editor-lifecycle saved on `.btn-edit` `.first()`, the first segment, as the
 *    same admin (99999) acceptance uses; an accepted row keeps its "Breyta" button, so that save superseded :50's
 *    acceptance too (reproduced: save 200, revoke 400). Every one of its tests now uses its own row past the
 *    block. The specs that write there take their rows by named claim (`PAST_BLOCK_CLAIMS`,
 *    `pickPastReservedBlock`), so no two share one: every admin login is `test-admin`, concurrent-editing's two
 *    users included, and editor-lifecycle's last test reads and deletes the test-admin edits on its row.
 *
 *    ✏️ 2026-12-11 (§C218): drafts-per-person.spec.js takes the third claim. Its queue test's control saves a real
 *    edit there as its own person A (ids 30000-31999, `e2e-drafts-a-…`), and an afterEach deletes it (asserted);
 *    its other tests write nothing to the server.
 *
 *    unsaved-text.spec.js also owns user ids 88710 and 88711. It writes real rows in two tests
 *    only and deletes them in an afterEach; everything else it does is a stub.
 *
 *    confirm-row-you-are-in.spec.js (IR-03, IR-04) writes nothing to the server: every accept and save is a stub,
 *    and it serves `m68664` to its own page alone as its seven rows, with the edits and acceptances it plants in
 *    place of the server's. It also opens `m68663`, reading only, and owns user id 88640.
 *
 *    escape-order.spec.js (IR-06) saves, accepts and reviews nothing on the server: it serves `efnafraedi-2e`'s
 *    m68664 (the unit term-popup.spec.js reads, where the seeded glossary terms are) to its own page alone with no
 *    edits or acceptances and one planted discuss edit, stubs the version list and the thread, and owns user id
 *    88650. Its unit GETs still reach the server, which records a served version of any text it has not served.
 *
 *    enter-opens-row.spec.js (IR-12) writes nothing to the server: it serves `m68664` of the fixture book to its own
 *    page alone with its edits and acceptances replaced by three planted edits (another editor's pending, an applied
 *    approval, the reader's own rejected one), records and refuses every write the page sends, and owns user id 88660.
 *
 *    edit-box-grows.spec.js (IR-02, IR-05, IR-08) saves and accepts nothing on the server: every save is a stub, and
 *    its long texts come from rewriting the unit GET on its own page alone. Its rows are the first virgin rows of
 *    `m68664` from index 27 on (`FIRST_OWN_INDEX`, `ownRows`), and it owns user id 88612.
 *
 *    long-rows.spec.js (IR-07) saves and accepts nothing on the server: one Ctrl+Shift+Enter on a page with no
 *    highlight paints the stream's first row and confirms nothing, its long texts come from rewriting the unit GET
 *    on its own page alone, and it owns user id 88607.
 *
 *    Hence: never the first segment, never the last, plus a caller-supplied
 *    `exclude` for id-pinned claims. Uniqueness across runs lives in the
 *    CONTENT (the caller's suffix), never in the id.
 *
 *    A whole chapter of a real book can be reserved too:
 *
 *      | spec                        | reserved                     | why             |
 *      |-----------------------------|------------------------------|-----------------|
 *      | suggestion-view.spec.js     | `efnafraedi-2e` chapter 2, and user id 90123 | G1.23 |
 *      | editor-workflow.spec.js     | `efnafraedi-2e` chapter 4 (m68710), and user id 88001 | G1.13 |
 *      | ux-phase2.spec.js (M5)      | `efnafraedi-2e` chapter 6 (m68729), and user id 88010 | G1.13 |
 *      | unit-review.spec.js         | `efnafraedi-2e` unit m68704 (chapter 3) | G1.21/s25 |
 *
 *    unit-review.spec.js also owns the fixture book's third unit, m68670, which was added for it: its review
 *    bar approves every waiting edit shown in a unit, so it cannot share one. No other spec may write there.
 *
 *    The two G1.13 rows: chemistry is always assignment-enforced, so a plain editor saves there only
 *    through a users row and a chapter assignment (seed-fixture.js). Such a user's first serve opens the
 *    module, and an opened module gets suggestions for every viewer once the view is on, so each owns a
 *    module that no other spec serves.
 *
 *    That spec's rejections, left-open closures and approvals in chapter 2 are
 *    permanent for the run's DB, and its eligibility checks need m68684 and
 *    m68693 to open only when ITS dedicated editor serves them (the one users
 *    row with a chapter assignment, seeded by seed-fixture.js under provider
 *    id 90123). No other spec may edit, accept or approve in that chapter, or
 *    log in with that id.
 *
 * @see docs/plans/2026-07-25-c2-playwright-red-handoff.md
 */

const segmentValidation = require('../../public/js/segment-validation');

/**
 * Would appending `suffix` to this segment's baseline survive the route's
 * structural-marker backstop? Uses the same function the route calls.
 *
 * @param {{en?: string, is?: string}} segment
 * @param {string} suffix
 * @returns {boolean}
 */
function isAppendSafe(segment, suffix) {
  // `validateStructure` returns `blocked: null` — not `[]` — when clean.
  const { blocked } = segmentValidation.validateStructure(
    segment.en,
    segment.is,
    `${segment.is}${suffix}`
  );
  return !blocked;
}

/**
 * @typedef {object} PickedSegment
 * @property {string} segmentId       Real id, as the server knows it.
 * @property {string} en              English source (for assertions/debugging).
 * @property {string} originalContent The live baseline — send this as `originalContent`.
 * @property {string} editedContent   Baseline + suffix — send this as `editedContent`.
 * @property {string|undefined} baseSha256 The served hash — send it as `baseSha256`
 *                                 (G1.1, spec §5.6).
 */

/**
 * The three consecutive rows of the E2E fixture's m68664 that acceptance.spec.js's MTA-R3 owns (register §C230).
 * It gives `target` a rejected edit, accepts `before`, and expects the stream cursor to land on `after`, so the three
 * must stay consecutive: e2eSegmentPicker.test.js checks that against the committed fixture. No other spec may
 * write to them, and chooseSegment never returns them.
 */
const MTA_R3_ROWS = Object.freeze({
  before: 'm68664:para:fs-idm148555376',
  target: 'm68664:para:fs-idm148595088',
  after: 'm68664:para:fs-idp130311264',
});
const RESERVED_ROWS = Object.freeze(Object.values(MTA_R3_ROWS));

/**
 * Every segment id up to and including MTA-R3's last reserved row, in document order. Pass it as `chooseSegment`'s
 * `exclude` to pick a row past the reserved block (register §C153, 2026-12-06): acceptance.spec.js:50's keyboard
 * stream accepts the first virgin row and cannot get past `MTA_R3_ROWS.before`, so a row past the block is out of
 * its reach. e2eSegmentPicker.test.js pins that concurrent-editing's row lands there on the committed fixture.
 *
 * @param {Array<{segmentId: string}>} segments in document order, as the module GET serves them
 * @returns {string[]}
 * @throws if MTA-R3's rows are not among `segments`
 */
function rowsThroughReservedBlock(segments) {
  const ids = segments.map((s) => s.segmentId);
  const at = ids.indexOf(MTA_R3_ROWS.after);
  if (at < 0) {
    throw new Error(
      `rowsThroughReservedBlock: MTA-R3's rows (${MTA_R3_ROWS.after}) are not among these ${ids.length} segments`
    );
  }
  return ids.slice(0, at + 1);
}

/**
 * Choose an append-safe segment that no sibling spec claims (and never one of `MTA_R3_ROWS`).
 *
 * @param {Array<{segmentId: string, en?: string, is?: string, baseSha256?: string}>} segments
 * @param {{suffix: string, exclude?: string[], requireBaseSha256?: boolean}} options
 *   `suffix` — run-unique text appended to the baseline; also the exact bytes
 *   screened for backstop safety. `exclude` — segment ids other specs pin.
 *   `requireBaseSha256` — only a segment the module GET served with a hash: the
 *   save route refuses a body without one (G1.1, spec §5.6), and the route
 *   sends none for a duplicated id.
 * @returns {PickedSegment}
 * @throws  If no segment qualifies — never returns undefined, because a silent
 *          miss here reappears downstream as an inscrutable 404.
 */
function chooseSegment(segments, options = {}) {
  const { suffix, exclude = [], requireBaseSha256 = false } = options;

  if (!Array.isArray(segments)) {
    throw new Error(
      `chooseSegment: expected an array of segments, got ${Object.prototype.toString.call(segments)}`
    );
  }
  if (typeof suffix !== 'string' || suffix.length === 0) {
    throw new Error('chooseSegment: a non-empty `suffix` is required (run-unique edit content)');
  }

  const lastIndex = segments.length - 1;
  const candidate = segments.find(
    (segment, index) =>
      index !== 0 &&
      index !== lastIndex &&
      typeof segment.is === 'string' &&
      segment.is.length > 0 &&
      !exclude.includes(segment.segmentId) &&
      !RESERVED_ROWS.includes(segment.segmentId) &&
      (!requireBaseSha256 || /^[0-9a-f]{64}$/.test(segment.baseSha256 || '')) &&
      isAppendSafe(segment, suffix)
  );

  if (!candidate) {
    throw new Error(
      `chooseSegment: no append-safe segment among ${segments.length} ` +
        `(first and last are reserved for sibling specs` +
        `${exclude.length ? `; excluded: ${exclude.join(', ')}` : ''}` +
        `${requireBaseSha256 ? '; a served baseSha256 is required' : ''}). ` +
        `The fixture may have been regenerated — see server/e2e/helpers/segments.js.`
    );
  }

  return {
    segmentId: candidate.segmentId,
    en: candidate.en,
    originalContent: candidate.is,
    editedContent: `${candidate.is}${suffix}`,
    baseSha256: candidate.baseSha256,
  };
}

/**
 * Load a module through the real API and choose a segment from it.
 *
 * @param {{get: (url: string) => Promise<any>}} request Playwright `page.request`.
 * @param {{book: string, chapter: string|number, moduleId: string,
 *          suffix: string, exclude?: string[]}} options
 * @returns {Promise<PickedSegment>}
 */
async function pickEditableSegment(request, options) {
  const { book, chapter, moduleId, suffix, exclude } = options;
  const url = `/api/segment-editor/${book}/${chapter}/${moduleId}`;

  const res = await request.get(url);
  if (!res.ok()) {
    // Body included so a CI-only failure is diagnosable without a rerun.
    throw new Error(`pickEditableSegment: GET ${url} → ${res.status()}\n${await res.text()}`);
  }

  const data = await res.json();
  // It reads the route, which sends the served hash, and every save it feeds must echo one.
  return chooseSegment(data.segments, { suffix, exclude, requireBaseSha256: true });
}

// `isAppendSafe` is deliberately NOT exported. Exposed, it reads as a supported
// pre-screen, and a future spec calling it directly would skip the first/last
// and `exclude` guards that make a pick collision-safe — reintroducing the very
// sibling-spec overlap the ownership table above exists to prevent.
/**
 * The specs that write to a row past MTA-R3's reserved block on the E2E fixture's m68664, in claim order (register
 * §C153, 2026-12-06). Each gets its own row; see pickPastReservedBlock.
 */
const PAST_BLOCK_CLAIMS = Object.freeze([
  'concurrent-editing',
  'editor-lifecycle',
  'drafts-per-person',
]);

/**
 * The row a spec owns past MTA-R3's reserved block, out of acceptance.spec.js:50's reach: claim k gets the
 * (k+1)th `chooseSegment` row past the block (served hash required), so no two claims share a row. The earlier
 * claims are walked with this caller's `suffix`, so two claims could meet only where a row's append-safety
 * depends on the suffix; e2eSegmentPicker.test.js pins on the committed fixture that each spec's real suffix gives
 * the same walk and different rows.
 *
 * @param {Array<{segmentId: string, en?: string, is?: string, baseSha256?: string}>} segments in document order,
 *   as the module GET serves them
 * @param {string} claim one of PAST_BLOCK_CLAIMS
 * @param {{suffix: string}} options the text the spec appends, screened for backstop safety
 * @returns {PickedSegment}
 * @throws on an unknown claim, or when the rows past the block run out
 */
function pickPastReservedBlock(segments, claim, { suffix }) {
  const k = PAST_BLOCK_CLAIMS.indexOf(claim);
  if (k < 0) {
    throw new Error(
      `pickPastReservedBlock: unknown claim "${claim}"; add it to PAST_BLOCK_CLAIMS (${PAST_BLOCK_CLAIMS.join(', ')})`
    );
  }
  const exclude = rowsThroughReservedBlock(segments);
  let picked;
  for (let i = 0; i <= k; i++) {
    picked = chooseSegment(segments, { suffix, exclude, requireBaseSha256: true });
    exclude.push(picked.segmentId);
  }
  return picked;
}

module.exports = {
  chooseSegment,
  pickEditableSegment,
  MTA_R3_ROWS,
  rowsThroughReservedBlock,
  PAST_BLOCK_CLAIMS,
  pickPastReservedBlock,
};
