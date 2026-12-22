// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu, setFilter } = require('./helpers/toolbar');

/**
 * Interface design two, row 8 (§2, and §7 items 5 and 6): IR-14's line that stays and IR-15's button.
 *
 * IR-14: in a window of at least 1024 × 600 px the filters and the term lookup stay in view in a line under the title
 * bar, and the scroll padding grows with the line, so a row the page goes to stands below it. Below that size the line
 * scrolls away, as today.
 * Since §C307 B1 the line is the unit's toolbar, and the filters and the lookup open from its buttons.
 * IR-15: when an editor comes back to a unit, a button offers the first unhandled row after their own last work there
 * ("Halda áfram við bút N"). Nothing moves until it is pressed. The rule itself is server/__tests__/resumeRow.test.js.
 *
 * READ-ONLY: nothing is written to the server. The unit GET is rewritten on this page alone: its edits and confirmations
 * are replaced by the ones planted here, so no sibling spec's write can move the row the button offers.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const OTHER_MODULE = 'm68663';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const OTHER_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${OTHER_MODULE}`;
const USER_ID = 88695;
const USERNAME = 'e2e-line-resume';
const OTHER = 'e2e-someone-else';
const BUTTON = '#resume-row';

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const backgroundLoads = (page, url = MODULE_URL) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${url}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${url}/repetitions`)),
  ]);

let editId = 988000;
/** An edit of `seg`, as the unit's answer carries one. */
const editOf = (seg, username, createdAt, extra = {}) => ({
  id: ++editId,
  segment_id: seg.segmentId,
  status: 'pending',
  editor_username: username,
  category: null,
  editor_note: null,
  original_content: seg.is,
  edited_content: `${seg.is} (e2e)`,
  created_at: createdAt,
  applied_at: null,
  ...extra,
});
const acceptanceOf = (seg, username, acceptedAt) => ({
  id: ++editId,
  segment_id: seg.segmentId,
  accepted_by_username: username,
  accepted_at: acceptedAt,
});

/**
 * The work this spec plants, by place in the unit: the reader's own confirmation on row 3 and edit on row 5 (later),
 * another editor's edit on row 6 (later still), and a row 9 that "Beita víðar" wrote for the reader (latest). Row 7 is
 * the first unhandled row after the reader's own last work.
 */
const PLANT = {
  edits: [
    [5, USERNAME, '2026-12-20 01:00:20'],
    [6, OTHER, '2026-12-20 01:00:40'],
    [9, USERNAME, '2026-12-20 01:00:55', { origin: 'propagation' }],
  ],
  acceptances: [[3, USERNAME, '2026-12-20 01:00:10']],
};
const OFFERED = 7;

/**
 * Serve the unit with only the planted work. `state.plant` is read at each GET, so a test can change it between loads;
 * `state.long` gives that place a text long enough to make its row taller than the window.
 */
async function serveUnit(page, state) {
  const seen = { segments: null };
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    const segs = json.segments;
    seen.segments = segs;
    if (state.long)
      segs[state.long - 1].en = Array(60)
        .fill(segs[state.long - 1].en)
        .join(' ');
    json.edits = {};
    for (const [place, username, at, extra] of state.plant.edits) {
      const seg = segs[place - 1];
      (json.edits[seg.segmentId] ||= []).push(editOf(seg, username, at, extra));
    }
    json.acceptances = {};
    for (const [place, username, at] of state.plant.acceptances) {
      const seg = segs[place - 1];
      json.acceptances[seg.segmentId] = acceptanceOf(seg, username, at);
    }
    json.otherPendingSegments = [];
    await route.fulfill({ response, json });
  });
  return seen;
}

async function open(page, { state = { plant: PLANT }, query = '' } = {}) {
  await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  const seen = await serveUnit(page, state);
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}${query}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  const segs = seen.segments;
  // The planted places are single rows of the unit, so a place names one row.
  const count = (id) => segs.filter((s) => s.segmentId === id).length;
  for (const place of [2, 3, 5, 6, 7, 8, 9])
    expect(count(segs[place - 1].segmentId), `row ${place}`).toBe(1);
  return { segs, id: (place) => segs[place - 1].segmentId, state };
}

/** Wait until the window has stopped scrolling (the page scrolls smoothly to a row). */
async function settled(page) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const y = await page.evaluate(() => window.scrollY);
        const still = y === last;
        last = y;
        return still;
      },
      { intervals: [150] }
    )
    .toBe(true);
}

/** The line's bottom and the row's top, in the window. */
const lineAndRow = (page, segmentId) =>
  page.evaluate((id) => {
    const line = document.querySelector('.unit-toolbar').getBoundingClientRect();
    const row = document
      .querySelector(`#segments-body tr[data-segment-id="${id}"]`)
      .getBoundingClientRect();
    return {
      lineBottom: line.bottom,
      rowTop: row.top,
      rowHeight: row.height,
      inner: window.innerHeight,
    };
  }, segmentId);

test.describe('IR-15: coming back to a unit, a button offers the row where you stopped', () => {
  test('it offers the first unhandled row after your own last work, and nothing moves until it is pressed', async ({
    page,
  }) => {
    const { id } = await open(page);
    const button = page.locator(BUTTON);
    await expect(button).toBeVisible();
    await expect(button).toHaveText(UI.segmentEditor.resumeAt(OFFERED));
    // Nothing moved: the window is at the top, no row is the cursor, the button does not hold the focus.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator('#segments-body tr.kbd-cursor')).toHaveCount(0);
    expect(await button.evaluate((b) => document.activeElement === b)).toBe(false);

    await button.click();
    await expect(rowOf(page, id(OFFERED))).toHaveClass(/kbd-cursor/);
    await expect(button).toBeHidden();
    await settled(page);
    const m = await lineAndRow(page, id(OFFERED));
    expect(m.rowTop).toBeGreaterThanOrEqual(m.lineBottom - 0.5);
    expect(m.rowTop + m.rowHeight).toBeLessThanOrEqual(m.inner);
  });

  test('without own work in the unit there is no button', async ({ page }) => {
    await open(page, {
      state: {
        plant: {
          edits: [[6, OTHER, '2026-12-20 01:00:40']],
          acceptances: [[3, OTHER, '2026-12-20 01:00:10']],
        },
      },
    });
    await expect(page.locator('#segments-body tr').first()).toBeVisible();
    await expect(page.locator(BUTTON)).toBeHidden();
  });

  test('the offer is made when the unit opens: the reload after a save neither changes it nor makes it again', async ({
    page,
  }) => {
    const { state } = await open(page);
    const button = page.locator(BUTTON);
    await expect(button).toHaveText(UI.segmentEditor.resumeAt(OFFERED));
    // Own work on row 7, later than the rest: worked out again, the offer would be row 8.
    state.plant = { ...PLANT, edits: [...PLANT.edits, [OFFERED, USERNAME, '2026-12-20 01:00:59']] };
    let reloaded = backgroundLoads(page);
    await page.evaluate((m) => window.loadModule(m, { force: true }), MODULE);
    await reloaded;
    await expect(page.locator('#segments-body tr.segment-row .seg-num').first()).toBeVisible();
    await expect(button).toHaveText(UI.segmentEditor.resumeAt(OFFERED));
    // Pressed, it goes, and the next reload does not bring it back.
    await button.click();
    await expect(button).toBeHidden();
    reloaded = backgroundLoads(page);
    await page.evaluate((m) => window.loadModule(m, { force: true }), MODULE);
    await reloaded;
    await expect(button).toBeHidden();
  });

  test('an address that names a row: the page goes to that row, and the button still offers where you stopped', async ({
    page,
  }) => {
    await loginAs(page, 'admin', USER_ID, { username: USERNAME });
    const res = await page.request.get(MODULE_URL);
    const second = (await res.json()).segments[1].segmentId;
    const { id } = await open(page, { query: `&segment=${encodeURIComponent(second)}` });
    expect(id(2)).toBe(second);
    await expect(rowOf(page, id(2))).toHaveClass(/kbd-cursor/);
    await expect(page.locator(BUTTON)).toHaveText(UI.segmentEditor.resumeAt(OFFERED));
    await page.locator(BUTTON).click();
    await expect(rowOf(page, id(OFFERED))).toHaveClass(/kbd-cursor/);
  });

  test('a filter that hides the offered row: the press shows every row again and goes to it', async ({
    page,
  }) => {
    const { segs, id } = await open(page);
    const hiding = segs[OFFERED - 1].segmentType === 'title' ? 'para' : 'title';
    await setFilter(page, 'type', hiding);
    await expect(rowOf(page, id(OFFERED))).toHaveCount(0);
    await page.locator(BUTTON).click();
    await expect(page.locator('#filter-type')).toHaveValue('all');
    await expect(rowOf(page, id(OFFERED))).toHaveClass(/kbd-cursor/);
  });

  test('leaving the unit takes the offer with it: another unit with no own work shows no button', async ({
    page,
  }) => {
    await open(page);
    await expect(page.locator(BUTTON)).toBeVisible();
    await page.locator('#btn-back').click();
    await expect(page.locator('#module-selector')).toBeVisible();
    // The pane is hidden now, so this reads the state: the offer was withdrawn with the unit, not left for the next.
    await expect(page.locator(BUTTON)).toHaveAttribute('hidden', '');
    const background = backgroundLoads(page, OTHER_URL);
    await page.evaluate((m) => window.loadModule(m), OTHER_MODULE);
    await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
    await background;
    await expect(page.locator('#segments-body tr').first()).toBeVisible();
    await expect(page.locator(BUTTON)).toBeHidden();
  });
});

test.describe('IR-14: the filters and the term lookup stay in view', () => {
  for (const [width, height] of [
    [1024, 600],
    [1440, 900],
  ]) {
    test(`at ${width} × ${height} the line stays under the title bar, on top of the rows`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page.evaluate(() => window.scrollTo(0, 2500));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
      const m = await page.evaluate(() => {
        const bar = document.querySelector('.topbar').getBoundingClientRect();
        const line = document.querySelector('.unit-toolbar');
        const r = line.getBoundingClientRect();
        // A grid over the whole line, not one point: anything a row positions can come through anywhere on it.
        const covered = [];
        for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
          for (const fy of [0.1, 0.5, 0.9]) {
            const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
            if (!line.contains(hit))
              covered.push([fx, fy, hit && hit.tagName + '.' + hit.className]);
          }
        }
        return {
          topbarBottom: bar.bottom,
          lineTop: r.top,
          lineHeight: r.height,
          covered,
          background: getComputedStyle(line).backgroundColor,
          padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
          // The searches and the filters open from here (§C307 B1).
          menusInView: ['btn-tool-search', 'btn-tool-filter'].every((id) => {
            const q = document.getElementById(id).getBoundingClientRect();
            return q.height > 0 && q.top >= r.top && q.bottom <= r.bottom;
          }),
        };
      });
      expect(Math.abs(m.lineTop - m.topbarBottom)).toBeLessThanOrEqual(1);
      expect(m.covered).toEqual([]);
      expect(m.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(m.menusInView).toBe(true);
      // The scroll padding grows with the line: the title bar, the line, and the space under it.
      expect(m.padding).toBeGreaterThanOrEqual(m.topbarBottom + m.lineHeight);
    });
  }

  for (const [width, height] of [
    [1023, 800],
    [1280, 599],
  ]) {
    test(`at ${width} × ${height} the line scrolls away with the page, as before`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page.evaluate(() => window.scrollTo(0, 2500));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
      const m = await page.evaluate(() => ({
        lineBottom: document.querySelector('.unit-toolbar').getBoundingClientRect().bottom,
        padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
        topbar: document.querySelector('.topbar').getBoundingClientRect().height,
      }));
      expect(m.lineBottom).toBeLessThan(0);
      expect(m.padding).toBeLessThan(m.topbar + 30);
    });
  }

  test('an open box scrolled under the line passes beneath it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { id } = await open(page);
    const row = rowOf(page, id(OFFERED));
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('.edit-panel.active textarea');
    await expect(box).toBeVisible();
    // The box's positioned pieces (its wrapper, the marker layer under the text) are what could come through.
    await page.evaluate(() => {
      const ta = document.querySelector('.edit-panel.active textarea');
      const line = document.querySelector('.unit-toolbar').getBoundingClientRect();
      window.scrollBy(0, ta.getBoundingClientRect().top - line.top - 4);
    });
    const m = await page.evaluate(() => {
      const line = document.querySelector('.unit-toolbar');
      const r = line.getBoundingClientRect();
      const ta = document.querySelector('.edit-panel.active textarea').getBoundingClientRect();
      const covered = [];
      for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
        for (const fy of [0.1, 0.5, 0.9]) {
          const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (!line.contains(hit)) covered.push([fx, fy, hit && hit.tagName + '.' + hit.className]);
        }
      }
      return { covered, under: ta.top < r.bottom && ta.bottom > r.top };
    });
    expect(m.under).toBe(true); // the control: the box really is under the line
    expect(m.covered).toEqual([]);
  });

  test('at 1024 × 600 a row taller than the window that the page goes to starts below the line', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    const { id } = await open(page, { state: { plant: PLANT, long: OFFERED } });
    await page.locator(BUTTON).click();
    await expect(rowOf(page, id(OFFERED))).toHaveClass(/kbd-cursor/);
    await settled(page);
    const m = await lineAndRow(page, id(OFFERED));
    expect(m.rowHeight).toBeGreaterThan(m.inner); // the control: the row is taller than the window
    expect(m.rowTop).toBeGreaterThanOrEqual(m.lineBottom - 0.5);
    expect(m.rowTop).toBeLessThan(m.lineBottom + 40); // and it starts there, not further down
  });

  test("the term lookup's answers open over the rows while the line stays", async ({ page }) => {
    await page.route('**/api/segment-editor/terminology/lookup**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          terms: [
            { english: 'atom', icelandic: 'atóm' },
            { english: 'atomic mass', icelandic: 'atómmassi' },
          ],
        }),
      })
    );
    await open(page);
    await page.evaluate(() => window.scrollTo(0, 2500));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    await openMenu(page, 'search');
    await page.locator('#term-lookup').fill('atom');
    const results = page.locator('#term-lookup-results.active');
    await expect(results).toBeVisible();
    // Typed where the line stays: the window did not have to scroll up to the box.
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    const covered = await results.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const out = [];
      for (const fx of [0.05, 0.5, 0.95]) {
        for (const fy of [0.1, 0.5, 0.9]) {
          const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (!el.contains(hit)) out.push([fx, fy, hit && hit.tagName + '.' + hit.className]);
        }
      }
      return r.top >= 0 ? out : ['above the window'];
    });
    expect(covered).toEqual([]);
  });
});
