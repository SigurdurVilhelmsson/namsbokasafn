// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { errorNotices } = require('./helpers/error-notices');
const { openMenu } = require('./helpers/toolbar');

/**
 * "Vista + Birta" shows a failed run's whole output (register §C153, [USER]'s answer to P7, 2026-12-06: a visible
 * "show output" control on the failed badge).
 *
 * Before this, a failed run put its error and only the job's last six output lines into the badge's hover title. A
 * thrown FAILED's reason sits above a stack trace and the summary lines, so it never reached those six. The control
 * opens the job's whole output, as the pipeline panel prints it.
 *
 * The server is mocked: apply-status (so the button is enabled), apply-and-render, and the job poll. An unmocked run
 * would apply edits and spawn the real inject and render. So this spec tests the client alone; #930's server half,
 * which puts the failed step's output in the job, has its own test (server/__tests__/pipelineFailureOutput.test.js).
 *
 * The last describe block covers the publish poll on a unit switch (§C153, found while building P7). Opening another
 * unit happens in-page, and the poll's timer used to stop only when the job ended. So a run started on one unit painted
 * its result on the next unit's apply panel: its output behind the control, and that unit's buttons enabled. The two
 * blocks after it cover the pipeline panel, and the answer to a run's start request landing after the unit was left.
 */

const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const JOB_ID = 'e2e-c153-apply-render-output';

// The reason sits above a stack trace and the summary lines, as a thrown FAILED's does under --verbose, and it carries
// a tag, so text written as HTML would lose it.
const REASON = 'm68664: FAILED — marker residue <term>pH</term> left in para-00007';
const OUTPUT = [
  '=== Phase 1: Inject ===',
  'Injecting chapter 1 (faithful)...',
  REASON,
  '    at injectModule (tools/cnxml-inject.js:1:1)',
  '    at main (tools/cnxml-inject.js:2:1)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
  '',
  'Summary: 0 injected, 1 failed',
  'Fidelity summary: 0 perfect',
  'Done.',
];
const ERROR = 'Inject failed: Process exited with code 1';
const FAILED_JOB = {
  id: JOB_ID,
  type: 'pipeline',
  status: 'failed',
  phase: 'inject',
  output: OUTPUT,
  error: ERROR,
};
const COMPLETED_JOB = {
  id: JOB_ID,
  type: 'pipeline',
  status: 'completed',
  phase: 'done',
  output: [],
  error: null,
};
// What the pipeline panel prints for a failed job.
const WHOLE_OUTPUT = `${OUTPUT.join('\n')}\nError: ${ERROR}`;

const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

/**
 * Mock the three calls before the page loads. `jobs` is the sequence of job states the poll returns, one per run.
 * @returns {Promise<{ runs: number }>} counts the apply-and-render requests the page sent
 */
async function mockServer(page, jobs) {
  const seen = { runs: 0 };
  await page.route(`**${MODULE_URL}/apply-status`, (route) =>
    route.fulfill({
      json: {
        held: null,
        unapplied_count: 1,
        unapplied_acceptances: 0,
        total_approved: 1,
        can_rebuild: false,
        applied_acceptances: 0,
      },
    })
  );
  await page.route(`**${MODULE_URL}/apply-and-render`, (route) => {
    seen.runs += 1;
    return route.fulfill({
      json: { success: true, applied: { appliedCount: 1, acceptedCount: 0 }, jobId: JOB_ID },
    });
  });
  await page.route(`**/api/pipeline/jobs/${JOB_ID}`, (route) =>
    route.fulfill({ json: { job: jobs[Math.min(seen.runs, jobs.length) - 1] } })
  );
  return seen;
}

async function openModule(page) {
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
  await expect(page.locator('#btn-apply-render')).toBeEnabled();
}

const control = (page) => page.locator('#btn-apply-output');
const box = (page) => page.locator('#apply-output');
const boxText = (page) => box(page).evaluate((el) => el.textContent);

test.describe('"Vista + Birta" shows a failed run\'s whole output (§C153, P7)', () => {
  test('precondition: the reason is not in the last six lines the hover title already shows', () => {
    expect(OUTPUT.slice(-6)).not.toContain(REASON);
  });

  test('a failed run shows a visible control that opens and closes the whole output', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const seen = await mockServer(page, [FAILED_JOB]);
    await openModule(page);

    await expect(control(page)).toHaveCount(1);
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(control(page)).toBeHidden();
    await expect(box(page)).toBeHidden();

    await openMenu(page, 'manage');
    await page.locator('#btn-apply-render').click();
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.phaseFailed('inject'), {
      timeout: 10000,
    });
    expect(seen.runs).toBe(1);

    await expect(control(page)).toBeVisible();
    await expect(control(page)).toHaveText(UI.apply.showOutput);
    await expect(control(page)).toHaveAttribute('aria-expanded', 'false');
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(box(page)).toBeHidden();

    await control(page).click();
    await expect(box(page)).toBeVisible();
    await expect(control(page)).toHaveText(UI.apply.hideOutput);
    await expect(control(page)).toHaveAttribute('aria-expanded', 'true');
    expect(await boxText(page)).toBe(WHOLE_OUTPUT);

    await control(page).click();
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(box(page)).toBeHidden();
    await expect(control(page)).toHaveText(UI.apply.showOutput);
    await expect(control(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('control: a successful run shows no control', async ({ page }) => {
    await loginAs(page, 'admin');
    const seen = await mockServer(page, [COMPLETED_JOB]);
    await openModule(page);

    await openMenu(page, 'manage');
    await page.locator('#btn-apply-render').click();
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.saveAndRenderDone, {
      timeout: 10000,
    });
    expect(seen.runs).toBe(1);

    await expect(control(page)).toHaveCount(1);
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(control(page)).toBeHidden();
    await expect(box(page)).toBeHidden();
  });

  test("a later successful run leaves none of the failed run's output", async ({ page }) => {
    await loginAs(page, 'admin');
    const seen = await mockServer(page, [FAILED_JOB, COMPLETED_JOB]);
    await openModule(page);

    await openMenu(page, 'manage');
    await page.locator('#btn-apply-render').click();
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.phaseFailed('inject'), {
      timeout: 10000,
    });
    expect(seen.runs).toBe(1);
    await expect(control(page)).toBeVisible();
    await control(page).click();
    await expect(box(page)).toBeVisible();

    await expect(page.locator('#btn-apply-render')).toBeEnabled();
    await openMenu(page, 'manage');
    await page.locator('#btn-apply-render').click();
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.saveAndRenderDone, {
      timeout: 10000,
    });
    expect(seen.runs).toBe(2);

    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(control(page)).toBeHidden();
    await expect(box(page)).toBeHidden();
    expect(await boxText(page)).toBe('');
  });
});

// A unit the editor opens next. Many specs serve it; this one only reads it, and its apply-status is mocked.
const OTHER_MODULE = 'm68663';
const OTHER_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${OTHER_MODULE}`;
const RUNNING_JOB = {
  id: JOB_ID,
  type: 'pipeline',
  status: 'running',
  phase: 'inject',
  output: ['=== Phase 1: Inject ==='],
  error: null,
};
// The poll's interval is 1.5 s (segment-editor.js); this is long enough for two of its ticks.
const TWO_POLL_TICKS_MS = 4000;
// "Vista"'s answer when it saves.
const SAVED = { json: { success: true, appliedCount: 1, acceptedCount: 0 } };
// A unit's apply-status answer with `unapplied` approved edits waiting.
const applyStatus = (unapplied) => ({
  held: null,
  unapplied_count: unapplied,
  unapplied_acceptances: 0,
  total_approved: unapplied,
  can_rebuild: false,
  applied_acceptances: 0,
});

/**
 * The first unit can be published; the other has nothing to apply, so its buttons stay disabled. The job poll answers
 * RUNNING until `ctl.switched` is set, then FAILED. Setting `ctl.hold` to a function hands it the next poll's route
 * unanswered, to be answered later; `ctl.holdStart` does the same for the next apply-and-render or "Vista" (apply)
 * request. Each unit's apply-status requests are counted, and `ctl.holdStatusA` hands over the first unit's next one
 * unanswered. Once `ctl.completed` is set the job poll answers COMPLETED; once `ctl.lost` is set every poll fails (503).
 */
async function mockTwoUnits(page) {
  const ctl = {
    runs: 0,
    polls: 0,
    pollsAfterSwitch: 0,
    switched: false,
    hold: null,
    holdStart: null,
    saves: 0,
    statusA: 0,
    statusB: 0,
    holdStatusA: null,
    completed: false,
    lost: false,
  };
  await page.route(`**${MODULE_URL}/apply-status`, (route) => {
    ctl.statusA += 1;
    if (ctl.holdStatusA) {
      const take = ctl.holdStatusA;
      ctl.holdStatusA = null;
      take(route);
      return;
    }
    return route.fulfill({ json: applyStatus(1) });
  });
  await page.route(`**${OTHER_URL}/apply-status`, (route) => {
    ctl.statusB += 1;
    return route.fulfill({ json: applyStatus(0) });
  });
  await page.route(`**${MODULE_URL}/apply`, (route) => {
    ctl.saves += 1;
    if (ctl.holdStart) {
      const take = ctl.holdStart;
      ctl.holdStart = null;
      take(route);
      return;
    }
    return route.fulfill(SAVED);
  });
  await page.route(`**${MODULE_URL}/apply-and-render`, (route) => {
    ctl.runs += 1;
    if (ctl.holdStart) {
      const take = ctl.holdStart;
      ctl.holdStart = null;
      take(route);
      return;
    }
    return route.fulfill({
      json: { success: true, applied: { appliedCount: 1, acceptedCount: 0 }, jobId: JOB_ID },
    });
  });
  await page.route(`**/api/pipeline/jobs/${JOB_ID}`, (route) => {
    ctl.polls += 1;
    if (ctl.switched) ctl.pollsAfterSwitch += 1;
    if (ctl.hold) {
      const take = ctl.hold;
      ctl.hold = null;
      take(route);
      return;
    }
    if (ctl.lost)
      return route.fulfill({ status: 503, json: { error: 'e2e-c153: the job poll failed' } });
    const job = ctl.completed ? COMPLETED_JOB : ctl.switched ? FAILED_JOB : RUNNING_JOB;
    return route.fulfill({ json: { job } });
  });
  return ctl;
}

/** Start a run and wait until the poll has painted a running phase: the poll is live. */
async function startRun(page, ctl) {
  await openMenu(page, 'manage');
  await page.locator('#btn-apply-render').click();
  await expect(page.locator('#apply-badge')).toHaveText(UI.apply.renderPhase('inject'), {
    timeout: 10000,
  });
  expect(ctl.runs).toBe(1);
  expect(ctl.polls).toBeGreaterThan(0);
}

/** Back to the module list, then open the other unit, as an editor does, and wait until its apply panel has loaded. */
async function switchToOtherUnit(page) {
  await page.locator('#btn-back').click();
  const card = page.locator(`.module-card[data-module-id="${OTHER_MODULE}"]`);
  await expect(card).toBeVisible({ timeout: 10000 });
  const background = Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${OTHER_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${OTHER_URL}/repetitions`)),
  ]);
  await card.click();
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  await expect(page.locator('#apply-status')).toHaveText(UI.apply.noApproved);
}

/**
 * Back to the module list, then open the same unit again. Waits until its rows have loaded and, unless `waitForStatus`
 * is false, until its apply panel has (its "Vista + Birta" enabled).
 */
async function reopenUnit(page, { waitForStatus = true } = {}) {
  await page.locator('#btn-back').click();
  const card = page.locator(`.module-card[data-module-id="${MODULE}"]`);
  await expect(card).toBeVisible({ timeout: 10000 });
  const background = backgroundLoads(page);
  await card.click();
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  if (waitForStatus) await expect(page.locator('#btn-apply-render')).toBeEnabled();
}

/** The other unit's apply panel shows nothing of the first unit's run. */
async function expectNothingOfTheRun(page) {
  await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
  await expect(control(page)).toBeHidden();
  await expect(box(page)).toBeHidden();
  await expect(page.locator('#btn-apply-render')).toBeDisabled();
  await expect(page.locator('#btn-apply')).toBeDisabled();
  await expect(page.locator('#apply-badge')).not.toHaveText(UI.apply.phaseFailed('inject'));
}

test.describe('the publish poll stops when its unit is left (§C153)', () => {
  test('a run that fails after the editor opens another unit paints nothing there, and its poll stops', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);
    await startRun(page, ctl);

    await switchToOtherUnit(page);
    ctl.switched = true; // from here the job answers FAILED
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(ctl.pollsAfterSwitch).toBe(0);
    await expectNothingOfTheRun(page);
  });

  test('a poll answer in flight when the unit is left paints nothing when it lands', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);
    await startRun(page, ctl);

    // Hold the next poll's answer across the switch. Every other poll still answers RUNNING.
    const held = await new Promise((resolve) => {
      ctl.hold = resolve;
    });
    await switchToOtherUnit(page);
    const landed = page.waitForResponse((r) => r.request() === held.request());
    await held.fulfill({ json: { job: FAILED_JOB } });
    await landed;
    await page.waitForTimeout(1000);

    await expectNothingOfTheRun(page);
  });
});

const PIPELINE_JOB_ID = 'e2e-c153-pipeline-panel';

/**
 * The pipeline panel's "Innsetja" on the first unit. Its job poll answers RUNNING; setting `pipe.hold` to a function
 * hands it the next poll's route unanswered, to be answered later. Polls after `pipe.switched` is set are counted.
 * "Innsetja" requests take the answers queued in `pipe.startAnswers` first; then `pipe.holdStart`, like `pipe.hold`,
 * takes the next one unanswered; otherwise a request starts the job. Each request's JSON body is kept in `pipe.bodies`.
 */
async function mockPipelineRun(page) {
  const pipe = {
    runs: 0,
    polls: 0,
    pollsAfterSwitch: 0,
    switched: false,
    hold: null,
    holdStart: null,
    startAnswers: [],
    bodies: [],
  };
  await page.route('**/api/pipeline/inject', (route) => {
    pipe.runs += 1;
    pipe.bodies.push(route.request().postDataJSON());
    if (pipe.startAnswers.length) return route.fulfill(pipe.startAnswers.shift());
    if (pipe.holdStart) {
      const take = pipe.holdStart;
      pipe.holdStart = null;
      take(route);
      return;
    }
    return route.fulfill({ json: { success: true, jobId: PIPELINE_JOB_ID } });
  });
  await page.route(`**/api/pipeline/jobs/${PIPELINE_JOB_ID}`, (route) => {
    pipe.polls += 1;
    if (pipe.switched) pipe.pollsAfterSwitch += 1;
    if (pipe.hold) {
      const take = pipe.hold;
      pipe.hold = null;
      take(route);
      return;
    }
    return route.fulfill({ json: { job: { ...RUNNING_JOB, id: PIPELINE_JOB_ID } } });
  });
  return pipe;
}

const PIPELINE_BUTTONS = ['#btn-inject', '#btn-render', '#btn-pipeline'];

test.describe('the pipeline panel is idle on the next unit (§C153)', () => {
  test('a pipeline answer in flight when the unit is left paints nothing there, and the panel starts idle', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await mockTwoUnits(page); // both units' apply-status
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    // The panel at page load, the state the next unit should find it in.
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(page.locator('#pipeline-badge')).toBeHidden();
    await expect(page.locator('#pipeline-output')).toBeHidden();
    for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeEnabled();

    await openMenu(page, 'manage');
    await page.locator('#btn-inject').click();
    await expect(page.locator('#pipeline-badge')).toHaveText(UI.pipeline.runningPhase('inject'), {
      timeout: 10000,
    });
    expect(pipe.runs).toBe(1);
    for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeDisabled();

    // Hold the next poll's answer across the switch, then answer FAILED.
    const held = await new Promise((resolve) => {
      pipe.hold = resolve;
    });
    await switchToOtherUnit(page);
    pipe.switched = true;
    const landed = page.waitForResponse((r) => r.request() === held.request());
    await held.fulfill({ json: { job: { ...FAILED_JOB, id: PIPELINE_JOB_ID } } });
    await landed;
    // Two ticks, so a poll left running would be counted: a stopped timer's ticks paint nothing, so only the count
    // sees one that was never cleared.
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(pipe.pollsAfterSwitch).toBe(0); // leaving stopped the poll (leaveModule already did)
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(page.locator('#pipeline-badge')).toBeHidden();
    await expect(page.locator('#pipeline-output')).toBeHidden();
    expect(await page.locator('#pipeline-output').evaluate((el) => el.textContent)).toBe('');
    for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeEnabled();
  });
});

// The answer to the request that starts a run, landing after the editor has opened the other unit (§C153, found by
// this branch's review). Leaving stops a poll that is already running; this request had no poll yet to stop.
const CONFIRM_ANSWER = {
  status: 409,
  json: {
    requiresConfirmation: true,
    error: 'Staðfestingar krafist',
    warning: 'Extraction has not been run for this chapter.',
  },
};
const START_FAILED = { status: 500, json: { error: 'e2e-c153: the start request failed' } };

/** Every dialog the page opens, by type; each is accepted, so a confirm goes on to its retry. */
function recordDialogs(page) {
  const dialogs = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    return dialog.accept();
  });
  return dialogs;
}

/**
 * Click `button` with the next start request held by `mock.holdStart` (the dialogs it opens first are accepted),
 * open the other unit, run `onSwitched` if given, then answer the held request with `answer` and wait until the page
 * has it.
 */
async function answerStartAfterSwitch(page, mock, button, answer, onSwitched) {
  const held = new Promise((resolve) => {
    mock.holdStart = resolve;
  });
  await openMenu(page, 'manage');
  await page.locator(button).click();
  const route = await held;
  await switchToOtherUnit(page);
  mock.switched = true; // from here a "Vista + Birta" job poll answers FAILED
  if (onSwitched) onSwitched();
  const landed = page.waitForResponse((r) => r.request() === route.request());
  await route.fulfill(answer);
  await landed;
}

/** The other unit's pipeline panel is as the page loaded it. */
async function expectPipelinePanelIdle(page) {
  await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
  await expect(page.locator('#pipeline-badge')).toBeHidden();
  await expect(page.locator('#pipeline-output')).toBeHidden();
  expect(await page.locator('#pipeline-output').evaluate((el) => el.textContent)).toBe('');
  for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeEnabled();
}

const STARTED = {
  json: { success: true, applied: { appliedCount: 1, acceptedCount: 0 }, jobId: JOB_ID },
};
const PIPELINE_STARTED = { json: { success: true, jobId: PIPELINE_JOB_ID } };

test.describe("an answer to a run's start request after its unit is left paints nothing (§C153)", () => {
  test('"Vista + Birta": a start answered after the switch starts no poll and paints nothing', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);

    await answerStartAfterSwitch(page, ctl, '#btn-apply-render', STARTED);
    expect(ctl.runs).toBe(1);
    // Two ticks: a poll started by the answer would ask for its job, and the job answers FAILED.
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(ctl.polls).toBe(0);
    await expectNothingOfTheRun(page);
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(page.locator('#apply-badge')).toBeHidden();
  });

  test('"Vista + Birta": a start that fails after the switch shows no alert and enables nothing', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    const ctl = await mockTwoUnits(page);
    await openModule(page);

    await answerStartAfterSwitch(page, ctl, '#btn-apply-render', START_FAILED);
    await page.waitForTimeout(1000);

    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expectNothingOfTheRun(page);
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(page.locator('#apply-badge')).toBeHidden();
  });

  test('pipeline: a start answered after the switch starts no poll, and the panel stays idle', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await mockTwoUnits(page); // both units' apply-status
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    await answerStartAfterSwitch(page, pipe, '#btn-inject', PIPELINE_STARTED);
    expect(pipe.runs).toBe(1);
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(pipe.polls).toBe(0);
    await expectPipelinePanelIdle(page);
  });

  test('pipeline: a start that asks for confirmation after the switch asks nothing and sends no retry', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    await answerStartAfterSwitch(page, pipe, '#btn-inject', CONFIRM_ANSWER);
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    expect(pipe.runs).toBe(1); // no retry
    expect(pipe.polls).toBe(0);
    await expectPipelinePanelIdle(page);
  });

  test('pipeline: a start that fails after the switch paints nothing', async ({ page }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    await answerStartAfterSwitch(page, pipe, '#btn-inject', START_FAILED);
    await page.waitForTimeout(1000);

    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expectPipelinePanelIdle(page);
  });

  test('pipeline: a confirmed retry answered after the switch starts no poll', async ({ page }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    pipe.startAnswers.push(CONFIRM_ANSWER); // the first request asks; the confirmed retry is the one held
    await openModule(page);

    await answerStartAfterSwitch(page, pipe, '#btn-inject', PIPELINE_STARTED);
    expect(dialogs).toEqual(['confirm']); // asked on the first unit, before the switch
    expect(pipe.runs).toBe(2);
    await page.waitForTimeout(TWO_POLL_TICKS_MS);

    expect(pipe.polls).toBe(0);
    await expectPipelinePanelIdle(page);
  });

  test('pipeline: a confirmed retry that fails after the switch paints nothing', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    pipe.startAnswers.push(CONFIRM_ANSWER);
    await openModule(page);

    await answerStartAfterSwitch(page, pipe, '#btn-inject', START_FAILED);
    expect(dialogs).toEqual(['confirm']);
    expect(pipe.runs).toBe(2);
    await page.waitForTimeout(1000);

    expect(dialogs).toEqual(['confirm']); // no alert
    await expectPipelinePanelIdle(page);
  });
});

// The same answer when the editor has gone back and opened the same unit again before it lands (§C153, found by this
// branch's review). The unit compares equal, so the run goes on there; leaving had hidden its badge and output and
// enabled its buttons, and polling restores none of them, so the run went on unseen with its buttons enabled.

/**
 * Click `button` with the next start request held by `mock.holdStart` (the dialogs it opens are accepted), go back and
 * open the same unit again, check that leaving hid `badge`, run `onReopened` if given, then answer the held request with
 * `answer` and wait until the page has it.
 */
async function answerStartAfterReopen(
  page,
  mock,
  button,
  badge,
  answer,
  { waitForStatus = true, onReopened } = {}
) {
  const held = new Promise((resolve) => {
    mock.holdStart = resolve;
  });
  await openMenu(page, 'manage');
  await page.locator(button).click();
  const route = await held;
  await reopenUnit(page, { waitForStatus });
  await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
  await expect(page.locator(badge)).toBeHidden(); // precondition: the answer has the run to show again
  if (onReopened) onReopened();
  const landed = page.waitForResponse((r) => r.request() === route.request());
  await route.fulfill(answer);
  await landed;
}

/** The pipeline panel shows the run: its badge and its poll's output, with its buttons disabled. */
async function expectPipelineRunShown(page, pipe) {
  await expect(page.locator('#pipeline-badge')).toHaveText(UI.pipeline.runningPhase('inject'), {
    timeout: 10000,
  });
  await openMenu(page, 'manage');
  await expect(page.locator('#pipeline-badge')).toBeVisible();
  await expect(page.locator('#pipeline-output')).toBeVisible();
  await expect(page.locator('#pipeline-output')).toHaveText(RUNNING_JOB.output.join('\n'));
  for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeDisabled();
  expect(pipe.polls).toBeGreaterThan(0);
}

/** The apply panel shows the "Vista + Birta" run: its badge, painted by its poll, with both buttons disabled. */
async function expectApplyRunShown(page, ctl) {
  await expect(page.locator('#apply-badge')).toHaveText(UI.apply.renderPhase('inject'), {
    timeout: 10000,
  });
  await openMenu(page, 'manage');
  await expect(page.locator('#apply-badge')).toBeVisible();
  await expect(page.locator('#btn-apply-render')).toBeDisabled();
  await expect(page.locator('#btn-apply')).toBeDisabled();
  expect(ctl.polls).toBeGreaterThan(0);
}

test.describe('a run whose start is answered after the editor returns to its unit is shown there (§C153)', () => {
  test('pipeline: the panel shows the run again, running, with its buttons disabled', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await mockTwoUnits(page); // the unit's apply-status
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    await answerStartAfterReopen(page, pipe, '#btn-inject', '#pipeline-badge', PIPELINE_STARTED);
    expect(pipe.runs).toBe(1);
    await expectPipelineRunShown(page, pipe);
  });

  test('pipeline: a confirmation answered after the return asks there, and its retry is shown running', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    // The first request is held and asks; the retry it confirms starts the job.
    await answerStartAfterReopen(page, pipe, '#btn-inject', '#pipeline-badge', CONFIRM_ANSWER);
    await expect.poll(() => pipe.runs).toBe(2);
    expect(dialogs).toEqual(['confirm']);
    await expectPipelineRunShown(page, pipe);
  });

  test('"Vista + Birta": the badge shows the run again, running, with both buttons disabled', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);

    await answerStartAfterReopen(page, ctl, '#btn-apply-render', '#apply-badge', STARTED);
    expect(ctl.runs).toBe(1);
    await expectApplyRunShown(page, ctl);
  });

  test('"Vista + Birta": the unit\'s apply status answered after the start enables nothing until the run ends', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);

    // The unit opened again is still waiting for its apply status when the start is answered.
    const heldStatus = new Promise((resolve) => {
      ctl.holdStatusA = resolve;
    });
    await answerStartAfterReopen(page, ctl, '#btn-apply-render', '#apply-badge', STARTED, {
      waitForStatus: false,
    });
    await expectApplyRunShown(page, ctl);

    const status = await heldStatus;
    const landed = page.waitForResponse((r) => r.request() === status.request());
    await status.fulfill({ json: applyStatus(1) }); // an approved edit waits: idle, both buttons would be enabled
    await landed;
    await expect(page.locator('#apply-status')).toHaveText(UI.apply.unapplied(1));
    await expect(page.locator('#btn-apply-render')).toBeDisabled();
    await expect(page.locator('#btn-apply')).toBeDisabled();

    // Control: when the run ends, its unit's status enables them.
    ctl.completed = true;
    await expect(page.locator('#btn-apply-render')).toBeEnabled({ timeout: 10000 });
    await expect(page.locator('#btn-apply')).toBeEnabled();
  });
});

// A pipeline start that fails is shown the same way (§C153): leaving had hidden the panel, so an error written after
// the editor had gone back to its unit went into a hidden badge and output, and nothing else said the run had failed.

/** What the pipeline panel shows for a start that failed: its start line, then the error. */
const FAILED_START_OUTPUT = `${UI.pipeline.starting('inject')}Error: ${START_FAILED.json.error}\n`;

/** The pipeline panel shows the failed start, with its buttons enabled again. */
async function expectFailedStartShown(page) {
  await openMenu(page, 'manage');
  await expect(page.locator('#pipeline-badge')).toBeVisible();
  await expect(page.locator('#pipeline-badge')).toHaveText(UI.common.error);
  await expect(page.locator('#pipeline-badge')).toHaveClass(/failed/);
  await expect(page.locator('#pipeline-output')).toBeVisible();
  expect(await page.locator('#pipeline-output').evaluate((el) => el.textContent)).toBe(
    FAILED_START_OUTPUT
  );
  for (const id of PIPELINE_BUTTONS) await expect(page.locator(id)).toBeEnabled();
}

test.describe('a pipeline start that fails after the editor returns to its unit is shown there (§C153)', () => {
  test('control: a start that fails on its own unit shows its error under its start line', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    pipe.startAnswers.push(START_FAILED);
    await openModule(page);

    await openMenu(page, 'manage');
    await page.locator('#btn-inject').click();
    await expect.poll(() => pipe.runs).toBe(1);
    await expect(page.locator('#pipeline-badge')).toHaveText(UI.common.error);
    await expectFailedStartShown(page);
  });

  test('a start that fails after the return shows its error there', async ({ page }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    await answerStartAfterReopen(page, pipe, '#btn-inject', '#pipeline-badge', START_FAILED);
    expect(pipe.runs).toBe(1);
    await expectFailedStartShown(page);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('a confirmed retry that fails after the return shows its error there', async ({ page }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    await openModule(page);

    // The first request is held and asks; the retry it confirms fails. Queued only once the first is held, since
    // queued answers are served first.
    await answerStartAfterReopen(page, pipe, '#btn-inject', '#pipeline-badge', CONFIRM_ANSWER, {
      onReopened: () => pipe.startAnswers.push(START_FAILED),
    });
    await expect.poll(() => pipe.runs).toBe(2);
    expect(dialogs).toEqual(['confirm']);
    await expectFailedStartShown(page);
  });
});

// The apply status keeps both buttons disabled while a run's poll is live, so every way a run ends must leave no poll
// live: otherwise a later status reload on the same unit would keep them disabled until a page reload.
// pollApplyRenderJob gives up when a poll fails once forty ticks, 1.5 s apart, have passed without an answered one
// (MAX_POLL_ATTEMPTS in segment-editor.js). One tick more, so the page clock fires every one of them.
const CONNECTION_LOST_AFTER_MS = 41 * 1500;

test.describe('a "Vista + Birta" run keeps its buttons disabled only while it runs (§C153)', () => {
  test('after a failed run, the next status reload enables the buttons', async ({ page }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);
    await startRun(page, ctl);
    ctl.switched = true; // from here the job answers FAILED
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.phaseFailed('inject'), {
      timeout: 10000,
    });

    // "Vista" saves and then reloads the unit's apply status, which has an approved edit waiting.
    const before = ctl.statusA;
    const reloaded = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/apply-status`));
    await openMenu(page, 'manage');
    await page.locator('#btn-apply').click();
    await reloaded;
    expect(ctl.saves).toBe(1);
    expect(ctl.statusA).toBe(before + 1);
    await expect(page.locator('#btn-apply-render')).toBeEnabled();
    await expect(page.locator('#btn-apply')).toBeEnabled();
  });

  test('after a run loses its connection, the next status reload enables the buttons', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    ctl.lost = true; // every poll fails, so the run ends as "connection lost"
    await page.clock.install(); // before the page loads, so the poll's timer runs on the page clock
    await openModule(page);

    await openMenu(page, 'manage');
    await page.locator('#btn-apply-render').click();
    // Painted when the start is answered, just before the poll starts.
    await expect(page.locator('#apply-badge')).toHaveText(UI.apply.saveAndRenderProgress(1, 0));
    await page.clock.runFor(CONNECTION_LOST_AFTER_MS);
    await expect(page.locator('#apply-badge')).toHaveText(UI.pipeline.connectionLost, {
      timeout: 10000,
    });
    // The page counts ticks, not answers, and runFor lets the page handle answers between its ticks. So the badge can
    // paint while requests from later ticks are still on their way to the route above: read the count once it
    // settles. Every tick sends one request, and the page stops only after its fortieth.
    await expect.poll(() => ctl.polls, { timeout: 10000 }).toBeGreaterThanOrEqual(40);
    expect(ctl.runs).toBe(1);

    // "Vista" saves and then reloads the unit's apply status, which has an approved edit waiting.
    const reloaded = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/apply-status`));
    await openMenu(page, 'manage');
    await page.locator('#btn-apply').click();
    await reloaded;
    expect(ctl.saves).toBe(1);
    await expect(page.locator('#btn-apply-render')).toBeEnabled();
    await expect(page.locator('#btn-apply')).toBeEnabled();
  });
});

test.describe('"Vista" alone: an answer after its unit is left does nothing there (§C153)', () => {
  test("control: a save answered on its own unit refreshes that unit's apply status", async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    const ctl = await mockTwoUnits(page);
    await openModule(page);
    const before = ctl.statusA;

    await openMenu(page, 'manage');
    await page.locator('#btn-apply').click();

    await expect.poll(() => ctl.statusA).toBe(before + 1);
    expect(ctl.saves).toBe(1);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('a save answered after the switch reloads nothing on the other unit', async ({ page }) => {
    await loginAs(page, 'admin');
    const ctl = await mockTwoUnits(page);
    await openModule(page);
    let atSwitch = -1;

    await answerStartAfterSwitch(page, ctl, '#btn-apply', SAVED, () => {
      atSwitch = ctl.statusB;
    });
    await page.waitForTimeout(1000);

    expect(atSwitch).toBeGreaterThan(0); // the other unit loaded its own status when it opened
    expect(ctl.statusB).toBe(atSwitch);
    await expectNothingOfTheRun(page);
  });

  test('a save that fails after the switch shows no alert and enables nothing', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    const ctl = await mockTwoUnits(page);
    await openModule(page);

    await answerStartAfterSwitch(page, ctl, '#btn-apply', START_FAILED);
    await page.waitForTimeout(1000);

    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expectNothingOfTheRun(page);
    await openMenu(page, 'manage'); // a closed menu would hide it whatever was painted
    await expect(page.locator('#apply-badge')).toBeHidden();
  });
});

test.describe("the pipeline panel's confirmed retry (§C153)", () => {
  test("a confirmed retry sends the first request's body, plus confirmed", async ({ page }) => {
    await loginAs(page, 'admin');
    const dialogs = recordDialogs(page);
    await mockTwoUnits(page);
    const pipe = await mockPipelineRun(page);
    pipe.startAnswers.push(CONFIRM_ANSWER); // the first request asks; the confirmed retry starts the job
    await openModule(page);

    await openMenu(page, 'manage');
    await page.locator('#btn-inject').click();
    await expect.poll(() => pipe.runs).toBe(2);

    expect(dialogs).toEqual(['confirm']);
    const [first, retry] = pipe.bodies;
    expect(first).toMatchObject({ book: BOOK, moduleId: MODULE });
    expect(first.confirmed).toBeUndefined();
    expect(retry).toEqual({ ...first, confirmed: true });
  });
});
