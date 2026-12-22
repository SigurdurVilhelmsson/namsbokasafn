// @ts-check
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { loginAs } = require('./helpers/auth');
const { setFilter } = require('./helpers/toolbar');

/**
 * IR-13 (Pass 1 design two, row 7): a row's formulas stand on a line under its English, each beside its code, drawn by the
 * browser's own MathML. The value rules are server/__tests__/rowFormulas.test.js; this file is what Chromium draws.
 *
 * Nothing under books/ is touched: the rows' English and the equations come from rewriting the fixture unit's GET
 * (route.fetch + fulfill), with formulas read from chemistry's equation files.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88680;
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const CHEMISTRY = path.join(__dirname, '..', '..', 'books', 'efnafraedi-2e', '02-structure');

/** Every formula of chemistry, appendices included: { dir, module, key, mathml }. */
function corpus() {
  const all = [];
  for (const dir of fs.readdirSync(CHEMISTRY)) {
    const d = path.join(CHEMISTRY, dir);
    if (!fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('-equations.json')) continue;
      const eq = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
      for (const [key, v] of Object.entries(eq))
        all.push({ dir, module: f.replace('-equations.json', ''), key, mathml: v.mathml });
    }
  }
  return all;
}
const ALL = corpus();
const formula = (module, key) => {
  const e = ALL.find((x) => x.module === module && x.key === key);
  if (!e) throw new Error(`no formula ${module}/${key}`);
  return e.mathml;
};

const PAIR_B = formula('m68870', 'math-55'); // a fraction
const PAIR_A = formula('m68674', 'math-16'); // another
const TIMES = formula('m68860', 'math-1'); // a lone ×
const STRIKE = formula('m68683', 'fs-idm328491840'); // cancelled units: 56.3 gal × $3.80/1 gal
const RIGHT = formula('m68710', 'fs-idp231200304'); // a table with right-aligned cells
const WIDE = formula('m68727', 'fs-idp6149744'); // the longest one outside a table
const REFUSED = '<m:math><m:mi onclick="alert(1)">x</m:mi></m:math>';
const EQUATIONS = {
  'math-1': { mathml: TIMES },
  'math-2': { mathml: PAIR_A },
  'math-3': { mathml: TIMES },
  'math-4': { mathml: STRIKE },
  'math-5': { mathml: PAIR_B },
  'math-6': { mathml: RIGHT },
  'math-7': { mathml: WIDE },
  'math-9': { mathml: REFUSED },
};
const EN = [
  'Pairing [[MATH:5]] then [[MATH:2]].',
  'Times [[MATH:1]], [[MATH:3]] and [[MATH:4]].',
  'Table [[MATH:6]], wide [[MATH:7]], missing [[MATH:8]], refused [[MATH:9]].',
];

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

/** Open the fixture unit with three rows rewritten; the term "Times" is marked, and "gal" (in a formula only) would be. */
async function open(page) {
  const ids = [];
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.segments.slice(0, EN.length).forEach((seg, i) => {
      seg.en = EN[i];
      ids[i] = seg.segmentId;
    });
    json.equations = EQUATIONS;
    await route.fulfill({ response, json });
  });
  await page.route(`**${MODULE_URL}/terms`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const match = (english) => ({ english, icelandic: english, status: 'approved', headwordId: 1 });
    json.termMatches = { [ids[1]]: { matches: [match('Times'), match('gal')], issues: [] } };
    await route.fulfill({ response, json });
  });
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  return ids.map((id) => page.locator(`#segments-body tr[data-segment-id="${id}"]`));
}

/** What a formula line shows: per item, its codes and its formula's text and namespace. */
const lineOf = (row) =>
  row.locator('.row-formula').evaluateAll((items) =>
    items.map((item) => {
      const math = item.querySelector('math');
      return {
        codes: [...item.querySelectorAll('.row-formula-code')].map((c) => c.textContent),
        text: math ? math.textContent : null,
        ns: math ? math.namespaceURI : null,
      };
    })
  );

/** A formula's text as the browser reads its source. */
const sourceText = (page, mathml) =>
  page.evaluate((m) => {
    const doc = new DOMParser().parseFromString(
      m.replace('<m:math', '<m:math xmlns:m="http://www.w3.org/1998/Math/MathML"'),
      'application/xml'
    );
    return doc.documentElement.textContent;
  }, mathml);

test.describe('IR-13: formulas under the English', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID);
  });

  test("the unit's answer carries its equations, and a unit without formulas carries none", async ({
    page,
  }) => {
    const chem = await (
      await page.request.get('/api/segment-editor/efnafraedi-2e/1/m68667')
    ).json();
    const code = chem.segments
      .map((s) => s.en || '')
      .join(' ')
      .match(/\[\[MATH:(\d+)\]\]/);
    expect(code).not.toBeNull();
    expect(typeof chem.equations[`math-${code[1]}`].mathml).toBe('string');
    const fixture = await (await page.request.get(MODULE_URL)).json();
    expect(fixture.equations).toEqual({});
  });

  test('the formula stands under the English, beside its own code, paired by number', async ({
    page,
  }) => {
    const [row] = await open(page);
    const content = row.locator('.col-en .segment-content');
    await expect(content.locator('.row-formulas')).toHaveCount(1);
    // Under the English: the line is the last thing in the English cell, and the codes stay in the sentence.
    expect(await content.evaluate((c) => c.lastElementChild.className)).toBe('row-formulas');
    await expect(content.locator('.math-placeholder:not(.row-formula-code)')).toHaveText([
      '[[MATH:5]]',
      '[[MATH:2]]',
    ]);
    expect(await lineOf(row)).toEqual([
      { codes: ['[[MATH:5]]'], text: await sourceText(page, PAIR_B), ns: MATHML_NS },
      { codes: ['[[MATH:2]]'], text: await sourceText(page, PAIR_A), ns: MATHML_NS },
    ]);
  });

  test('equal formulas are written once; a missing or refused one leaves only its code', async ({
    page,
  }) => {
    const [, timesRow, tableRow] = await open(page);
    expect(await lineOf(timesRow)).toEqual([
      { codes: ['[[MATH:1]]', '[[MATH:3]]'], text: '×', ns: MATHML_NS },
      { codes: ['[[MATH:4]]'], text: await sourceText(page, STRIKE), ns: MATHML_NS },
    ]);
    const line = await lineOf(tableRow);
    expect(line.map((item) => item.codes)).toEqual([['[[MATH:6]]'], ['[[MATH:7]]']]);
    const english = tableRow.locator('.col-en .segment-content');
    await expect(english).toContainText('[[MATH:8]]');
    await expect(english).toContainText('[[MATH:9]]');
    await expect(english.locator('.row-formulas')).not.toContainText('[[MATH:8]]');
    await expect(english.locator('.row-formulas')).not.toContainText('[[MATH:9]]');
  });

  test('no term is marked inside a formula; the English still has its own', async ({ page }) => {
    const [, timesRow] = await open(page);
    await expect(timesRow.locator('.col-en .segment-content .term-highlight')).toHaveText([
      'Times',
    ]);
    await expect(timesRow.locator('.row-formulas mtext')).toContainText(['gal', '$3.80', 'gal']);
    await expect(timesRow.locator('.row-formulas .term-highlight')).toHaveCount(0);
  });

  test('the line through cancelled units is drawn, and table cells keep their alignment', async ({
    page,
  }) => {
    const [, timesRow, tableRow] = await open(page);
    const struck = timesRow.locator('.row-formulas menclose[notation="horizontalstrike"]');
    await expect(struck).toHaveCount(2);
    for (const el of await struck.all()) {
      const drawn = await el.evaluate((m) => ({
        image: getComputedStyle(m).backgroundImage,
        width: m.getBoundingClientRect().width,
      }));
      expect(drawn.image).not.toBe('none');
      expect(drawn.width).toBeGreaterThan(0);
    }
    const aligned = await tableRow
      .locator('.row-formulas mtd[columnalign]')
      .evaluateAll((cells) =>
        cells.map((c) => [c.getAttribute('columnalign'), getComputedStyle(c).textAlign])
      );
    expect(aligned.length).toBeGreaterThan(0);
    for (const [want, got] of aligned) expect(got).toBe(want);
  });

  test('a formula wider than the column scrolls in its own box, which takes the focus; a short one does not', async ({
    page,
  }) => {
    const [, timesRow, tableRow] = await open(page);
    const wide = tableRow.locator('.row-formula').nth(1).locator('.row-formula-box');
    await expect(wide).toHaveAttribute('tabindex', '0');
    expect(await wide.evaluate((b) => b.scrollWidth > b.clientWidth)).toBe(true);
    await wide.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => wide.evaluate((b) => b.scrollLeft)).toBeGreaterThan(0);
    const short = timesRow.locator('.row-formula-box').first();
    expect(await short.evaluate((b) => b.scrollWidth > b.clientWidth)).toBe(false);
    await expect(short).not.toHaveAttribute('tabindex', /.*/);
    // Every box on the page: focusable exactly when it scrolls.
    const boxes = await page
      .locator('.row-formula-box')
      .evaluateAll((all) =>
        all.map((b) => [b.scrollWidth > b.clientWidth, b.getAttribute('tabindex') === '0'])
      );
    for (const [scrolls, focusable] of boxes) expect(focusable).toBe(scrolls);
  });

  test('drawn again, a row keeps its formula line, and a wide box takes the focus again', async ({
    page,
  }) => {
    const [, , tableRow] = await open(page);
    const wide = tableRow.locator('.row-formula').nth(1).locator('.row-formula-box');
    await expect(wide).toHaveAttribute('tabindex', '0');
    await wide.evaluate((box) => box.setAttribute('data-first-drawing', ''));
    // A filter change draws the rows again.
    await setFilter(page, 'type', 'title');
    await setFilter(page, 'type', 'all');
    // The control: the row on the page now is a new one.
    await expect(tableRow).toHaveCount(1);
    await expect(tableRow.locator('[data-first-drawing]')).toHaveCount(0);
    expect(await lineOf(tableRow)).toHaveLength(2);
    await expect(wide).toHaveAttribute('tabindex', '0');
  });
});

test.describe('IR-13: the page does not change a formula', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID);
  });

  test("a formula in a row is drawn as the browser draws it alone, at the row's font size", async ({
    page,
  }) => {
    const rows = await open(page);
    const inRows = [];
    for (const row of rows) {
      inRows.push(
        ...(await row.locator('.row-formula').evaluateAll((items) =>
          items.map((item) => {
            const math = item.querySelector('math');
            const parts = ((math) => {
              const half = (n) => Math.round(n * 2) / 2;
              const tokens = [...math.querySelectorAll('mi, mn, mo, mtext, mspace, menclose')];
              const origin = tokens[0].getBoundingClientRect();
              return tokens.map((el) => {
                const r = el.getBoundingClientRect();
                return [
                  el.localName,
                  half(r.width),
                  half(r.height),
                  half(r.left - origin.left),
                  half(r.top - origin.top),
                ];
              });
            })(math);
            return {
              code: item.querySelector('.row-formula-code').textContent,
              parts,
              font: getComputedStyle(math).fontSize,
            };
          })
        ))
      );
    }
    expect(inRows.length).toBe(6);
    // The formula's own rules (the struck units, the column alignment), and nothing else of the editor's styles.
    const own = await page.evaluate(() =>
      [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .filter((rule) => rule.selectorText && rule.selectorText.includes('.row-formula-box'))
        .map((rule) => rule.cssText)
        .join('\n')
    );
    expect(own).toContain('menclose');
    const byCode = {
      '[[MATH:5]]': PAIR_B,
      '[[MATH:2]]': PAIR_A,
      '[[MATH:1]]': TIMES,
      '[[MATH:4]]': STRIKE,
      '[[MATH:6]]': RIGHT,
      '[[MATH:7]]': WIDE,
    };
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({
      path: path.join(__dirname, '..', 'public', 'js', 'row-formulas.js'),
    });
    for (const shown of inRows) {
      const alone = await page.evaluate(
        ({ mathml, font, css }) => {
          document.body.innerHTML =
            '<style>' +
            css +
            '</style><div style="font-size: ' +
            font +
            '"><span class="row-formula-box">' +
            window.rowFormulas.toHtml(window.rowFormulas.parse(mathml)) +
            '</span></div>';
          return ((math) => {
            const half = (n) => Math.round(n * 2) / 2;
            const tokens = [...math.querySelectorAll('mi, mn, mo, mtext, mspace, menclose')];
            const origin = tokens[0].getBoundingClientRect();
            return tokens.map((el) => {
              const r = el.getBoundingClientRect();
              return [
                el.localName,
                half(r.width),
                half(r.height),
                half(r.left - origin.left),
                half(r.top - origin.top),
              ];
            });
          })(document.querySelector('math'));
        },
        { mathml: byCode[shown.code], font: shown.font, css: own }
      );
      // What is drawn, the glyphs, the spaces and the struck units, has the size and place it has alone. (Not the
      // boxes around them: in a formula wider than the column, the math element and its top row take the column's
      // width while their content overflows into the box that scrolls, drawn the same.)
      expect({ code: shown.code, parts: shown.parts }).toEqual({ code: shown.code, parts: alone });
    }
  });

  test('a code beside its formula stays on one line, as in the sentence', async ({ page }) => {
    const [, , tableRow] = await open(page);
    // The lines its text is laid out on: one when it does not wrap.
    const lines = (all) =>
      all.map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return [
          el.textContent,
          new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
        ];
      });
    const inSentence = await tableRow
      .locator('.col-en .segment-content > .math-placeholder')
      .evaluateAll(lines);
    const beside = await tableRow.locator('.row-formula-code').evaluateAll(lines);
    expect(inSentence.length).toBeGreaterThan(0);
    expect(beside).toEqual([
      ['[[MATH:6]]', 1],
      ['[[MATH:7]]', 1],
    ]);
  });
});

test.describe('IR-13: the whole book', () => {
  test('Chromium draws every formula of chemistry, appendices included', async ({ page }) => {
    expect(ALL.length).toBeGreaterThanOrEqual(5644);
    expect(ALL.some((e) => e.dir === 'appendices')).toBe(true);
    await page.setContent(
      '<!doctype html><html><body><div id="c" style="width: 600px"></div></body></html>'
    );
    await page.addScriptTag({
      path: path.join(__dirname, '..', 'public', 'js', 'row-formulas.js'),
    });
    const result = await page.evaluate(
      (list) => {
        const c = document.getElementById('c');
        const refused = [];
        let html = '';
        const shown = [];
        for (const e of list) {
          const tree = window.rowFormulas.parse(e.mathml);
          if (!tree) refused.push(`${e.module}/${e.key}`);
          else {
            html += `<div>${window.rowFormulas.toHtml(tree)}</div>`;
            shown.push(`${e.module}/${e.key}`);
          }
        }
        c.innerHTML = html;
        const maths = c.querySelectorAll('math');
        const undrawn = [];
        maths.forEach((m, i) => {
          const r = m.getBoundingClientRect();
          if (
            m.namespaceURI !== 'http://www.w3.org/1998/Math/MathML' ||
            !(r.width > 0 && r.height > 0)
          )
            undrawn.push(shown[i]);
        });
        return { refused, drawn: maths.length - undrawn.length, undrawn: undrawn.slice(0, 20) };
      },
      ALL.map(({ module, key, mathml }) => ({ module, key, mathml }))
    );
    expect(result.refused).toEqual([]);
    expect(result.undrawn).toEqual([]);
    expect(result.drawn).toBe(ALL.length);
  });
});
