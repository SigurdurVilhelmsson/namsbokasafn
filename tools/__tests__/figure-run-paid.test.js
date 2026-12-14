/**
 * `tools/figure-run.js` — the figure driver's PAID half (M5 Task 6b).
 *
 * 🔴 EVERY TEST HERE COSTS ZERO ISK, AND THE SUITE PROVES IT RATHER THAN ASSERTING IT.
 * `experiments/figure-text-translation/translate-blocks.mjs` is the only stage that spends, and
 * the driver reaches it through the SAME injectable `spawn` seam every other child goes through
 * — so "the MT was spawned N times" is a counter a test reads, not a claim a comment makes.
 * ⚠️ A count of zero is only evidence when something else in the SAME run is non-zero: every
 * "spends nothing" test below asserts a live control beside it (compose spawned, a figure
 * published, a stamp written), because "0 because it refused to spend" and "0 because it did
 * nothing at all" are different facts.
 *
 * 🔴 AND NO TEST HERE TOUCHES `books/` IN THE REPO. The live path WRITES — a sidecar, a mapping
 * entry, an SVG in `media/` — so every test drives it against a throwaway `<tmp>/books/<slug>`
 * tree via `deps.booksRoot`. The publisher's own `parseSidecarPath` requires the grandparent
 * directory to be literally `books`, which is why the fixture is `<tmp>/books/...` and not
 * `<tmp>/<slug>`.
 *
 * ⚠️ THE PUBLISHER IS THE REAL ONE unless a test says otherwise. `publishFigureSvg` is where
 * three of this task's findings live (seven refusal codes, two unguarded throw sites, and the
 * §C138 stale-stamp bug), and a stub cannot reproduce any of them. `deps.publish` exists for
 * the one case that needs a fabricated failure, and is otherwise left at its default.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { runFigures, main, isStale, applyDriftGuard, summarise } from '../figure-run.js';

const require = createRequire(import.meta.url);
const {
  readSidecar,
  writeSidecar,
  sidecarPath,
  computeRenderHash,
  editorialState,
  effectiveState,
  COMPOSER_VERSION,
} = require('../lib/figure-text-sidecar.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const SLUG = 'figrun-testbook';

/** Every fixture tree this file made, torn down after each test — /tmp here is a small tmpfs. */
const madeRoots = [];
afterEach(() => {
  while (madeRoots.length) {
    const root = madeRoots.pop();
    // A test may have chmod'ed a directory read-only to force EACCES; put it back or the
    // teardown itself fails and the next test inherits a full /tmp.
    try {
      fs.chmodSync(path.join(root, 'books', SLUG, 'media'), 0o755);
    } catch {
      /* the directory may not exist; nothing to restore */
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/**
 * A throwaway `books/<slug>` tree.
 *
 * `figures` are basenames; each becomes an `<image src>` inside its own `<figure>` in one
 * module. A basename listed in `unmintable` is written with a RAW `>` inside an earlier
 * attribute value — legal XML, and §C115's exact shape: the quote-aware enumeration sees it
 * while `generate-image-mapping.js`'s `[^>]*` scan does not, so the driver can enumerate a
 * figure it could never mint a mapping entry for. That disagreement is the pre-flight's whole
 * reason to exist, and it is reproduced here rather than simulated.
 *
 * `rawSidecars` writes the BYTES given, bypassing `writeSidecar` — the only way to plant a
 * sidecar that is present on disk and unparsable, which is money/F1's whole subject.
 */
function makeBook({
  figures,
  unmintable = [],
  mapping = null,
  sidecars = {},
  rawSidecars = {},
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'figrun-paid-'));
  madeRoots.push(root);
  const booksRoot = path.join(root, 'books');
  const bookDir = path.join(booksRoot, SLUG);
  const sourceDir = path.join(bookDir, '01-source', 'ch01');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.mkdirSync(path.join(bookDir, 'media'), { recursive: true });

  const body = figures
    .map((b, i) => {
      const alt = unmintable.includes(b) ? ' alt="a > b"' : '';
      return (
        `<figure id="fig${i}"><media alt="m${i}">` +
        `<image${alt} mime-type="application/pdf" src="../../media/${b}.pdf"/>` +
        `</media></figure>`
      );
    })
    .join('\n');
  fs.writeFileSync(path.join(sourceDir, 'm00001.cnxml'), `<document>\n${body}\n</document>\n`);

  if (mapping) {
    fs.writeFileSync(
      path.join(bookDir, 'media', 'image-mapping.json'),
      `${JSON.stringify(mapping, null, 2)}\n`
    );
  }
  for (const [basename, sidecar] of Object.entries(sidecars)) {
    writeSidecar(bookDir, basename, sidecar);
  }
  for (const [basename, bytes] of Object.entries(rawSidecars)) {
    const p = sidecarPath(bookDir, basename);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes, 'utf-8');
  }
  return { root, booksRoot, bookDir, sourceDir };
}

/** The sidecar the driver mints, built here so a test can plant one that looks driver-made. */
function madeSidecar(basename, blocks, extra = {}) {
  return {
    version: 1,
    basename,
    renderHash: computeRenderHash(blocks, COMPOSER_VERSION),
    composerVersion: COMPOSER_VERSION,
    blocks,
    ...extra,
  };
}

/**
 * A published, current sidecar, so `isStale` is false. That takes BOTH publish stamps:
 * `composedHash === renderHash` (the SVG was drawn from this text) and `composedVersion ===
 * COMPOSER_VERSION` (by this composer). A sidecar carrying only the first is one a bump has
 * invalidated, and it must recompose — see the COMPOSER_VERSION-bump describe below.
 */
function currentSidecar(basename, blocks, extra = {}) {
  const hash = computeRenderHash(blocks, COMPOSER_VERSION);
  return {
    version: 1,
    basename,
    renderHash: hash,
    composedHash: hash,
    composerVersion: COMPOSER_VERSION,
    composedVersion: COMPOSER_VERSION,
    blocks,
    ...extra,
  };
}

/**
 * A fake `spawn` covering all FOUR stages, fabricating what each one promises on disk.
 *
 * @param {object} [plan]
 * @param {(b:string)=>object|null} [plan.resolve]
 * @param {(b:string)=>object} [plan.prepare] merged into prepare.json; `__blocks` overrides the
 *   generated blocks.json, `__fail` makes prepare exit 1.
 * @param {(b:string, blocks:Array)=>object} [plan.translate] `{__exit: n}` to fail, `{__absent:
 *   true}` to write no translations file, `{__blocks: {...}}` for a literal payload; the default
 *   returns one Icelandic value per `send:true` block.
 * @param {(b:string)=>object} [plan.compose] `{__error: 'msg'}` to make compose exit 1;
 *   `{__notes: {...}}` to write those keys into a successful compose.json beside `outputPath` —
 *   the composer's note lists `figure-compose.py` copies there (§C140).
 */
function fakeSpawn(plan = {}) {
  const calls = [];
  const fn = ({ stage, argv }) => {
    calls.push({ stage, argv });
    const outDir = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;

    if (stage === 'resolve') {
      const names = argv.slice(argv.indexOf('--json') + 2);
      const out = {};
      for (const n of names) {
        out[n] = plan.resolve
          ? plan.resolve(n)
          : { path: `/fake/artwork/${n}.pdf`, edition: 'first-edition' };
      }
      return { status: 0, stdout: JSON.stringify(out), stderr: '' };
    }

    if (stage === 'prepare') {
      const basename = argv[argv.indexOf('--basename') + 1];
      fs.mkdirSync(outDir, { recursive: true });
      // How many figure directories exist AT THIS MOMENT — the peak-disk invariant measured
      // directly rather than through a proxy field. A real prepare leaves ~14 MB behind.
      fn.liveDirs.push(fs.readdirSync(path.dirname(outDir)).length);
      const extra = plan.prepare ? plan.prepare(basename) : {};
      if (extra.__fail) {
        fs.writeFileSync(
          path.join(outDir, 'prepare.json'),
          JSON.stringify({ error: extra.__fail, warnings: [] })
        );
        return { status: 1, stdout: '', stderr: extra.__fail };
      }
      const sendable = extra.sendable === undefined ? 2 : extra.sendable;
      const blocks =
        extra.__blocks ||
        Array.from({ length: sendable }, (_, i) => ({
          key: `k${i}`,
          english: `English ${i}`,
          lines: [`English ${i}`],
          arc: false,
          send: true,
        }));
      fs.writeFileSync(path.join(outDir, 'blocks.json'), JSON.stringify(blocks));
      fs.writeFileSync(
        path.join(outDir, 'meta.json'),
        JSON.stringify({ source: path.join(outDir, `${basename}.pdf`) })
      );
      fs.writeFileSync(path.join(outDir, 'artwork.svg'), '<svg/>');
      // `__blocks` is the fake's own control channel, not a prepare.json field — strip it so
      // the written manifest holds only what the real tool would write.
      const rest = Object.fromEntries(Object.entries(extra).filter(([k]) => k !== '__blocks'));
      fs.writeFileSync(
        path.join(outDir, 'prepare.json'),
        JSON.stringify({
          basename,
          source: `/fake/artwork/${basename}.pdf`,
          blocks: blocks.length,
          sendable,
          undecodedBlocks: 0,
          verbatimBlocks: 0,
          missingFontBlocks: 0,
          chars: sendable * 10,
          artworkSvgPath: path.join(outDir, 'artwork.svg'),
          imageXObjects: 1,
          paintOps: 5,
          formTextXObjects: 0,
          warnings: [],
          ...rest,
        })
      );
      return { status: 0, stdout: '', stderr: '' };
    }

    if (stage === 'translate') {
      const blocks = JSON.parse(fs.readFileSync(path.join(outDir, 'blocks.json'), 'utf-8'));
      const basename = path.basename(outDir);
      const spec = plan.translate ? plan.translate(basename, blocks) : {};
      if (spec.__exit) return { status: spec.__exit, stdout: '', stderr: 'the API said no' };
      if (spec.__absent) return { status: 0, stdout: '', stderr: '' };
      const payload =
        spec.__blocks ||
        Object.fromEntries(blocks.filter((b) => b.send).map((b) => [b.key, [`IS ${b.key}`]]));
      fs.writeFileSync(
        path.join(outDir, 'translations-api.json'),
        JSON.stringify({ _source: 'stub, no glossary', blocks: payload, ...(spec.__extra || {}) })
      );
      return { status: 0, stdout: '', stderr: '' };
    }

    if (stage === 'compose') {
      const basename = path.basename(outDir);
      // What the composer was told to draw, read while the file still exists — the driver
      // deletes each figure's directory as soon as it is done with it.
      const trPath = argv[argv.indexOf('--translations') + 1];
      fn.translationsSeen[basename] = JSON.parse(fs.readFileSync(trPath, 'utf-8'));
      const spec = plan.compose ? plan.compose(basename) : {};
      if (spec.__error) {
        fs.rmSync(path.join(outDir, 'translated.svg'), { force: true });
        fs.writeFileSync(
          path.join(outDir, 'compose.json'),
          JSON.stringify({ error: spec.__error, keys: [] })
        );
        return { status: 1, stdout: '', stderr: spec.__error };
      }
      fs.writeFileSync(path.join(outDir, 'translated.svg'), `<svg id="${basename}"/>`);
      fs.writeFileSync(
        path.join(outDir, 'compose.json'),
        JSON.stringify({ outputPath: path.join(outDir, 'translated.svg'), ...spec.__notes })
      );
      return { status: 0, stdout: '', stderr: '' };
    }
    // §C140 ⑩'s ring gate runs between prepare and compose whenever prepare left an
    // `artwork.svg` — which the fake prepare above does. A one-line `<svg/>` carries no soft
    // mask, so the faithful stand-in is a census that finds NOTHING: the gate then records a
    // clean result, spawns no browser, and every assertion in this file is about the stages it
    // was already about.
    // ⚠️ `plan.rings` lets one test hand the census candidates instead, which is what proves
    // this branch is not simply short-circuiting the gate away.
    if (stage === 'ring-gate') {
      const candidates = (plan.rings || []).map((mask) => ({ mask }));
      return {
        status: 0,
        stderr: '',
        stdout: JSON.stringify([{ svg: 'artwork.svg', viewBox: [0, 0, 100, 100], candidates }]),
      };
    }
    throw new Error(`fakeSpawn was asked for an unexpected stage: ${stage}`);
  };
  fn.calls = calls;
  fn.liveDirs = [];
  fn.translationsSeen = {};
  fn.countOf = (stage) => calls.filter((c) => c.stage === stage).length;
  fn.outDirsFor = (stage) =>
    calls
      .filter((c) => c.stage === stage)
      .map((c) => path.basename(c.argv[c.argv.indexOf('--out') + 1]));
  return fn;
}

/** A publisher that refuses, counting its calls so "the mapping is unchanged" cannot pass
 *  because the publish was never reached. */
function refusingPublisher(reason = 'no-svg') {
  const fn = () => {
    fn.calls += 1;
    return { ok: false, reason, message: `stub publisher refused: ${reason}` };
  };
  fn.calls = 0;
  return fn;
}

const live = (booksRoot, over = {}) => ({
  book: SLUG,
  chapter: '1',
  modules: null,
  figures: null,
  dryRun: false,
  stale: false,
  force: false,
  ...over,
});

/** Two legacy figure-id rows (liffraedi-2e's whole file is this shape) plus one new-route row. */
const mapping3 = () => [
  { figureId: 'legacy-1', outputName: 'LEGACY_ONE.png' },
  { figureId: 'legacy-2', outputName: 'LEGACY_TWO.png' },
  { originalImage: 'SOMETHING_ELSE', outputName: 'SOMETHING_ELSE_IS.svg', extension: '.svg' },
];

const rec = (result, basename) => result.figures.find((f) => f.basename === basename);
const mapEntries = (bookDir) =>
  JSON.parse(fs.readFileSync(path.join(bookDir, 'media', 'image-mapping.json'), 'utf-8'));

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 N2 — THE PURCHASE IS RECORDED BEFORE ANYTHING THAT CAN FAIL AFTER IT.
// Without this, adopting Task 4's key-set check converts a new DETECTION into a new LOSS: the
// paid Icelandic otherwise lives only in a mkdtemp directory nothing records and nothing rereads.
describe('the purchase is recorded before anything that can fail after it', () => {
  const short = (b, blocks) => ({
    __blocks: Object.fromEntries(
      blocks
        .filter((x) => x.send)
        .slice(0, -1)
        .map((x) => [x.key, [`IS ${x.key}`]])
    ),
  });

  it('writes the sidecar as soon as the MT returns, even when the post-MT check then FAILS', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 8 }), translate: short });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('failed-mt');
    // …AND all seven translations are on disk. A COUNT would pass against an implementation
    // that wrote a different seven, so compare the object.
    const onDisk = readSidecar(bookDir, 'FIG_A');
    expect(onDisk.blocks).toEqual({
      k0: 'IS k0',
      k1: 'IS k1',
      k2: 'IS k2',
      k3: 'IS k3',
      k4: 'IS k4',
      k5: 'IS k5',
      k6: 'IS k6',
    });
    expect(rec(result, 'FIG_A').reason).toMatch(/k7/); // it NAMES the key that was lost
    expect(spawn.countOf('compose')).toBe(0); // and it does not compose over the hole
  });

  // THE CONTROL. Same fixture, same stages, a complete return: without it the test above passes
  // against a driver that buckets every MT return as a failure.
  it('a complete return is translated, composed and published (the control)', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 8 }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(Object.keys(readSidecar(bookDir, 'FIG_A').blocks)).toHaveLength(8);
    expect(spawn.countOf('compose')).toBe(1);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
    expect(result.verdict.ok).toBe(true);
  });

  // 🔴 THE OTHER ARM OF THE KEY-SET CHECK, AND THE ONE THAT HAD NO EXERCISER AT ALL.
  // `verifyTranslatedKeys` reports `missing` (bought, nothing usable came back — it ships in
  // English) and `extra` (a key we never asked for — the payload belongs to another figure or
  // another vintage). The test above drives `missing` only, and its assertion `toMatch(/k7/)`
  // is satisfied under EITHER label, so the two filter bodies could be swapped with the whole
  // suite green (measured). The buckets and the exit code stay correct under a swap; only the
  // ONE message that tells a human whether a reader is seeing English inverts.
  //
  // ⚠️ BOTH ARMS ARE POPULATED HERE ON PURPOSE — `k1` was bought and lost, `GHOST` was never
  // asked for — because a case with one arm empty cannot tell a swap from the truth. The
  // assertions pin the LABEL TO THE KEY, not the presence of either.
  it('names the lost key and the unasked-for key under the RIGHT headings', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({
      prepare: () => ({ sendable: 2 }),
      translate: () => ({ __blocks: { k0: ['IS k0'], GHOST: ['IS ghost'] } }),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('failed-mt');
    const reason = rec(result, 'FIG_A').reason;
    expect(reason).toMatch(/BOUGHT AND NOT RETURNED \(these ship in English\): k1\./);
    expect(reason).toMatch(/RETURNED BUT NEVER ASKED FOR: GHOST\./);
    // …and the purchase is still on disk, both values, because step 7 precedes step 8.
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0', GHOST: 'IS ghost' });
    expect(spawn.countOf('compose')).toBe(0);
  });

  it('the minted sidecar carries the joined-arm alternatives (§C140 ㉔)', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({
      prepare: () => ({ sendable: 8 }),
      translate: () => ({
        __extra: {
          alternatives: { k0: { kept: 'joined', other: 'per-label k0', reason: 'disagree' } },
          mtJoined: { status: 'ok', labels: 8 },
        },
      }),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    const side = readSidecar(bookDir, 'FIG_A');
    expect(side.mtAlternatives).toEqual({
      k0: { kept: 'joined', other: 'per-label k0', reason: 'disagree' },
    });
    expect(side.mtJoined).toEqual({ status: 'ok', labels: 8 });
    // renderHash is over blocks ONLY — the new fields must not move it.
    expect(side.renderHash).toBe(computeRenderHash(side.blocks, COMPOSER_VERSION));
  });

  it('a payload with no alternatives mints a sidecar WITHOUT the fields (the control)', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 8 }) });
    await runFigures(live(booksRoot), { spawn, booksRoot });
    const side = readSidecar(bookDir, 'FIG_A');
    expect('mtAlternatives' in side).toBe(false);
    expect('mtJoined' in side).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
describe('a figure whose publish fails is never reported done', () => {
  // 🔴 D3. WHAT THIS TEST PROVES IS UNCHANGED; ITS TRIGGER HAD TO MOVE, AND MY OWN FIX IS WHY.
  // It used to force the refusal with an `outputName` that escapes media/ — a REAL
  // `unsafe-output-name` from the real publisher. money/F3 moved that decision into the
  // pre-flight, ahead of the money, so the old trigger now refuses with NO sidecar at all and
  // this test's whole premise (a purchase that a publish then refuses) is unreachable through
  // it. That the old trigger is now caught before the money is asserted next door, in "the
  // pre-flight refuses an UNPUBLISHABLE mapped entry before the money".
  //
  // The refusal here is therefore fabricated through `deps.publish`, which is what that seam
  // exists for. A REAL post-money refusal from the real publisher is still exercised — see
  // `sidecar-moved` in "a sidecar that moves during compose", where the trigger is a race the
  // pre-flight cannot possibly see.
  it('a refused publish leaves no composedHash, lands in failed-publish, and is NOT skipped next run', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
    });
    const spawn = fakeSpawn();
    const refuse = refusingPublisher();
    const first = await runFigures(live(booksRoot), { spawn, booksRoot, publish: refuse });

    expect(spawn.countOf('translate')).toBe(1); // the figure WAS bought — the premise
    expect(refuse.calls).toBe(1); // NON-VACUITY: the publish really was attempted
    expect(rec(first, 'FIG_A').outcome).toBe('failed-publish');
    expect(first.verdict.ok).toBe(false);
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.blocks).toEqual({ k0: 'IS k0', k1: 'IS k1' }); // the purchase is on disk
    expect(after.composedHash).toBeUndefined(); // the stamp is the publish-success marker
    expect(isStale(after)).toBe(true);

    // The second run: still not done, and it does NOT buy the figure again.
    const spawn2 = fakeSpawn();
    const second = await runFigures(live(booksRoot), { spawn: spawn2, booksRoot });
    expect(rec(second, 'FIG_A').outcome).not.toBe('skipped-current');
    expect(second.tally['skipped-current']).toBe(0);
    expect(spawn2.countOf('translate')).toBe(0); // R8: a sidecar exists, so nothing is bought
    expect(spawn2.countOf('compose')).toBe(1); // …and the control: it really did re-run
  });

  // 🔴 `publishFigureSvg` has THREE outcomes, not two: `fs.copyFileSync` is unguarded and throws
  // past every refusal. Proven with a real EACCES rather than a fabricated throw.
  it('buckets a THROW from publish as failed-publish', async () => {
    // The mapping entry is SEEDED, so the driver mints nothing and `media/` is untouched until
    // `publishFigureSvg`'s own unguarded `fs.copyFileSync`. Without that, the mint would throw
    // EACCES first and this test would pass while proving the wrong throw site.
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
    });
    const mediaDir = path.join(bookDir, 'media');
    fs.chmodSync(mediaDir, 0o500);
    // THE INSTRUMENT'S OWN CONTROL: running as root ignores the mode bits, and this test would
    // then pass for the wrong reason. Prove the directory really is unwritable first.
    let writable = true;
    try {
      fs.writeFileSync(path.join(mediaDir, '__probe__'), 'x');
      fs.rmSync(path.join(mediaDir, '__probe__'), { force: true });
    } catch {
      writable = false;
    }
    expect(writable).toBe(false);

    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').reason).toMatch(/EACCES/);
    expect(rec(result, 'FIG_A').reason).toMatch(/THREW/); // …from publish, not from the mint
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 §C140 ② ③ ⑨ — THE COMPOSER'S NOTES REACH THE OPERATOR. `figure-compose.py` copies its note lists
// out of compose-report.json into compose.json: formula formatting a translated label could not
// carry, words drawn at the floor that overhang, English-kept numbers given a decimal comma,
// blocks whose container detection failed, (§C140 ㊾ D5(a)) labels drawn from
// heldBlockValues ([USER]'s values), and (§C140 '6', G8) labels laid out on the source's row breaks
// or rows, drawn below their source size (R-16), or excluded from M1 (R-20). The figure is drawn and published either way — so
// these are NOTEs — but a list the driver never reads is a list nobody sees, and the remedy for
// most of them (a wrap point, a shorter word) is an editor's, in a panel keyed on the BLOCK KEY.
// ⚠️ THE FAKE COMPOSE IS THE SEAM, DELIBERATELY. `figure-compose.py`'s own suite
// (test_figure_compose.py §2h/§11) proves the lists land in compose.json; this proves the driver
// reads them from there. The free half cannot: every run in it is a dry run, which never composes.
describe("the composer's notes reach the verdict and the report", () => {
  const NOTES = {
    unformatted: [
      { key: 'k0', token: 'Na3PO4', stretch: '3', reason: 'absent', candidates: 0 },
      { key: 'k0', token: 'Na3PO4', stretch: '4', reason: 'absent', candidates: 0 },
    ],
    overflow: [
      {
        key: 'Percent|composition',
        block: 8,
        word: 'Prósentusamsetning',
        needPt: 68.37158203125001,
        budgetPt: 54.5,
        sizePt: 7.5,
        axis: 'width',
      },
    ],
    // multiplicity is data: a figure that draws one localised key twice names it twice
    localized: ['26.98', '26.98'],
    containerErrors: [{ key: 'k1', block: 1, why: 'error: KeyError' }],
    // §C140 ㊾ D5(a) — labels drawn from heldBlockValues ([USER]'s values). One key drawn in two
    // blocks is two entries (MattType's `No` is three), and still ONE figure in the NOTE.
    held: [
      { key: 'No', block: 11, changed: [0] },
      { key: 'No', block: 13, changed: [0] },
    ],
    // §C140 '6' (G8) — one label may carry both rules (M1 and M3 on one block).
    relaid: [
      {
        key: 'Serving|Size',
        block: 4,
        rule: 'source-breaks',
        sizePt: 8.75,
        shrunkFromPt: 9,
        anchors: 1,
      },
      { key: 'Serving|Size', block: 4, rule: 'source-rows', sizePt: 8.75, leadPt: 5.5 },
    ],
    belowSource: [{ key: 'Mass', block: 1, sizePt: 4.5, sourcePt: 5 }],
    anchorExcluded: [{ key: 'Small|contact', block: 4, changed: true }],
    // §C140 '6' R-5c2 — a label laid out in a box with the source's alignment.
    sourceAligned: [{ key: 'Oxidizer|Acid', block: 8 }],
    // figure register ㉓ — a label drawn line for line where labelPlacements says.
    placed: [{ key: 'Gold foil', block: 4, lines: 1, sizePt: 9 }],
  };
  const EMPTY = {
    unformatted: [],
    overflow: [],
    localized: [],
    containerErrors: [],
    held: [],
    relaid: [],
    belowSource: [],
    anchorExcluded: [],
    sourceAligned: [],
    placed: [],
  };
  const withNotes = (notes) => fakeSpawn({ compose: () => ({ __notes: notes }) });
  // §C140 '6' (G8) — the three verdict NOTEs T11 added, spelled once so each case below can demand an
  // EXACT reasons list: a count wired to a sibling's list must change which NOTEs appear.
  const RELAID_NOTE =
    "NOTE (not a failure): 1 figure(s) had labels laid out on the source's own row breaks or rows — the report names each";
  const BELOW_NOTE =
    'NOTE (not a failure): 1 figure(s) had labels drawn below their source size (R-16) — the report names each';
  const EXCLUDED_NOTE =
    "NOTE (not a failure): 1 figure(s) had labels laid out without M1's source-anchored cuts (anchorExclusions) — the report names each";
  const SOURCE_NOTE =
    "NOTE (not a failure): 1 figure(s) had labels laid out in a box with the source's alignment (sourceAlignedBoxes) — the report names each";
  const PLACED_NOTE =
    "NOTE (not a failure): 1 figure(s) had labels drawn where labelPlacements says ([USER]'s ruling) — the report names each";

  it('copies every list from compose.json onto the record, verbatim', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: withNotes(NOTES), booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(rec(result, 'FIG_A').composeNotes).toEqual(NOTES);
  });

  it('names each list once, as a NOTE, and the run stays ok', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: withNotes(NOTES), booksRoot });
    expect(result.verdict.reasons).toEqual([
      'NOTE (not a failure): 1 translated figure(s) carry formula formatting the composer could not place — the report names each',
      'NOTE (not a failure): 1 figure(s) carry label(s) drawn at the floor that overhang their space — the report names each',
      'NOTE (not a failure): 1 figure(s) had English-kept numbers drawn with a decimal comma',
      'NOTE (not a failure): 1 figure(s) had container detection fail — those labels were laid out as open',
      "NOTE (not a failure): 1 figure(s) drew labels from heldBlockValues ([USER]'s values) — the report names each",
      "NOTE (not a failure): 1 figure(s) had labels laid out on the source's own row breaks or rows — the report names each",
      'NOTE (not a failure): 1 figure(s) had labels drawn below their source size (R-16) — the report names each',
      "NOTE (not a failure): 1 figure(s) had labels laid out without M1's source-anchored cuts (anchorExclusions) — the report names each",
      "NOTE (not a failure): 1 figure(s) had labels laid out in a box with the source's alignment (sourceAlignedBoxes) — the report names each",
      PLACED_NOTE,
    ]);
    expect(result.verdict.ok).toBe(true);
  });

  it('counts FIGURES, not entries: two figures with notes are "2 figure(s)"', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A', 'FIG_B'] });
    const result = await runFigures(live(booksRoot), { spawn: withNotes(NOTES), booksRoot });
    expect(result.tally.translated).toBe(2); // the premise: both were composed and shipped
    expect(result.verdict.reasons.join('\n')).toMatch(
      /2 translated figure\(s\) carry formula formatting/
    );
  });

  it('the report names the figure and each key, overflow with 2-dp widths and its axis', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const text = summarise(
      await runFigures(live(booksRoot), { spawn: withNotes(NOTES), booksRoot })
    );
    expect(text).toContain('    FIG_A: "k0" stretch "3" of "Na3PO4" (absent)');
    expect(text).toContain('    FIG_A: "k0" stretch "4" of "Na3PO4" (absent)');
    expect(text).toContain(
      '    FIG_A: "Percent|composition" block 8 "Prósentusamsetning" needs 68.37 pt, budget 54.50 pt (width)'
    );
    expect(text).toContain('    FIG_A: "26.98", "26.98"');
    expect(text).toContain('    FIG_A: "k1" block 1 — error: KeyError');
    // §C140 ㊾ — one line per drawn occurrence, under its own heading, block numbers kept apart.
    // §C295 o18 (c) — each with its review status; this book has no figure-label-status.json.
    expect(text).toContain(
      "  labels drawn from heldBlockValues ([USER]'s values), by figure (2):\n" +
        '    FIG_A: "No" block 11 — provisional\n' +
        '    FIG_A: "No" block 13 — provisional\n' +
        '  → no figure-label-status.json in this book, so each held label reads provisional\n'
    );
    // §C140 '6' (G8) — one line per entry, an M1 shrink naming the size it shrank from.
    expect(text).toContain(
      "  labels laid out on the source's own row breaks or rows, by figure (2):\n" +
        '    FIG_A: "Serving|Size" block 4 re-cut at the source\'s row breaks at 8.75 pt (shrunk from 9.00 pt)\n' +
        '    FIG_A: "Serving|Size" block 4 on the source\'s own rows, lead 5.50 pt\n'
    );
    expect(text).toContain(
      '  labels drawn below their source size (R-16), by figure (1):\n' +
        '    FIG_A: "Mass" block 1 drawn at 4.50 pt, source 5.00 pt\n'
    );
    expect(text).toContain(
      "  labels laid out without M1's source-anchored cuts (anchorExclusions), by figure (1):\n" +
        '    FIG_A: "Small|contact" block 4 — M1 would have cut it differently\n'
    );
    // §C140 '6' R-5c2 — one line per source-aligned box.
    expect(text).toContain(
      "  labels laid out in a box with the source's alignment (sourceAlignedBoxes), by figure (1):\n" +
        '    FIG_A: "Oxidizer|Acid" block 8\n'
    );
    // figure register ㉓ — one line per placed label.
    expect(text).toContain(
      "  labels drawn where labelPlacements says ([USER]'s ruling), by figure (1):\n" +
        '    FIG_A: "Gold foil" block 4 on 1 line(s) at 9.00 pt\n'
    );
  });

  // §C140 '6' (G8) — a source-breaks entry with no shrink names no size it shrank from, an exclusion
  // that changes nothing says so, and a rule this driver does not know prints as its raw string,
  // never as `undefined`.
  it('prints an unshrunk re-cut, an inert exclusion and an unknown relaid rule without inventing anything', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const notes = {
      ...EMPTY,
      relaid: [
        { key: 'k5', block: 5, rule: 'source-breaks', sizePt: 9, shrunkFromPt: null, anchors: 2 },
        { key: 'k6', block: 6, rule: 'some-later-rule', sizePt: 9 },
      ],
      anchorExcluded: [{ key: 'k7', block: 7, changed: false }],
    };
    const result = await runFigures(live(booksRoot), { spawn: withNotes(notes), booksRoot });
    // relaid and anchorExcluded set, belowSource empty: exactly those two NOTEs, in the verdict's order.
    expect(result.verdict.reasons).toEqual([RELAID_NOTE, EXCLUDED_NOTE]);
    const text = summarise(result);
    const lines = text.split('\n').filter((l) => l.startsWith('    FIG_A: "k'));
    expect(lines).toEqual([
      '    FIG_A: "k5" block 5 re-cut at the source\'s row breaks at 9.00 pt',
      '    FIG_A: "k6" block 6 some-later-rule',
      '    FIG_A: "k7" block 7 — M1 would have changed nothing',
    ]);
    expect(text).not.toMatch(/undefined/);
  });

  // §C140 '6' (G8) — EACH COUNT READS ITS OWN LIST. With one list set alone, the verdict carries exactly
  // that list's NOTE: a count wired to a sibling's list either drops it or adds the sibling's. The NOTES
  // fixture above cannot tell them apart (all three set on one figure), and the k5/k6/k7 case cannot see
  // relaid and anchorExcluded swapped (both set there) — only one-list-alone cases see every miswiring.
  it.each([
    ['relaid', { key: 'r', block: 1, rule: 'source-rows', sizePt: 5, leadPt: 5.5 }, RELAID_NOTE],
    ['belowSource', { key: 'b', block: 2, sizePt: 4.5, sourcePt: 5 }, BELOW_NOTE],
    ['anchorExcluded', { key: 'x', block: 3, changed: true }, EXCLUDED_NOTE],
    ['sourceAligned', { key: 's', block: 4 }, SOURCE_NOTE],
    ['placed', { key: 'p', block: 5, lines: 2, sizePt: 7.2 }, PLACED_NOTE],
  ])('a compose.json carrying only %s gives exactly its own NOTE', async (list, entry, note) => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), {
      spawn: withNotes({ ...EMPTY, [list]: [entry] }),
      booksRoot,
    });
    expect(rec(result, 'FIG_A').composeNotes[list]).toEqual([entry]); // the premise: the list was read
    expect(result.verdict).toEqual({ ok: true, reasons: [note] });
  });

  // An overflow entry need not carry a word (a line-count overhang names none) or an axis (a
  // composer that predates it). The line must still print, and never as "undefined".
  it('prints an overflow with no word and no axis without inventing either', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const bare = {
      ...EMPTY,
      overflow: [{ key: 'k1', block: 1, word: null, needPt: 40, budgetPt: 33.999999999999986 }],
    };
    const text = summarise(
      await runFigures(live(booksRoot), { spawn: withNotes(bare), booksRoot })
    );
    const lines = text.split('\n').filter((l) => l.startsWith('    FIG_A: "k1"'));
    expect(lines).toEqual(['    FIG_A: "k1" block 1 a line needs 40.00 pt, budget 34.00 pt']);
  });

  // A HEIGHT overhang is not a width one: its need is a glyph-box height and re-wrapping the label
  // makes it worse, so the line names what overhangs. A width entry whose glyph box ALSO misses its
  // height budget names both, never the width alone.
  it('prints a height overhang as a glyph box, and a width entry that also misses height as both', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const notes = {
      ...EMPTY,
      overflow: [
        {
          key: 'k2',
          block: 2,
          word: null,
          needPt: 40.04,
          budgetPt: 39.5,
          sizePt: 7.5,
          axis: 'height',
        },
        {
          key: 'k3',
          block: 3,
          word: 'Prósentusamsetning',
          needPt: 70.5,
          budgetPt: 36,
          sizePt: 7.5,
          axis: 'width',
          linePt: 70.5,
          heightNeedPt: 7.05,
          heightBudgetPt: 2,
        },
      ],
    };
    const text = summarise(
      await runFigures(live(booksRoot), { spawn: withNotes(notes), booksRoot })
    );
    const lines = text.split('\n').filter((l) => l.startsWith('    FIG_A: "k'));
    expect(lines).toEqual([
      '    FIG_A: "k2" block 2 glyph box needs 40.04 pt, height budget 39.50 pt (height)',
      '    FIG_A: "k3" block 3 "Prósentusamsetning" needs 70.50 pt, budget 36.00 pt (width); ' +
        'glyph box needs 7.05 pt, height budget 2.00 pt',
    ]);
  });

  // THE CONTROL, AND THE OLDER WRAPPER. A compose.json carrying only `outputPath` — what every
  // figure-compose.py before §C140 writes — reads as empty lists: no NOTE, no section.
  // Without it every assertion above passes against a driver that invents notes.
  it('a compose.json with no lists reads as empty lists and says nothing', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(rec(result, 'FIG_A').composeNotes).toEqual(EMPTY);
    expect(result.verdict).toEqual({ ok: true, reasons: [] });
    expect(summarise(result)).not.toMatch(
      /decimal comma|overhang|formula formatting|container|heldBlockValues|row breaks|source size|anchorExclusions|artworkEdits|sourceAlignedBoxes|labelPlacements/
    );
  });

  // 🔴 COUNTED OVER `translated` ONLY, like the undecoded NOTE. A figure whose publish then failed
  // shipped nothing and already carries its own fatal reason; its notes describe no reader's page.
  it('a figure whose publish failed carries no NOTE, though compose reported lists', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), {
      spawn: withNotes(NOTES),
      booksRoot,
      publish: refusingPublisher(),
    });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').composeNotes).toEqual(NOTES); // the premise: the lists were read
    expect(result.verdict.reasons.filter((r) => r.startsWith('NOTE'))).toEqual([]);
  });

  // 🔴 §C140 ㊾ D5(a) — A HELD LABEL ALSO REACHES READERS THROUGH A TEXTLESS RECOMPOSE (§C159).
  // Two of the seven ruled figures, HNO2_img (ch07) and OxStNonmts (ch18), are `copied-textless`:
  // a 0-ISK `--stale --dry-run` files both as "would be recomposed from source artwork over its
  // existing copy". Their held labels are drawn by that recompose and published, so the held NOTE
  // and section must count a PUBLISHED copied-textless figure — which `figuresWithComposeNote`,
  // keyed on `translated` (the ㊹ shape), would hide. The figure's `localized` list is the control
  // that the other four lists stay translated-only.
  const textlessHeld = {
    prepare: () => ({
      sendable: 0,
      imageXObjects: 0,
      paintOps: 9,
      __blocks: [{ key: 'kC', english: 'C', lines: ['C'], arc: false, send: false }],
    }),
    compose: () => ({
      __notes: { held: [{ key: 'kC', block: 0, changed: [0] }], localized: ['1.5'] },
    }),
  };
  const textlessBook = () =>
    makeBook({
      figures: ['FIG_TEXTLESS'],
      mapping: [
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
      ],
    });

  it('names the held labels of a PUBLISHED copied-textless figure, in the NOTE and the report', async () => {
    const { booksRoot } = textlessBook();
    const result = await runFigures(live(booksRoot), {
      spawn: fakeSpawn(textlessHeld),
      booksRoot,
    });
    const r = rec(result, 'FIG_TEXTLESS');
    expect(r.outcome).toBe('copied-textless'); // the premise: still a copy, never `translated`
    expect(r.published).toMatchObject({ outputName: 'FIG_TEXTLESS_IS.svg' });
    expect(r.composeNotes.held).toEqual([{ key: 'kC', block: 0, changed: [0] }]);
    expect(result.verdict).toEqual({
      ok: true,
      reasons: [
        "NOTE (not a failure): 1 figure(s) drew labels from heldBlockValues ([USER]'s values) — the report names each",
      ],
    });
    const text = summarise(result);
    expect(text).toContain(
      "  labels drawn from heldBlockValues ([USER]'s values), by figure (1):\n" +
        '    FIG_TEXTLESS: "kC" block 0 — provisional\n'
    );
    expect(text).not.toMatch(/decimal comma/); // the control: `localized` stays translated-only
  });

  it('a copied-textless figure whose publish failed names no held label', async () => {
    const { booksRoot } = textlessBook();
    const result = await runFigures(live(booksRoot), {
      spawn: fakeSpawn(textlessHeld),
      booksRoot,
      publishTextless: () => ({ ok: false, reason: 'stub', message: 'stub publisher refused' }),
    });
    const r = rec(result, 'FIG_TEXTLESS');
    expect(r.outcome).toBe('failed-publish');
    expect(r.composeNotes.held).toHaveLength(1); // the premise: the list was read
    expect(result.verdict.reasons.filter((x) => x.startsWith('NOTE'))).toEqual([]);
    expect(summarise(result)).not.toMatch(/heldBlockValues/);
  });
});

// §C295 o18 (c), [USER] 2026-12-06 — THE HELD LIST PRINTS EACH LABEL'S REVIEW STATUS, read from the
// book's figure-label-status.json against heldBlockValues (tools/lib/figure-label-status.js). The
// held table is injected (`deps.heldBlockValues`) so a fixture figure can hold a value; the status
// file is the temp book's own.
describe("the held list prints each label's review status", () => {
  const heldNotes = fakeSpawn({
    compose: () => ({
      __notes: {
        held: [
          { key: 'No', block: 11, changed: [0] },
          { key: 'No', block: 13, changed: [0] },
        ],
      },
    }),
  });
  const withStatus = (heldLabels) => {
    const made = makeBook({ figures: ['FIG_A'] });
    fs.writeFileSync(
      path.join(made.bookDir, 'figure-label-status.json'),
      `${JSON.stringify({ about: 'test', heldLabels }, null, 2)}\n`
    );
    return made;
  };
  const report = async (booksRoot, spawn = heldNotes) =>
    summarise(
      await runFigures(live(booksRoot), {
        spawn,
        booksRoot,
        heldBlockValues: { FIG_A: { No: 'Nei' } },
      })
    );

  it("prints the entry's status when it records the held value, and no missing-file line", async () => {
    const { booksRoot } = withStatus({
      FIG_A: { No: { value: 'Nei', reviewStatus: 'confirmed' } },
    });
    const text = await report(booksRoot);
    expect(text).toContain(
      "  labels drawn from heldBlockValues ([USER]'s values), by figure (2):\n" +
        '    FIG_A: "No" block 11 — confirmed\n' +
        '    FIG_A: "No" block 13 — confirmed\n'
    );
    expect(text).not.toMatch(/no figure-label-status\.json/);
  });

  it('prints provisional, with a warning, when the entry records another value', async () => {
    const { booksRoot } = withStatus({
      FIG_A: { No: { value: 'Ekki', reviewStatus: 'confirmed' } },
    });
    expect(await report(booksRoot)).toContain(
      '    FIG_A: "No" block 11 — provisional  ⚠️ stale status entry (records "Ekki")\n'
    );
  });

  it('prints provisional, with a warning, when the file has no entry for the label', async () => {
    const { booksRoot } = withStatus({});
    expect(await report(booksRoot)).toContain(
      '    FIG_A: "No" block 11 — provisional  ⚠️ no status entry\n'
    );
  });

  it('a malformed status file refuses the run before anything is spawned', async () => {
    const { booksRoot } = withStatus({
      FIG_A: { No: { value: 'Nei', reviewStatus: 'settled' } },
    });
    const spawn = fakeSpawn({});
    await expect(
      runFigures(live(booksRoot), { spawn, booksRoot, heldBlockValues: { FIG_A: { No: 'Nei' } } })
    ).rejects.toThrow(/figure-label-status\.json/);
    expect(spawn.calls).toEqual([]);
  });
});

// §C295 blocker 9, Q3 (b) — THE REPORT PRINTS THE `sidecarLabels` LINES `figure-sidecar-rulings.js
// --check` PRINTS, for the figures this run worked on: a ruling an editor's change superseded (read
// from the sidecar on disk) and a reversal recorded by hand whose commit is not yet classified (read
// from committed history). The history reader is ALWAYS injected here: the temp book is outside the
// repository, and CI's clone is one commit deep, so the real reader would answer differently there.
describe('the report prints the sidecarLabels superseded and pending lines', () => {
  const BOUGHT = '1'.repeat(40);
  const RULE = '2'.repeat(40);
  const PROD = 'f'.repeat(40);
  const ruled = (value) => ({
    value,
    reviewStatus: 'provisional',
    origin: 'review-answer',
    commit: RULE,
    bought: 'One',
  });
  const book = ({ sidecarLabels, sidecars }) => {
    const made = makeBook({ figures: ['FIG_A'], sidecars });
    const doc = { about: 'test', heldLabels: {}, ...(sidecarLabels ? { sidecarLabels } : {}) };
    fs.writeFileSync(
      path.join(made.bookDir, 'figure-label-status.json'),
      `${JSON.stringify(doc, null, 2)}\n`
    );
    return made;
  };
  const historyReader = (histories) => {
    const calls = [];
    const fn = (bookDir) => {
      calls.push(bookDir);
      return histories;
    };
    fn.calls = calls;
    return fn;
  };
  const rev = (commit, blocks, extra = {}) => ({ commit, blocks, ...extra });
  const run = (booksRoot, readSidecarHistories) =>
    runFigures(live(booksRoot), { spawn: fakeSpawn({}), booksRoot, readSidecarHistories });
  const HEADING = '  sidecar labels from figure-label-status.json, by figure (1):\n';

  it("prints a ruling an editor's change superseded, and adds nothing to the verdict", async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_A: { One: ruled('Regla') } },
      sidecars: { FIG_A: currentSidecar('FIG_A', { One: 'Ritst' }, { state: 'approved' }) },
    });
    const reader = historyReader({
      FIG_A: [
        rev(BOUGHT, { One: 'One' }),
        rev(RULE, { One: 'Regla' }),
        rev(PROD, { One: 'Ritst' }, { state: 'approved' }),
      ],
    });
    const result = await run(booksRoot, reader);
    const text = summarise(result);
    expect(text).toContain(
      HEADING +
        '    superseded: FIG_A "One": the sidecar holds "Ritst" (state approved), the ruling ' +
        'recorded "Regla" (provisional): superseded by the editors\' layer\n'
    );
    expect(text).not.toMatch(/other sidecar-label finding/);
    expect(result.verdict.reasons.join('\n')).not.toMatch(/superseded|sidecarLabels|sidecar label/);
  });

  it('prints a reversal recorded by hand whose commit is not classified', async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_A: { One: ruled('Nytt') } },
      sidecars: { FIG_A: currentSidecar('FIG_A', { One: 'Nytt' }) },
    });
    const reader = historyReader({
      FIG_A: [rev(BOUGHT, { One: 'One' }), rev(RULE, { One: 'Regla' }), rev(PROD, { One: 'Nytt' })],
    });
    const text = summarise(await run(booksRoot, reader));
    expect(reader.calls.length).toBeGreaterThan(0);
    expect(text).toContain(
      HEADING +
        '    pending: FIG_A "One": recorded by hand, and last changed by fffffffff, which the ' +
        'entry does not name: classify fffffffff in RULING_COMMITS and run --write\n'
    );
  });

  it('prints nothing, and reads no history, when the status file has no sidecarLabels', async () => {
    const { booksRoot } = book({
      sidecars: { FIG_A: currentSidecar('FIG_A', { One: 'Ritst' }, { state: 'approved' }) },
    });
    const reader = historyReader({});
    const text = summarise(await run(booksRoot, reader));
    expect(text).not.toMatch(/sidecar labels from/);
    expect(reader.calls).toEqual([]);
  });

  it('leaves out the entries of a figure this run did not work on', async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_B: { One: ruled('Regla') } },
      sidecars: {
        FIG_A: currentSidecar('FIG_A', { One: 'Eitt' }),
        FIG_B: currentSidecar('FIG_B', { One: 'Ritst' }, { state: 'approved' }),
      },
    });
    const reader = historyReader({});
    const text = summarise(await run(booksRoot, reader));
    expect(text).not.toMatch(/sidecar labels from|FIG_B/);
    expect(reader.calls).toEqual([]);
  });

  it('a history it cannot read becomes a note; the superseded lines still print', async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_A: { One: ruled('Regla') } },
      sidecars: { FIG_A: currentSidecar('FIG_A', { One: 'Ritst' }, { state: 'approved' }) },
    });
    const text = summarise(
      await run(booksRoot, () => {
        throw new Error('this clone is shallow');
      })
    );
    expect(text).toContain('    superseded: FIG_A "One"');
    expect(text).toContain('  → pending reversals not read: this clone is shallow\n');
  });

  it('points to --check when these figures have a finding the section does not print', async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_A: { One: ruled('Regla') } },
      sidecars: { FIG_A: currentSidecar('FIG_A', { One: 'Breytt' }) },
    });
    const reader = historyReader({
      FIG_A: [rev(BOUGHT, { One: 'One' }), rev(RULE, { One: 'Regla' })],
    });
    expect(summarise(await run(booksRoot, reader))).toContain(
      `  → 1 other sidecar-label finding(s) for these figures: run node ` +
        `tools/figure-sidecar-rulings.js --book ${SLUG} --check\n`
    );
  });

  it('a malformed sidecarLabels refuses the run before anything is spawned', async () => {
    const { booksRoot } = book({
      sidecarLabels: { FIG_A: { One: { ...ruled('Regla'), reviewStatus: 'settled' } } },
    });
    const spawn = fakeSpawn({});
    await expect(
      runFigures(live(booksRoot), { spawn, booksRoot, readSidecarHistories: historyReader({}) })
    ).rejects.toThrow(/sidecarLabels FIG_A "One"/);
    expect(spawn.calls).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 §C140 '6' R-15a / G8 — A FIGURE DRAWN ON [USER]'S EDITED ARTWORK IS NAMED. `figure-prepare.py`
// applies the figure's `artworkEdits` entry to the STAGED artwork and records what it did in
// prepare.json `artworkEdits` ({op, selected, objects} per op; no key at all for a figure with no
// entry). prepare.json does not outlive the run, so the driver copies the list onto the record, and
// the verdict and report name every figure that SHIPPED a picture composed from that artwork —
// `held`'s stance: translated, or a published copied-textless recompose, and only once composed.
describe('a figure drawn on artworkEdits-edited artwork reaches the verdict and the report', () => {
  const EDITS = [
    { op: 'move-edge', selected: 4, objects: [{ bbox: [1, 2, 3, 4], edge: 'left', to: 244.334 }] },
    { op: 'move-text', selected: 17, objects: [{ text: 'Start', origin: [1, 2] }] },
  ];
  const edited = (extra = {}) => fakeSpawn({ prepare: () => ({ artworkEdits: EDITS, ...extra }) });
  const NOTE =
    "NOTE (not a failure): 1 figure(s) were drawn on artwork edited by artworkEdits ([USER]'s edits) — the report names each";

  it('copies prepare.json artworkEdits onto the record, NOTEs it once and names each op', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: edited(), booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(rec(result, 'FIG_A').artworkEdits).toEqual(EDITS);
    expect(result.verdict).toEqual({ ok: true, reasons: [NOTE] });
    expect(summarise(result)).toContain(
      "  edits applied to the artwork by artworkEdits ([USER]'s edits), by figure (2):\n" +
        '    FIG_A: move-edge on 4 object(s)\n' +
        '    FIG_A: move-text on 17 object(s)\n'
    );
  });

  it('a prepare.json with no artworkEdits key is an empty list and says nothing', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(rec(result, 'FIG_A').artworkEdits).toEqual([]);
    expect(result.verdict).toEqual({ ok: true, reasons: [] });
    expect(summarise(result)).not.toMatch(/artworkEdits/);
  });

  it('a figure whose publish failed shipped no edited artwork: no NOTE, no section', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), {
      spawn: edited(),
      booksRoot,
      publish: refusingPublisher(),
    });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').artworkEdits).toEqual(EDITS); // the premise: the list was read
    expect(result.verdict.reasons.filter((r) => r.startsWith('NOTE'))).toEqual([]);
    expect(summarise(result)).not.toMatch(/artworkEdits/);
  });

  // A dry run composes nothing, so — like `held` — it names no figure as drawn on edited artwork,
  // although prepare applied the edit and the record carries it.
  it('a dry run records the edits and names no figure', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot, { dryRun: true }), {
      spawn: edited(),
      booksRoot,
    });
    expect(rec(result, 'FIG_A').artworkEdits).toEqual(EDITS);
    expect(result.verdict.reasons.filter((r) => r.startsWith('NOTE'))).toEqual([]);
  });

  it('a PUBLISHED copied-textless recompose drawn on edited artwork is named too', async () => {
    const { booksRoot } = makeBook({
      figures: ['FIG_TEXTLESS'],
      mapping: [
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
      ],
    });
    const result = await runFigures(live(booksRoot), {
      spawn: edited({
        sendable: 0,
        imageXObjects: 0,
        paintOps: 9,
        __blocks: [{ key: 'kC', english: 'C', lines: ['C'], arc: false, send: false }],
      }),
      booksRoot,
    });
    const r = rec(result, 'FIG_TEXTLESS');
    expect(r.outcome).toBe('copied-textless'); // the premise: still a copy, never `translated`
    expect(r.published).toMatchObject({ outputName: 'FIG_TEXTLESS_IS.svg' });
    expect(result.verdict).toEqual({ ok: true, reasons: [NOTE] });
    expect(summarise(result)).toContain('    FIG_TEXTLESS: move-edge on 4 object(s)\n');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 THE SIDECAR MOVING UNDER A COMPOSE. The driver reads every sidecar up front, hands the
// FILE to `figure-compose.py` as `--translations`, and the publisher re-reads that same file
// afterwards to merge its stamp in. A `writeSidecar` landing inside that window — a head
// editor pressing approve on the figure being recomposed — used to make the stamp certify
// blocks the SVG was never drawn from, and every downstream surface then agreed the figure was
// finished: `composedHash === renderHash`, effectiveState 'approved', no badge, `isStale`
// false. The reader kept the PRE-correction artwork permanently, and only `--force` ever
// revisited it.
describe('a sidecar that moves during compose', () => {
  const V1 = { k0: 'IS-k0-VERSION-ONE', k1: 'IS-k1' };
  const V2 = { k0: 'IS-k0-SECOND-CORRECTION', k1: 'IS-k1' };
  const H1 = computeRenderHash(V1, COMPOSER_VERSION);
  const H2 = computeRenderHash(V2, COMPOSER_VERSION);

  /** A book whose one figure has an approved-but-never-composed sidecar: stale, recomposable. */
  const staleBook = () =>
    makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
      sidecars: {
        FIG_A: {
          version: 1,
          basename: 'FIG_A',
          state: 'approved',
          renderHash: H1,
          composerVersion: COMPOSER_VERSION,
          blocks: V1,
        },
      },
    });

  it('REFUSES to publish, and does not certify blocks the SVG was never composed from', async () => {
    const { booksRoot, bookDir } = staleBook();
    const composedFrom = [];
    // The plan callback fires inside the compose stage, before the SVG is written — exactly
    // where the real composer has already read its --translations and not yet drawn. It reads
    // the same file the composer would, then lands the concurrent approval: byte-for-byte what
    // `applyApprovedFigureEdits` writes (new blocks, new renderHash, no composedHash to carry).
    const spawn = fakeSpawn({
      compose: () => {
        composedFrom.push(readSidecar(bookDir, 'FIG_A').blocks.k0);
        writeSidecar(bookDir, 'FIG_A', {
          version: 1,
          basename: 'FIG_A',
          state: 'approved',
          renderHash: H2,
          composerVersion: COMPOSER_VERSION,
          blocks: V2,
        });
        return {};
      },
    });
    const result = await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });

    // The instrument's own control: the composer really did read the OLD blocks, so the SVG
    // it produced is V1 artwork and stamping H2 on it would be a lie.
    expect(composedFrom).toEqual(['IS-k0-VERSION-ONE']);
    expect(spawn.countOf('translate')).toBe(0); // R8: a sidecar exists, so nothing was bought

    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').reason).toMatch(/sidecar-moved/);

    // The editor's correction survives untouched, and carries NO stamp — so the figure reads
    // stale and the next run recomposes it from V2 instead of skipping it for ever.
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.blocks).toEqual(V2);
    expect(after.composedHash).toBeUndefined();
    expect(isStale(after)).toBe(true);
    // …and no V1 artwork was published under the V2 stamp.
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(false);
  });

  it('the next run finishes the figure from the corrected blocks', async () => {
    // The recovery arm. Without it, "refuses" would be indistinguishable from "wedged".
    const { booksRoot, bookDir } = staleBook();
    let raced = false;
    const spawn = fakeSpawn({
      compose: () => {
        if (!raced) {
          raced = true;
          writeSidecar(bookDir, 'FIG_A', {
            version: 1,
            basename: 'FIG_A',
            state: 'approved',
            renderHash: H2,
            composerVersion: COMPOSER_VERSION,
            blocks: V2,
          });
        }
        return {};
      },
    });
    await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });
    const second = await runFigures(live(booksRoot, { stale: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    expect(rec(second, 'FIG_A').outcome).toBe('translated');
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.composedHash).toBe(H2);
    expect(isStale(after)).toBe(false);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
  });

  it('publishes normally when nothing moves — the control', async () => {
    // The same fixture and the same stage sequence with the concurrent write removed. Without
    // it, a driver that refused every publish would satisfy the refusal above.
    const { booksRoot, bookDir } = staleBook();
    const result = await runFigures(live(booksRoot, { stale: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(readSidecar(bookDir, 'FIG_A').composedHash).toBe(H1);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
  });

  it('a benign approval that leaves the blocks alone still publishes', async () => {
    // 🔴 THE FALSE-POSITIVE ARM, and the reason the check is keyed on `renderHash` rather than
    // on the file's bytes or its mtime. Approving unchanged blocks rewrites the sidecar with a
    // new `state` and the SAME hash; the SVG really was composed from those blocks, so
    // refusing here would strand the very approval the editor just made.
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
      sidecars: { FIG_A: madeSidecar('FIG_A', V1) }, // no state: an unreviewed mint
    });
    const spawn = fakeSpawn({
      compose: () => {
        writeSidecar(bookDir, 'FIG_A', {
          version: 1,
          basename: 'FIG_A',
          state: 'approved', // the editor approved; the BLOCKS did not move
          renderHash: H1,
          composerVersion: COMPOSER_VERSION,
          blocks: V1,
        });
        return {};
      },
    });
    const result = await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.state).toBe('approved'); // the approval survived the merge
    expect(after.composedHash).toBe(H1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 R8 — THE ONLY SPENDABLE FIGURE IS ONE WITH NO SIDECAR. After an editor's correction the
// sidecar's blocks ARE the corrected Icelandic; re-running the MT would overwrite the
// correction AND charge for it. To re-buy, a human deletes the `.is.json`.
// ⚠️ The title said "--stale and --force spend NOTHING" until §C140 ㊴. Over a figure with a
// sidecar neither spends; but `--force`, like a plain run, buys a figure with NO sidecar — only
// `--stale` never buys (that is the ㊴ describe further down).
describe('--stale and --force never RE-buy a figure that has a sidecar', () => {
  const STALE = { FIG_A: madeSidecar('FIG_A', { k0: 'IS k0', k1: 'IS k1' }) };

  it('spends NOTHING on --stale: it recomposes from the sidecar’s own blocks', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A', 'FIG_B'], sidecars: STALE });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });

    expect(spawn.countOf('translate')).toBe(0);
    // THE CONTROLS, in the same run: --stale narrowed to the sidecar-bearing figure, and that
    // figure was really recomposed and really published.
    expect(result.figures.map((f) => f.basename)).toEqual(['FIG_A']);
    expect(spawn.countOf('compose')).toBe(1);
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
    // …and the recompose composed from the SIDECAR, not from a fresh MT payload.
    const composeCall = spawn.calls.find((c) => c.stage === 'compose');
    expect(composeCall.argv).toContain(sidecarPath(bookDir, 'FIG_A'));
  });

  it('spends NOTHING on --force over a figure with a sidecar, and --force is what makes a current figure move', async () => {
    const blocks = { k0: 'IS k0', k1: 'IS k1' };
    const make = () =>
      makeBook({ figures: ['FIG_A'], sidecars: { FIG_A: currentSidecar('FIG_A', blocks) } });

    // Without --force, a current figure is skipped before anything is resolved or prepared.
    const plain = make();
    const spawnPlain = fakeSpawn();
    const skipped = await runFigures(live(plain.booksRoot), {
      spawn: spawnPlain,
      booksRoot: plain.booksRoot,
    });
    expect(rec(skipped, 'FIG_A').outcome).toBe('skipped-current');
    expect(spawnPlain.countOf('compose')).toBe(0);

    // With --force it is recomposed and republished — and STILL costs nothing.
    const forced = make();
    const spawnForced = fakeSpawn();
    const result = await runFigures(live(forced.booksRoot, { force: true }), {
      spawn: spawnForced,
      booksRoot: forced.booksRoot,
    });
    expect(spawnForced.countOf('translate')).toBe(0);
    expect(spawnForced.countOf('compose')).toBe(1);
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(result.tally['skipped-current']).toBe(0);
  });

  // 🔴 THE TEST THE RULE EXISTS FOR. Drives the REAL publisher over an APPROVED sidecar whose
  // Icelandic an editor corrected, carrying a STALE composedHash — the §C138 shape.
  it('does not overwrite an editor’s corrected text, and the approval survives the recompose', async () => {
    const corrected = { k0: 'Celsíus', k1: 'Suðumark' };
    const approved = {
      version: 1,
      basename: 'FIG_A',
      state: 'approved',
      renderHash: computeRenderHash(corrected, COMPOSER_VERSION),
      composedHash: 'STALE-FROM-AN-OLDER-COMPOSE',
      composerVersion: COMPOSER_VERSION,
      blocks: corrected,
    };
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'], sidecars: { FIG_A: approved } });
    const rawBefore = fs.readFileSync(sidecarPath(bookDir, 'FIG_A'), 'utf-8');
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });

    expect(spawn.countOf('translate')).toBe(0);
    // 🔴 THE RULE ITSELF, NOT ITS CONSEQUENCE: a recompose writes the sidecar under NO
    // circumstances — the publisher's stamp is the only write. The assertions below on
    // `blocks`/`state` would all pass against a driver that REWROTE the file faithfully, and
    // the rewrite that drops `state` is exactly the failure this rule exists to forbid.
    expect(rec(result, 'FIG_A').sidecarWritten).toBe(false);
    const norm = (t) =>
      t
        .split('\n')
        .map((l) => l.trim().replace(/,$/, ''))
        .filter(Boolean);
    const rawAfter = fs.readFileSync(sidecarPath(bookDir, 'FIG_A'), 'utf-8');
    const added = norm(rawAfter).filter((l) => !norm(rawBefore).includes(l));
    // TWO lines changed, and both are the publish stamp: `composedHash` (which text the SVG was
    // drawn from) and `composedVersion` (which composer drew it). Nothing else moved.
    expect(added).toHaveLength(2);
    expect(added.map((l) => l.split(':')[0])).toEqual(['"composedHash"', '"composedVersion"']);
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.blocks).toEqual(corrected); // the correction is untouched
    expect(after.state).toBe('approved'); // and so is the head editor's approval
    expect(after.composedHash).toBe(after.renderHash); // the stamp converged (§C138)
    // ⚠️ ON DISK, not the publisher's return value: the shipped bug returned the right hash
    // while writing the stale one, so a test reading the return value passed vacuously.
    expect(after.composedHash).not.toBe('STALE-FROM-AN-OLDER-COMPOSE');
  });

  // 🔴 THE ONE LINE THAT KEEPS A PHOTOGRAPH OFF THE PAID PATH, AND IT HAD NO EXERCISER.
  // `processFigureLive` opens with `if (rec.outcome !== 'translated') return;` — the sole
  // separator between classification and the money. Widening it by one token
  // (`&& rec.outcome !== 'copied-photo'`, or the same for copied-textless) left the whole
  // suite green, MEASURED, because no fixture in either suite put a non-translated figure in front
  // of the live path with a mapping entry behind it.
  //
  // The cost is not a refund — it is a full-chapter false red. A `copied-*` figure has
  // `sendable === 0`, so `blocks.json` carries no `send:true` block and
  // `translate-blocks.mjs`'s own `blocks.filter((b) => b.send)` makes ZERO API requests: it
  // writes `blocks: {}`, `normaliseTranslations` yields nothing, and the figure lands
  // `failed-mt` with "translations-api.json is absent or carries no usable translation". On
  // real chemistry ch04 that is 8 of 30 figures reported as MT failures an operator cannot
  // tell from real ones.
  //
  // ⚠️ THE ASSERTION IS ON `outDirsFor('translate')` — NAMED, NOT COUNTED — plus `spent` on
  // each copy. `rec.spent` is the driver's own record of "the MT was spawned for this figure"
  // and had ZERO assertions anywhere in either suite before this test; it is a second,
  // independent kill for the same mutation.
  it('never spawns the MT for a copied figure, however the chapter is mixed', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_PHOTO', 'FIG_TEXTLESS', 'FIG_TEXT'],
      // Mapped, so nothing else can refuse these figures ahead of the guard under test: the
      // pre-flight must have no reason of its own to stop them.
      mapping: [
        { originalImage: 'FIG_PHOTO', outputName: 'FIG_PHOTO_IS.png', extension: '.png' },
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.png', extension: '.png' },
        { originalImage: 'FIG_TEXT', outputName: 'FIG_TEXT_IS.svg', extension: '.svg' },
      ],
    });
    const spawn = fakeSpawn({
      prepare: (b) => {
        // The two copied shapes are DIFFERENT branches of classifyFigure and both must be
        // held back: `imageXObjects > 0 && paintOps === 0` is copied-photo, anything else with
        // sendable 0 is copied-textless. The fake's defaults are paintOps 5, so a bare
        // `sendable: 0` would only ever produce the second of the two.
        if (b === 'FIG_PHOTO') return { sendable: 0, imageXObjects: 1, paintOps: 0, __blocks: [] };
        if (b === 'FIG_TEXTLESS')
          return { sendable: 0, imageXObjects: 0, paintOps: 9, __blocks: [] };
        return { sendable: 2 };
      },
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    // The premise: the two copies really did classify as the two different copied buckets.
    expect(rec(result, 'FIG_PHOTO').outcome).toBe('copied-photo');
    expect(rec(result, 'FIG_TEXTLESS').outcome).toBe('copied-textless');

    // THE MONEY ASSERTION, NAMED: exactly one figure reached the paid stage.
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_TEXT']);
    expect(rec(result, 'FIG_PHOTO').spent).toBe(false);
    expect(rec(result, 'FIG_TEXTLESS').spent).toBe(false);
    expect(rec(result, 'FIG_TEXT').spent).toBe(true); // …and the control, in the same run

    // …and nothing was composed, recorded or published for either copy.
    expect(spawn.outDirsFor('compose')).toEqual(['FIG_TEXT']);
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_PHOTO'))).toBe(false);
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_TEXTLESS'))).toBe(false);
    // The whole chapter is HEALTHY: under the widened guard both copies land failed-mt and
    // this flips to false.
    expect(result.verdict.ok).toBe(true);
  });

  it('spends only on the figure with NO sidecar when the chapter is mixed', async () => {
    const { booksRoot } = makeBook({
      figures: ['FIG_A', 'FIG_B', 'FIG_C'],
      sidecars: {
        FIG_A: madeSidecar('FIG_A', { k0: 'IS k0', k1: 'IS k1' }),
        FIG_C: madeSidecar('FIG_C', { k0: 'IS k0', k1: 'IS k1' }),
      },
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(spawn.countOf('translate')).toBe(1);
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_B']); // NAMED, not counted
    expect(spawn.countOf('compose')).toBe(3); // the control: all three still reached compose
    expect(result.tally.translated).toBe(3);
  });

  // 🔴 THE ONE ARGV TOKEN THE FAKE DOES NOT READ, AND THE ONLY ONE WHOSE ABSENCE IS FATAL.
  // The fakes record `{stage, argv}` and consume only `--out`/`--basename`/`--json`, so
  // deleting `'--book', args.book,` from the translate spawn left the whole suite green
  // (measured) while the real callee refuses: `translate-blocks.mjs` exits 2 with
  // `✗ REFUSED (no-book)` before it reads .env or builds a client, so EVERY translate-able
  // figure of every chapter would land failed-mt and nothing would ever be bought.
  // ⚠️ ADJACENCY, NOT MEMBERSHIP: the slug is also the book directory, so it appears inside
  // `--out` on some layouts and a bare `toContain(SLUG)` could pass with the flag gone. The
  // assertion reads the value AT the flag's index, which is how the callee reads it.
  // ⚠️ THE OTHER THREE SPAWN FIELDS ARE DELIBERATELY NOT PINNED HERE. `command`, `cwd` and
  // `env` were measured against the REAL children and are not load-bearing: figure-prepare.py
  // and figure-compose.py both `os.environ.setdefault('FIGTEXT_PYLIBS', HERE/'pylibs')` and
  // resolve every path from `__file__`, so running them from /tmp with FIGTEXT_PYLIBS unset
  // produces a byte-identical blocks.json. Pinning them would pin a redundancy.
  it('passes the book slug to the paid stage, at the flag the callee reads it from', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn();
    await runFigures(live(booksRoot), { spawn, booksRoot });

    const call = spawn.calls.find((c) => c.stage === 'translate');
    expect(call).toBeDefined(); // NON-VACUITY: the paid stage really was reached
    expect(call.argv[call.argv.indexOf('--book') + 1]).toBe(SLUG);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────────────────
// §C159 — A TEXTLESS FIGURE THAT SERVES A COMPOSED COPY IS RECOMPOSED FROM SOURCE, 0 ISK.
// [USER] ruling 2026-09-19. The figure has nothing to buy, so the composer draws its verbatim
// labels from an EMPTY translation set, and the result is published over the old `_IS.svg`
// with NO sidecar — a sidecar would badge the reader's figure "unreviewed".
describe('a textless figure is recomposed from its source artwork (§C159)', () => {
  const textlessPrepare = (b) =>
    b.startsWith('FIG_TEXTLESS')
      ? {
          sendable: 0,
          imageXObjects: 0,
          paintOps: 9,
          __blocks: [{ key: 'kC', english: 'C', lines: ['C'], arc: false, send: false }],
        }
      : { sendable: 2 };

  it('composes it from an empty set, publishes it over the old copy, and buys nothing', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_TEXTLESS', 'FIG_TEXT'],
      mapping: [
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
        { originalImage: 'FIG_TEXT', outputName: 'FIG_TEXT_IS.svg', extension: '.svg' },
      ],
    });
    const old = path.join(bookDir, 'media', 'FIG_TEXTLESS_IS.svg');
    fs.writeFileSync(old, '<svg id="cowork-era"/>');
    const spawn = fakeSpawn({ prepare: textlessPrepare });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    const r = rec(result, 'FIG_TEXTLESS');
    expect(r.outcome).toBe('copied-textless'); // the bucket is unchanged: it is still a copy
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_TEXT']); // never bought…
    expect(r.spent).toBe(false);
    expect(spawn.outDirsFor('compose').sort()).toEqual(['FIG_TEXT', 'FIG_TEXTLESS']); // …composed
    expect(spawn.translationsSeen.FIG_TEXTLESS).toEqual({ blocks: {} });
    expect(fs.readFileSync(old, 'utf-8')).toBe('<svg id="FIG_TEXTLESS"/>'); // the old copy is gone
    expect(r.published).toMatchObject({ outputName: 'FIG_TEXTLESS_IS.svg', replaced: true });
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_TEXTLESS'))).toBe(false); // no badge, no queue
    expect(result.verdict.ok).toBe(true);
    // …and the report names it, because a 0-ISK picture change appears in no spend line.
    expect(summarise(result)).toMatch(
      /textless, recomposed from source artwork[^\n]*\(1\):\n\s+FIG_TEXTLESS\n/
    );
  });

  it('leaves a textless figure with NO mapping row alone: readers already get the source', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_TEXTLESS', 'FIG_TEXT'],
      mapping: [{ originalImage: 'FIG_TEXT', outputName: 'FIG_TEXT_IS.svg', extension: '.svg' }],
    });
    const spawn = fakeSpawn({ prepare: textlessPrepare });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_TEXTLESS').outcome).toBe('copied-textless');
    expect(spawn.outDirsFor('compose')).toEqual(['FIG_TEXT']); // the control composed
    expect(rec(result, 'FIG_TEXTLESS').published).toBeFalsy();
    expect(mapEntries(bookDir).map((e) => e.originalImage)).toEqual(['FIG_TEXT']); // nothing minted
    expect(result.verdict.ok).toBe(true);
  });

  // The measured regression: ibuprofenmass (chars 0, images 3) carried its table in a raster,
  // so the read layer saw no text and a recompose replaced an Icelandic copy with English.
  it('never recomposes a textless figure that embeds a raster — its text may be inside it', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_RASTER', 'FIG_TEXTLESS'],
      mapping: [
        { originalImage: 'FIG_RASTER', outputName: 'FIG_RASTER_IS.svg', extension: '.svg' },
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
      ],
    });
    const translatedCopy = path.join(bookDir, 'media', 'FIG_RASTER_IS.svg');
    fs.writeFileSync(translatedCopy, '<svg id="icelandic-table"/>');
    const spawn = fakeSpawn({
      prepare: (b) =>
        b === 'FIG_RASTER'
          ? { sendable: 0, chars: 0, imageXObjects: 3, paintOps: 1, __blocks: [] }
          : textlessPrepare(b),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_RASTER').outcome).toBe('copied-textless'); // the premise
    expect(spawn.outDirsFor('compose')).toEqual(['FIG_TEXTLESS']); // the control recomposed
    expect(fs.readFileSync(translatedCopy, 'utf-8')).toBe('<svg id="icelandic-table"/>');
    expect(result.verdict.ok).toBe(true);
    // …and the refusal is NAMED, or the declined figure is invisible in the report.
    expect(summarise(result)).toMatch(
      /embedded raster, NOT recomposed[^\n]*\(1\):\n\s+FIG_RASTER\n/
    );
  });

  it('a compose refusal fails the run and leaves the old copy serving', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_TEXTLESS'],
      mapping: [
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
      ],
    });
    const old = path.join(bookDir, 'media', 'FIG_TEXTLESS_IS.svg');
    fs.writeFileSync(old, '<svg id="cowork-era"/>');
    const spawn = fakeSpawn({
      prepare: textlessPrepare,
      compose: () => ({ __error: 'drew a different set of blocks' }),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_TEXTLESS').outcome).toBe('failed-compose');
    expect(fs.readFileSync(old, 'utf-8')).toBe('<svg id="cowork-era"/>');
    expect(result.verdict.ok).toBe(false);
  });

  it('a textless figure that somehow has a sidecar is refused, not stamped', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_TEXTLESS'],
      mapping: [
        { originalImage: 'FIG_TEXTLESS', outputName: 'FIG_TEXTLESS_IS.svg', extension: '.svg' },
      ],
      // Empty blocks, so the drift guard (which fires on a sidecar WITH blocks) stands aside and
      // the publisher's own refusal is what is under test.
      rawSidecars: {
        FIG_TEXTLESS: JSON.stringify({ version: 1, basename: 'FIG_TEXTLESS', blocks: {} }),
      },
    });
    const spawn = fakeSpawn({ prepare: textlessPrepare });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_TEXTLESS').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_TEXTLESS').reason).toMatch(/has-sidecar/);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_TEXTLESS_IS.svg'))).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 §C140 ㊴ — `--stale` REACHES EVERY FIGURE READERS ARE SERVED A COPY OF OURS, AND NEVER BUYS.
// It used to select only figures with a sidecar FILE, so the §C159 textless figures — composed,
// but carrying no sidecar and so no stamp — were deselected before prepare, and a
// COMPOSER_VERSION bump's bare `--stale` recompose missed a third of the composed corpus. It now
// selects a figure with a sidecar file OR a basename-keyed image-mapping row (inject swaps in our
// `_IS.svg` exactly when that row exists), and a selected figure with no sidecar that classifies
// `translated` lands `skipped-unbought` instead of reaching the paid step.
describe('--stale reaches every figure that serves our copy, and never buys (§C140 ㊴)', () => {
  const row = (b) => ({ originalImage: b, outputName: `${b}_IS.svg`, extension: '.svg' });
  const textlessOr = (b) =>
    b === 'FIG_TEXTLESS'
      ? {
          sendable: 0,
          imageXObjects: 0,
          paintOps: 9,
          __blocks: [{ key: 'kC', english: 'C', lines: ['C'], arc: false, send: false }],
        }
      : { sendable: 2 };
  const stale = () => madeSidecar('FIG_A', { k0: 'IS k0', k1: 'IS k1' }); // no composedHash
  /** FIG_REBUY: a row, an earlier copy, NO sidecar (a human deleted it to re-buy). FIG_A: stale. */
  const rebuyBook = () => {
    const book = makeBook({
      figures: ['FIG_REBUY', 'FIG_A'],
      mapping: [row('FIG_REBUY'), row('FIG_A')],
      sidecars: { FIG_A: stale() },
    });
    fs.writeFileSync(path.join(book.bookDir, 'media', 'FIG_REBUY_IS.svg'), '<svg id="earlier"/>');
    return book;
  };
  // FIG_REBUY's size, derived by hand from the fake prepare's two blocks, "English 0" and
  // "English 1" (9 characters each): 9 + 9 sent one label at a time, plus the joined send
  // "English 0" + separator + "English 1" = 19 → 37 billable characters, 2 blocks.
  const REFUSED_HEADLINE =
    '  --stale refused to buy 1 figure(s): 37 billable characters, est 0.37 ISK at list rate';
  const REFUSED_ROW = '    FIG_REBUY  2 block(s), 37 chars';

  it('recomposes a textless figure that has a mapping row and no sidecar', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_TEXTLESS', 'FIG_A', 'FIG_NONE'],
      mapping: [row('FIG_TEXTLESS'), row('FIG_A')],
      sidecars: { FIG_A: stale() },
    });
    const old = path.join(bookDir, 'media', 'FIG_TEXTLESS_IS.svg');
    fs.writeFileSync(old, '<svg id="composed-by-an-older-composer"/>');
    const spawn = fakeSpawn({ prepare: textlessOr });
    const result = await runFigures(live(booksRoot, { stale: true }), { spawn, booksRoot });

    // SELECTED: the textless figure is worked on; FIG_NONE (no row, no sidecar) is not.
    expect(result.figures.map((f) => f.basename).sort()).toEqual(['FIG_A', 'FIG_TEXTLESS']);
    expect(result.deselected).toBe(1);
    // …recomposed from an EMPTY set and published over the old copy, buying nothing…
    expect(rec(result, 'FIG_TEXTLESS').outcome).toBe('copied-textless');
    expect(spawn.translationsSeen.FIG_TEXTLESS).toEqual({ blocks: {} });
    expect(fs.readFileSync(old, 'utf-8')).toBe('<svg id="FIG_TEXTLESS"/>');
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_TEXTLESS'))).toBe(false);
    expect(spawn.countOf('translate')).toBe(0);
    // …and the control, in the same run: the stale sidecar-bearing figure recomposed too.
    expect(spawn.outDirsFor('compose').sort()).toEqual(['FIG_A', 'FIG_TEXTLESS']);
    expect(result.verdict.ok).toBe(true);
  });

  // The case the R8 header names: to re-buy a figure, a human DELETES its sidecar. Its mapping
  // row stays, so the widened selection reaches it — and `--stale` must not be the run that buys.
  it('selects a figure whose sidecar a human deleted, and refuses to buy it', async () => {
    const s = rebuyBook();
    const spawn = fakeSpawn();
    const result = await runFigures(live(s.booksRoot, { stale: true }), {
      spawn,
      booksRoot: s.booksRoot,
    });
    const r = rec(result, 'FIG_REBUY');
    // SELECTED. Before ㊴ the figure was deselected, so "nothing was bought" held vacuously.
    expect(r).toBeDefined();
    expect(r.outcome).toBe('skipped-unbought');
    expect(r.spent).toBe(false);
    expect(spawn.outDirsFor('translate')).toEqual([]);
    expect(fs.existsSync(sidecarPath(s.bookDir, 'FIG_REBUY'))).toBe(false);
    expect(fs.readFileSync(path.join(s.bookDir, 'media', 'FIG_REBUY_IS.svg'), 'utf-8')).toBe(
      '<svg id="earlier"/>'
    );
    expect(result.tally['skipped-unbought']).toBe(1);
    expect(result.verdict.ok).toBe(true); // a NOTE, not a failure
    expect(spawn.outDirsFor('compose')).toEqual(['FIG_A']); // the run did do its work
    const report = summarise(result);
    expect(report).toContain(`${REFUSED_HEADLINE}\n${REFUSED_ROW}\n`);
    // …and a live run never calls a figure it refused "buyable this run".
    expect(report).not.toMatch(/buyable this run/);

    // THE CONTROL THAT GIVES THE REFUSAL ITS MEANING: the same tree, run without --stale, buys it.
    const p = rebuyBook();
    const spawnPlain = fakeSpawn();
    const bought = await runFigures(live(p.booksRoot), {
      spawn: spawnPlain,
      booksRoot: p.booksRoot,
    });
    expect(spawnPlain.outDirsFor('translate')).toEqual(['FIG_REBUY']);
    expect(rec(bought, 'FIG_REBUY').spent).toBe(true);
  });

  // A dry run never calls `processFigureLive`, so a refusal placed only in the paid branch would
  // leave the one report an operator reads before spending saying "would buy" about this figure.
  it('a --stale dry run reports the refusal and never lists the figure as one it would buy', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_REBUY'], mapping: [row('FIG_REBUY')] });
    const result = await runFigures(live(booksRoot, { stale: true, dryRun: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });

    expect(rec(result, 'FIG_REBUY')?.outcome).toBe('skipped-unbought');
    // `billable` is KEPT on a refusal, at its real size — the report's number is read from it.
    expect(rec(result, 'FIG_REBUY').billable).toEqual({ blocks: 2, chars: 37 });
    const report = summarise(result);
    expect(report).not.toMatch(/^\s+would buy \d+ figure/m);
    expect(report).toContain(`${REFUSED_HEADLINE}\n${REFUSED_ROW}\n`);
    expect(result.verdict.ok).toBe(true);
  });

  // 🔴 THE REFUSAL MUST HOLD FOR EVERY FLAG `--stale` IS RUN WITH. `--stale --force` is the
  // documented 0-ISK recompose of current figures, and `--figure`/`--module` narrow a run; a
  // conjunct exempting any of them (`args.stale && !args.force`) left the whole suite green while
  // that invocation BOUGHT — measured: three such mutants survived this block's first version.
  // The control in every row: both figures really were prepared, so "0 translate" is a refusal
  // and not a run that never reached classification.
  it.each([
    ['--force', { force: true }],
    ['--figure', { figures: ['FIG_REBUY', 'FIG_A'] }],
    ['--module', { modules: ['m00001'] }],
    ['--force --dry-run', { force: true, dryRun: true }],
    ['--figure --dry-run', { figures: ['FIG_REBUY', 'FIG_A'], dryRun: true }],
    ['--module --dry-run', { modules: ['m00001'], dryRun: true }],
  ])('refuses to buy under --stale %s as well', async (_flags, over) => {
    const s = rebuyBook();
    const spawn = fakeSpawn();
    const result = await runFigures(live(s.booksRoot, { stale: true, ...over }), {
      spawn,
      booksRoot: s.booksRoot,
    });

    expect(rec(result, 'FIG_REBUY')?.outcome).toBe('skipped-unbought');
    expect(spawn.countOf('translate')).toBe(0);
    expect(spawn.outDirsFor('prepare').sort()).toEqual(['FIG_A', 'FIG_REBUY']);
  });

  // 🔴 THE REPORT LINE, WHICH WAS FALSE FOR THE TEXTLESS FIGURES: "They are the ones a run
  // WITHOUT --stale would buy" — measured on chemistry ch02, 26 named and 0 buyable. What is
  // left unselected now is only what no recompose can change, and the line says no more: those
  // figures are never prepared, so whether a plain run would buy any of them is not known here.
  it('describes the figures it did not select without claiming a plain run would buy them', async () => {
    const { booksRoot } = makeBook({
      figures: ['FIG_A', 'FIG_NONE'],
      mapping: [row('FIG_A')],
      sidecars: { FIG_A: stale() },
    });
    const result = await runFigures(live(booksRoot, { stale: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    const report = summarise(result);

    expect(result.deselected).toBe(1); // the premise: there IS a not-selected line to read
    expect(report).toMatch(
      /1 figure\(s\) in this chapter have no sidecar and no basename-keyed image-mapping row/
    );
    expect(report).not.toMatch(/would buy/);
  });
});

describe('the MT failure modes each leave the figure eligible', () => {
  it('a non-zero exit from the MT buckets failed-mt, writes NO sidecar, and stays eligible', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ translate: () => ({ __exit: 1 }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('failed-mt');
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
    expect(readSidecar(bookDir, 'FIG_A')).toBeNull();
    expect(isStale(readSidecar(bookDir, 'FIG_A'))).toBe(true); // eligible again next run
    expect(spawn.countOf('compose')).toBe(0);

    // …and the next run really does re-buy it. Without this the "eligible" claim is a comment.
    const spawn2 = fakeSpawn();
    await runFigures(live(booksRoot), { spawn: spawn2, booksRoot });
    expect(spawn2.countOf('translate')).toBe(1);
  });

  // ⚠️ THE CLAUSE THAT STOPS AN IMPLEMENTER MINTING AN EMPTY SIDECAR R8 WOULD LOCK FOR EVER.
  // "Write the sidecar regardless of step 8's verdict" read literally invites `blocks: {}` with
  // a perfectly valid renderHash — which makes the figure permanently ineligible to spend.
  it('mints NO sidecar when translations-api.json is absent', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ translate: () => ({ __absent: true }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-mt');
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
  });

  it('mints NO sidecar when translations-api.json parses to zero usable blocks', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    // Present, well-formed, and every value empty — D9's shape: `normaliseTranslations` drops
    // them all, and a driver that trusted "the file exists" would mint `blocks: {}`.
    const spawn = fakeSpawn({ translate: () => ({ __blocks: { k0: [''], k1: ['   '] } }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-mt');
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
    expect(rec(result, 'FIG_A').reason).toMatch(/k0/);
  });

  // §C140 '6' R-5a (D9) end to end: an MT value carrying an LF is minted with a space instead, and
  // the run names the key - on the record and in the summary - so an operator sees the change.
  it('N2: mints an MT line break as a space and names the key on the record and in the summary', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ translate: () => ({ __blocks: { k0: ['IS\nk0'], k1: ['IS k1'] } }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0', k1: 'IS k1' });
    expect(rec(result, 'FIG_A').newlineKeys).toEqual(['k0']);
    expect(summarise(result)).toContain(
      '  ⚠️ FIG_A: the MT returned 1 value(s) with a line break (k0) — each was minted with a space'
    );
  });

  it('buckets a compose refusal as failed-compose and keeps the paid sidecar', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ compose: () => ({ __error: 'the English-kept blocks are wrong' }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(rec(result, 'FIG_A').reason).toMatch(/English-kept/);
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0', k1: 'IS k1' });
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 D4 — `unmapped` MUST BE UNREACHABLE AFTER MONEY HAS BEEN SPENT.
describe('the pre-flight refuses before the money', () => {
  it('refuses an unmintable figure BEFORE the MT is called', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_RAWGT', 'FIG_PLAIN'],
      unmintable: ['FIG_RAWGT'],
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_RAWGT').outcome).toBe('failed-publish');
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_PLAIN']); // the money went elsewhere
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_RAWGT'))).toBe(false);
    // The control: the OTHER figure in the same chapter went all the way through.
    expect(rec(result, 'FIG_PLAIN').outcome).toBe('translated');
  });

  // 🔴 THE DOWNGRADE MUST REACH THE TALLY, NOT ONLY THE RECORD. Every assertion above reads
  // `rec(...).outcome`, and `failed-publish` had NO tally-slot assertion anywhere on the
  // branch — so a change that counted a figure in a slot other than the one its record names
  // would keep the partition summing and turn the run GREEN, because `failed-publish` is fatal
  // and most other slots are not. Measured: accumulating the tally inside the per-figure loop
  // ahead of `applyMappingPreflight` (the obvious "avoid a second pass" refactor) counts this
  // figure as `translated`, leaves `failed-publish` at 0, still sums to 2, and returns
  // `verdict.ok === true` — with every record-level assertion above still green.
  //
  // ⚠️ THE THREE ASSERTIONS ARE ONE CLAIM AND NONE OF THEM IS REDUNDANT: the SLOT (which
  // bucket), the SUM (nothing fell out of the partition), and the VERDICT (the run still
  // needs a human). A sum alone is satisfied by any mis-bucketing.
  //
  // ⚠️ THIS REPLACES A TEST OF THE SAME NAME IN THE FREE SUITE that ran the plain ch04
  // fixture, in which no figure is downgraded at all.
  it('the tally counts a DOWNGRADED figure in the failed-publish slot', async () => {
    const { booksRoot } = makeBook({
      figures: ['FIG_RAWGT', 'FIG_PLAIN'],
      unmintable: ['FIG_RAWGT'],
    });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });

    // NON-VACUITY: a downgrade really happened in this run, and it is the pre-flight's.
    expect(rec(result, 'FIG_RAWGT').outcome).toBe('failed-publish');
    expect(result.tally['failed-publish']).toBe(1);
    expect(result.tally.translated).toBe(1); // …and the other figure is still counted
    const summed = Object.values(result.tally).reduce((n, v) => n + v, 0);
    expect(summed).toBe(result.figures.length);
    expect(summed).toBeGreaterThan(0);
    expect(result.verdict.ok).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
describe('the minted sidecar and the minted mapping entry', () => {
  it('mints renderHash and NO state, so the figure reads mt-preview and publish can stamp', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    const s = readSidecar(bookDir, 'FIG_A');
    expect(Object.keys(s)).not.toContain('state');
    expect(s.renderHash).toBe(computeRenderHash(s.blocks, COMPOSER_VERSION));
    expect(s.version).toBe(1);
    expect(s.basename).toBe('FIG_A');
    expect(s.composerVersion).toBe(COMPOSER_VERSION);
    // The stamp is what the publisher wrote, and it needed only renderHash to do it.
    expect(s.composedHash).toBe(s.renderHash);
  });

  it('mints the mapping entry itself and preserves every entry already there', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      // A legacy figure-id entry with NO originalImage: `mergeMapping` keys on that field, so a
      // pair of them would collapse onto `undefined`. Nothing in the committed corpus has one
      // today; this is here so the merge cannot start losing them unnoticed.
      mapping: mapping3(),
    });
    await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });

    const entries = mapEntries(bookDir);
    expect(entries).toContainEqual({
      originalImage: 'FIG_A',
      outputName: 'FIG_A_IS.svg',
      extension: '.svg',
    });
    // 🔴 BOTH legacy rows survive, IN ORDER. `mergeMapping` keys on `originalImage`, so a pair
    // of rows without one collapses onto `undefined` and only the last survives — measured on
    // books/liffraedi-2e, whose whole 34-row file is that shape.
    expect(entries.filter((e) => e.figureId).map((e) => e.figureId)).toEqual([
      'legacy-1',
      'legacy-2',
    ]);
    expect(entries.slice(0, 3)).toEqual(mapping3()); // and nothing was reordered
    expect(entries).toHaveLength(4);
  });

  // 🔴 A DANGLING MAPPING ENTRY IS A READER-VISIBLE BROKEN IMAGE: `applyImageBasenameSwaps`
  // rewrites `<image src>` on a basename match and never checks the target exists. So a mint
  // that outlives a failed publish would put a 404 on the page at the next render.
  it('rolls the minted entry back when the publish that follows it fails', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const before = fs.existsSync(path.join(bookDir, 'media', 'image-mapping.json'));
    expect(before).toBe(false); // the pre-state this test is about: no mapping file at all
    const refuse = refusingPublisher();
    const result = await runFigures(live(booksRoot), {
      spawn: fakeSpawn(),
      booksRoot,
      publish: refuse,
    });
    expect(refuse.calls).toBe(1); // NON-VACUITY: the publish really was attempted
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(fs.existsSync(path.join(bookDir, 'media', 'image-mapping.json'))).toBe(false);
  });

  // 🔴 THE SAME ROLLBACK ON THE OTHER PATH, WHICH HAD NO EXERCISER. `publishFigureSvg` has
  // THREE outcomes, not two: it refuses with seven reason codes AND it throws — `copyFileSync`
  // and the `writeSidecar` after it are both unguarded. The suite's two rollback tests drive a
  // publisher that RETURNS `ok:false`, and the one THROW test seeds the mapping entry so the
  // figure is `mapped`, `minted` is null and the rollback there is a no-op. Deleting
  // `restoreMapping(minted)` from the CATCH therefore left the whole suite green (measured),
  // while deleting the identical call from the refusal path one line below goes red — which is
  // what makes the null an answer rather than a blind harness.
  //
  // 🔴 THE CONSEQUENCE IS A 404 ON THE READER'S PAGE, AND NO COUNT CAN SEE IT.
  // `cnxml-inject.js`'s `applyImageBasenameSwaps` rewrites `<image src>` on a bare basename
  // match and never checks the target exists; `cnxml-render.js` warns and renders anyway; and
  // `generate-image-mapping.js`'s `mergeMapping` preserves entries absent from a fresh scan,
  // so re-running the minter does NOT prune a dangling row. Bucket, tally and verdict are
  // byte-identical with and without the rollback — only the file on disk differs, which is why
  // the assertion is on the file.
  //
  // ⚠️ THE MINT MUST REALLY HAPPEN, so this fixture has NO mapping file at all. That is not an
  // edge case: `books/lifraen-efnafraedi/` has no `media/image-mapping.json`, so on organic
  // EVERY publishable figure is `mintable` and `minted !== null` is the main line.
  it('rolls the minted entry back when the publish THROWS, not only when it refuses', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const mappingPath = path.join(bookDir, 'media', 'image-mapping.json');
    expect(fs.existsSync(mappingPath)).toBe(false); // the pre-state: nothing to roll back TO

    // ENOSPC is the production shape: `fs.copyFileSync` into media/ on a full volume. The
    // counter is what stops "the mapping is unchanged" passing because publish never ran.
    const thrower = () => {
      thrower.calls += 1;
      const err = new Error('ENOSPC: no space left on device, copyfile');
      err.code = 'ENOSPC';
      throw err;
    };
    thrower.calls = 0;

    const result = await runFigures(live(booksRoot), {
      spawn: fakeSpawn(),
      booksRoot,
      publish: thrower,
    });

    expect(thrower.calls).toBe(1); // NON-VACUITY: the publish really was attempted
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').reason).toMatch(/THREW/);
    expect(rec(result, 'FIG_A').reason).toMatch(/ENOSPC/);
    // THE ASSERTION THE BUCKET CANNOT MAKE: no row was left pointing at a file nobody wrote.
    expect(fs.existsSync(mappingPath)).toBe(false);
    // …and the purchase survives, so the next run recomposes instead of re-buying.
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0', k1: 'IS k1' });
  });

  // 🔴 THE CONTROL FOR THE ROLLBACK, and it is a different claim from the two refusal tests:
  // a mint whose publish SUCCEEDS must survive. Without it "the file does not exist afterwards"
  // is satisfied by a driver that never mints at all, and every figure on organic would then
  // publish an SVG no `<image src>` ever points at.
  it('KEEPS the minted entry when the publish succeeds (the rollback’s own control)', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(mapEntries(bookDir)).toEqual([
      { originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' },
    ]);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
  });

  it('leaves an entry it did not mint alone when the publish fails', async () => {
    const seeded = [
      { originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' },
      { originalImage: 'OTHER', outputName: 'OTHER_IS.svg', extension: '.svg' },
    ];
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'], mapping: seeded });
    const refuse = refusingPublisher();
    await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot, publish: refuse });
    expect(refuse.calls).toBe(1); // NON-VACUITY: without this the assertion below is trivial
    expect(mapEntries(bookDir)).toEqual(seeded);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
describe('the live run’s own housekeeping', () => {
  // 🔴 PEAK DISK, LIVE. The dry run removes each figure directory as soon as it is classified;
  // the live path must keep it until publish and then remove it just the same. One prepared
  // figure is ~14 MB and /tmp here is a 4.9 GB tmpfs routinely over 90% full.
  it('never holds more than one figure directory at a time, live', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A', 'FIG_B', 'FIG_C', 'FIG_D'] });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(spawn.liveDirs).toHaveLength(4); // non-vacuity: it really prepared four figures
    expect(Math.max(...spawn.liveDirs)).toBe(1);
    expect(result.figures.every((f) => f.outDir === null)).toBe(true);
    expect(fs.existsSync(result.tmpRoot)).toBe(false);
  });

  // A drifted read layer: the sidecar says this figure has text, prepare now finds none.
  // Recomposing would publish the artwork with its labels STRIPPED and nothing drawn back.
  it('refuses to recompose a figure whose text the read layer no longer sees', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      sidecars: { FIG_A: madeSidecar('FIG_A', { k0: 'IS k0' }) },
    });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 0, __blocks: [] }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(spawn.countOf('compose')).toBe(0);
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0' }); // untouched
    // …and the reason NAMES the bucket it drifted into. Reading `rec.outcome` after the
    // overwrite reports `failed-compose` back to itself and loses the whole diagnosis;
    // copied-photo, copied-textless and unreadable-text mean three different upstream faults.
    expect(rec(result, 'FIG_A').reason).toMatch(/classified copied-textless/);
  });

  it('names copied-photo, not a generic label, when THAT is the bucket it drifted into', () => {
    // The control for the assertion above: a fixed string would satisfy one case and not two.
    const drifted = {
      outcome: 'copied-photo',
      sidecar: { blocks: { k0: 'IS k0' } },
      reason: null,
    };
    applyDriftGuard(drifted);
    expect(drifted.outcome).toBe('failed-compose');
    expect(drifted.reason).toMatch(/classified copied-photo/);
  });

  // 🔴 THE THIRD MEMBER OF `DRIFTABLE`, AND THE ONE WHOSE LOSS GOES *GREEN*. Removing
  // 'unreadable-text' from that set left the whole suite green (measured) — the two cases above
  // cover copied-textless and copied-photo only. The direction matters: with the member gone
  // the guard returns untouched, `processFigureLive` returns early at `outcome !== 'translated'`,
  // and `verdict` reports it as `NOTE (not a failure): 1 figure(s) carry text we cannot read`,
  // so a PAID figure silently stops being maintained under exit 0 — the false green this
  // outcome exists to prevent. The bucket it drifted into is named for the same reason the two
  // cases above name theirs: copied-photo, copied-textless and unreadable-text mean three
  // different upstream faults.
  it('names unreadable-text when THAT is the bucket a paid figure drifted into', () => {
    const drifted = {
      outcome: 'unreadable-text',
      sidecar: { blocks: { k0: 'IS k0' } },
      reason: null,
    };
    applyDriftGuard(drifted);
    expect(drifted.outcome).toBe('failed-compose');
    expect(drifted.reason).toMatch(/classified unreadable-text/);
  });

  // …and the consequence end to end, which the direct call cannot show: the run must NEED A
  // HUMAN. `unreadable-text` is a NOTE — deliberately never fatal on its own — so a guard that
  // stops covering it does not merely mislabel the figure, it flips the whole run's exit code.
  it('a paid figure whose text is now UNREADABLE fails the run, it does not NOTE it', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      sidecars: { FIG_A: madeSidecar('FIG_A', { k0: 'IS k0' }) },
    });
    // sendable 0 with positive evidence of undecodability: classifyFigure's `undecodedBlocks`
    // branch, which is `unreadable-text` rather than either copied-* bucket.
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 0, undecodedBlocks: 3, __blocks: [] }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(result.verdict.ok).toBe(false); // NOT the NOTE, which would exit 0
    expect(spawn.countOf('compose')).toBe(0);
    expect(spawn.countOf('translate')).toBe(0); // a recompose never spends
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'IS k0' }); // untouched
  });

  // 🔴 THE CONTROL FOR THE RUN ABOVE, and it is not the same as the guard's no-sidecar control:
  // the SAME classification with NO sidecar is a legitimate `unreadable-text`, a NOTE, and the
  // run is ok. Without it, "fails the run" would be satisfied by a driver that fails every
  // unreadable figure — which would make R9's non-fatal ruling unreachable.
  it('the same figure with NO sidecar is a NOTE, and the run stays ok', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 0, undecodedBlocks: 3, __blocks: [] }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('unreadable-text');
    expect(result.verdict.ok).toBe(true);
    expect(result.verdict.reasons.join(' ')).toMatch(/cannot read/);
  });

  it('leaves a copied figure with NO sidecar alone (the drift guard’s own control)', () => {
    const clean = { outcome: 'copied-textless', sidecar: null, reason: null };
    applyDriftGuard(clean);
    expect(clean.outcome).toBe('copied-textless');
    expect(clean.reason).toBeNull();
  });

  it('main() runs live now, returns 0 on a clean chapter, and 1 when a figure needs a human', async () => {
    const ok = makeBook({ figures: ['FIG_A'] });
    const code = await main(['--book', SLUG, '--chapter', '1'], {
      spawn: fakeSpawn(),
      booksRoot: ok.booksRoot,
    });
    expect(code).toBe(0);

    const bad = makeBook({ figures: ['FIG_A'] });
    const badCode = await main(['--book', SLUG, '--chapter', '1'], {
      spawn: fakeSpawn({ translate: () => ({ __exit: 1 }) }),
      booksRoot: bad.booksRoot,
    });
    expect(badCode).toBe(1);
  });

  it('leaves the repo’s own books/ untouched: no fixture path escapes into it', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'] });
    await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(fs.existsSync(path.join(REPO_ROOT, 'books', SLUG))).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 money/F1 — A SIDECAR THAT EXISTS BUT CANNOT BE READ IS NOT "NO SIDECAR".
//
// `readSidecar` returns null for BOTH "absent" and "present but malformed" (the renderer's
// reason: one bad file must not kill a whole chapter render). The spend gate reads that one
// value, so a git-conflicted, truncated or hand-mangled sidecar was SPENDABLE — and step 7's
// `writeSidecar` then overwrote it, destroying a head editor's approved Icelandic and the
// `state` key with a green verdict and no bucket.
//
// This is CLAUDE.md §C14 ③'s class exactly: a gate keyed on one representation of "nothing",
// walked past by another representation of "nothing" (there, four bytes of `null` in
// glossary-unified.json; here, any byte sequence JSON.parse refuses).
//
// ⚠️ EVERY CASE BELOW IS PAIRED WITH THE VALID-SIDECAR CONTROL in the same describe: an
// unreadable-file suite that only ever refuses would pass against a driver that refuses
// everything, and the money assertion (`translate` spawned 0) would then be meaningless.
describe('a sidecar that is present but unreadable is refused, never re-bought', () => {
  const CONFLICTED =
    '<<<<<<< HEAD\n' +
    JSON.stringify({
      version: 1,
      basename: 'FIG_A',
      state: 'approved',
      blocks: { k0: 'Celsíus' },
    }) +
    '\n=======\n' +
    JSON.stringify({ version: 1, basename: 'FIG_A', blocks: { k0: 'IS k0' } }) +
    '\n>>>>>>> origin/main\n';
  const TRUNCATED = '{"version": 1, "basename": "FIG_A", "blocks": {"k0": "Cels';
  // 🔴 THE SHAPE THAT PARSES. `readSidecar` returns null for a top-level array too, so this
  // one never reaches JSON.parse's throw — it is refused by the type check. A fix keyed on
  // `try { JSON.parse } catch` alone would leave this arm open, which is why it is here.
  const ARRAY = '[{"version": 1, "blocks": {"k0": "Celsíus"}}]\n';

  for (const [label, bytes] of [
    ['a git merge conflict', CONFLICTED],
    ['a truncated write', TRUNCATED],
    ['a top-level array', ARRAY],
  ]) {
    it(`refuses ${label}: no MT, no overwrite, and the run needs a human`, async () => {
      const { booksRoot, bookDir } = makeBook({
        figures: ['FIG_A'],
        rawSidecars: { FIG_A: bytes },
      });
      const before = fs.readFileSync(sidecarPath(bookDir, 'FIG_A'), 'utf-8');
      const spawn = fakeSpawn();
      const result = await runFigures(live(booksRoot), { spawn, booksRoot });

      expect(spawn.countOf('translate')).toBe(0); // THE MONEY ASSERTION
      expect(rec(result, 'FIG_A').spent).toBe(false);
      expect(rec(result, 'FIG_A').outcome).toBe('failed-sidecar');
      expect(rec(result, 'FIG_A').reason).toContain(sidecarPath(bookDir, 'FIG_A'));
      // …and the bytes are EXACTLY as they were. A count of keys would pass against a driver
      // that rewrote the file with the same number of different ones.
      expect(fs.readFileSync(sidecarPath(bookDir, 'FIG_A'), 'utf-8')).toBe(before);
      expect(result.verdict.ok).toBe(false);
      // It costs nothing: the resolver is never even asked about it.
      expect(spawn.countOf('prepare')).toBe(0);
    });
  }

  // 🔴 THE CONTROL. Same fixture, same stages, one byte-level difference in the file: a VALID
  // sidecar with no composedHash is paid for and never published, so it recomposes and
  // publishes. Without this the three refusals above are indistinguishable from a driver that
  // refuses every figure that has any sidecar at all.
  it('a VALID sidecar in the same harness still recomposes and publishes (the control)', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      sidecars: { FIG_A: madeSidecar('FIG_A', { k0: 'Celsíus' }) },
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(spawn.countOf('translate')).toBe(0);
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(result.verdict.ok).toBe(true);
    expect(readSidecar(bookDir, 'FIG_A').blocks).toEqual({ k0: 'Celsíus' });
  });

  // 🔴 AND THE ONE THAT SEPARATES "unreadable" FROM "absent": a figure with NO sidecar file at
  // all in the SAME run is bought. Both arms are needed, or "refuses the unreadable one" is
  // satisfied by a driver that has stopped spending altogether.
  it('buys the figure with no sidecar FILE while refusing the unreadable one beside it', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A', 'FIG_B'],
      rawSidecars: { FIG_A: TRUNCATED },
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_B']); // NAMED, not counted
    expect(rec(result, 'FIG_A').outcome).toBe('failed-sidecar');
    expect(rec(result, 'FIG_B').outcome).toBe('translated');
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_B_IS.svg'))).toBe(true);
  });

  // `--force` suppresses only the skipped-current check. It must not make an unreadable
  // sidecar spendable — spendability is a property of the file, never of a flag.
  it('--force cannot make an unreadable sidecar spendable', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], rawSidecars: { FIG_A: TRUNCATED } });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot, { force: true }), { spawn, booksRoot });
    expect(spawn.countOf('translate')).toBe(0);
    expect(rec(result, 'FIG_A').outcome).toBe('failed-sidecar');
  });

  // 🔴 THE REPORT LINE, WHICH WAS MEASURABLY WRONG. `--stale` narrows to the figures that
  // have a sidecar file or a basename-keyed image-mapping row (§C140 ㊴); FIG_B here has
  // neither, and the unreadable one HAS a sidecar file, so it must be SELECTED and named —
  // not deselected and described to the operator as "no sidecar … the ones a run WITHOUT
  // --stale would buy", which is the exact opposite of the truth about it.
  it('--stale SELECTS it and the report does not call it "no sidecar"', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A', 'FIG_B'],
      rawSidecars: { FIG_A: CONFLICTED },
    });
    const result = await runFigures(live(booksRoot, { stale: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    expect(result.enumerated).toBe(1); // FIG_A selected…
    expect(result.deselected).toBe(1); // …FIG_B, the one with no file, is not
    expect(rec(result, 'FIG_A').outcome).toBe('failed-sidecar');
    const report = summarise(result);
    expect(report).toMatch(/1 figure\(s\) in this chapter have no sidecar/);
    expect(report).toContain(sidecarPath(bookDir, 'FIG_A'));
    expect(report).toMatch(/VERDICT needs a human/);
  });

  // The dry run must see it too — a pre-flight exists to surface exactly this before any money
  // moves, and the refusal costs one existsSync.
  it('a dry run reports it as well', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], rawSidecars: { FIG_A: ARRAY } });
    const result = await runFigures(live(booksRoot, { dryRun: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-sidecar');
    expect(result.verdict.ok).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 editorial/F3 — THE PRE-FLIGHT WAS BLIND TO A CORRUPT image-mapping.json, SO THE WHOLE
// CHAPTER WAS BOUGHT BEFORE THE MINT REFUSED IT.
//
// `mappingPreflight` reads the mapping through `loadImageBasenameMap`, which swallows a parse
// error or a non-array payload into `[]` — correctly, for the RENDERER, whose chapter must not
// die on one bad file. Every figure therefore read `mintable` and passed the pre-flight, while
// `mintMappingEntry` refuses the SAME file, one stage and one purchase later.
//
// ⚠️ SAME SHAPE AS money/F1 IN THE COMMIT BEFORE THIS ONE: a reader that collapses "absent" and
// "broken" into one value, consulted by a gate that must tell them apart. A MISSING mapping is
// handled correctly (organic has none, and every figure is legitimately mintable); a CORRUPT one
// was not.
describe('a corrupt image-mapping.json aborts the run BEFORE the money', () => {
  const CORRUPT = [
    ['a JSON object rather than an array', '{"originalImage": "FIG_A"}\n'],
    ['unparsable bytes (a git conflict)', '<<<<<<< HEAD\n[]\n=======\n[]\n>>>>>>> origin/main\n'],
  ];

  for (const [label, bytes] of CORRUPT) {
    it(`refuses ${label} — nothing spawned at all`, async () => {
      const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A', 'FIG_B', 'FIG_C'] });
      const mappingPath = path.join(bookDir, 'media', 'image-mapping.json');
      fs.writeFileSync(mappingPath, bytes, 'utf-8');
      const spawn = fakeSpawn();
      await expect(runFigures(live(booksRoot), { spawn, booksRoot })).rejects.toThrow(
        /image-mapping\.json/
      );
      expect(spawn.countOf('translate')).toBe(0); // THE MONEY ASSERTION
      expect(spawn.calls).toHaveLength(0); // …and not one child process was started
      expect(fs.readFileSync(mappingPath, 'utf-8')).toBe(bytes); // the file is untouched
      expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
    });

    // 🔴 A DRY RUN REPORTED IT AS PERFECTLY HEALTHY — byte-identical to the valid case — which
    // is the report an operator reads before deciding to spend.
    it(`refuses ${label} in a DRY RUN too`, async () => {
      const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
      fs.writeFileSync(path.join(bookDir, 'media', 'image-mapping.json'), bytes, 'utf-8');
      await expect(
        runFigures(live(booksRoot, { dryRun: true }), { spawn: fakeSpawn(), booksRoot })
      ).rejects.toThrow(/image-mapping\.json/);
    });

    // ⚠️ THE EXIT CODE ALONE IS TRUE ON BOTH SIDES OF THIS FIX — today's driver also exits 1,
    // having bought the chapter and landed failed-publish on the mint. The spend counter beside
    // it is what makes the assertion mean something.
    it(`exits 1 (needs a human), not 2 (usage), on ${label} — having spent nothing`, async () => {
      const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
      fs.writeFileSync(path.join(bookDir, 'media', 'image-mapping.json'), bytes, 'utf-8');
      const spawn = fakeSpawn();
      const code = await main(['--book', SLUG, '--chapter', '1'], { spawn, booksRoot });
      expect(code).toBe(1); // the operator typed the command correctly; the DATA is broken
      expect(spawn.countOf('translate')).toBe(0);
    });
  }

  // 🔴 THE TWO CONTROLS, IN THE SAME DESCRIBE. Without them "refuses a corrupt mapping" is
  // satisfied by a driver that refuses every run — and an ABSENT mapping is the ordinary state
  // of a book that has never published a figure, which must keep working.
  it('an ABSENT mapping file still runs and mints (organic’s state today)', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    expect(fs.existsSync(path.join(bookDir, 'media', 'image-mapping.json'))).toBe(false);
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(spawn.countOf('translate')).toBe(1);
  });

  it('a VALID array mapping still runs (the second control)', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], mapping: mapping3() });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(result.verdict.ok).toBe(true);
  });

  // …and repairing the file is all it takes: the SECOND run completes at 0 ISK, because the
  // refusal happens before anything is bought rather than after.
  it('completes at zero spend once the mapping is repaired', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'] });
    const mappingPath = path.join(bookDir, 'media', 'image-mapping.json');
    fs.writeFileSync(mappingPath, '{"nope": true}\n', 'utf-8');
    const first = fakeSpawn();
    await expect(runFigures(live(booksRoot), { spawn: first, booksRoot })).rejects.toThrow();
    expect(first.countOf('translate')).toBe(0);

    fs.writeFileSync(mappingPath, '[]\n', 'utf-8');
    const second = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn: second, booksRoot });
    expect(second.countOf('translate')).toBe(1); // it had never been bought, so it is bought now
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 money/F3 — THE PRE-FLIGHT CHECKED WHETHER AN ENTRY COULD BE MINTED, NEVER WHETHER THE ONE
// ALREADY THERE COULD BE PUBLISHED.
//
// `mappingPreflight` returns `mapped` for ANY existing image-mapping.json row without looking at
// its `outputName`, so two publish refusals still landed AFTER the money: the driver's own
// extension check (`the composer produced translated.svg but image-mapping.json names …`) and
// `publishFigureSvg`'s `unsafe-output-name`. Both are decidable from `rec.mapping.outputName`,
// which the pre-flight already holds, against the `.svg` literal it already uses.
//
// ⚠️ THE TWO HALVES HAVE DIFFERENT SCOPES, AND CONFLATING THEM MANUFACTURES A FALSE RED.
// Containment applies to every PUBLISH_BOUND outcome — nothing may ever be written outside
// media/. The `.svg` extension applies ONLY to `translated`, the one outcome whose composer
// output is an SVG: a `copied-photo` with a legitimate `PHOTO1_IS.png` row is healthy, and
// asserting `.svg` over all of PUBLISH_BOUND flips it to a spurious failed-publish.
describe('the pre-flight refuses an UNPUBLISHABLE mapped entry before the money', () => {
  const photo = { prepare: () => ({ sendable: 0, imageXObjects: 1, paintOps: 0 }) };

  it('refuses a mapped .png on a TRANSLATED figure before the MT, not after', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.png', extension: '.png' }],
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(spawn.countOf('translate')).toBe(0); // THE MONEY ASSERTION
    expect(rec(result, 'FIG_A').spent).toBe(false);
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').reason).toMatch(/FIG_A_IS\.png/);
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
    expect(spawn.countOf('compose')).toBe(0);
  });

  it('refuses a mapped outputName that escapes media/ before the MT', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [
        { originalImage: 'FIG_A', outputName: '../01-source/FIG_A.svg', extension: '.svg' },
      ],
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(spawn.countOf('translate')).toBe(0);
    expect(rec(result, 'FIG_A').outcome).toBe('failed-publish');
    expect(rec(result, 'FIG_A').reason).toMatch(/media\//);
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false);
    // 🔴 AND NOTHING REACHED 01-source/, WHICH IS THE POINT OF THE CONTAINMENT RULE: those
    // bytes are the legally load-bearing OpenStax copy and their licence is fixed at the date
    // the copy was obtained.
    expect(fs.readdirSync(path.join(bookDir, '01-source', 'ch01'))).toEqual(['m00001.cnxml']);
  });

  // 🔴 CONTAINMENT IS WIDER THAN THE EXTENSION CHECK, AND IT STANDS ON ITS OWN REASONING.
  // A copy is not published by the driver, so nothing here is about to write that path — but
  // an outputName that escapes media/ is a defect in a COMMITTED data file, and it stays one
  // for whoever reads the row next: those bytes sit beside the licensed OpenStax copy.
  // ⚠️ THIS COMMENT USED TO LEAN ON A PRECEDENT THAT NO LONGER EXISTS — "`unmintable` already
  // downgrades copies for the milder reason of being unpublishable". dataflow/F5 removed
  // exactly that downgrade (a copy is no longer failed over a publish the driver never
  // attempts), so the containment refusal is now the ONLY thing that fails a copy here.
  it('refuses an escaping outputName on a COPIED figure too', async () => {
    const { booksRoot } = makeBook({
      figures: ['PHOTO1'],
      mapping: [{ originalImage: 'PHOTO1', outputName: '/etc/PHOTO1.svg', extension: '.svg' }],
    });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(photo), booksRoot });
    expect(rec(result, 'PHOTO1').outcome).toBe('failed-publish');
  });

  // 🔴 THE CONTROL THAT KILLS THE OBVIOUS OVER-FIX, measured before it was written: a
  // `copied-photo` with a legitimate `.png` row is HEALTHY and must stay `copied-photo`.
  // Asserting `.svg` across all of PUBLISH_BOUND turns this green run red for nothing.
  it('leaves a copied-photo with a legitimate .png mapping alone', async () => {
    const { booksRoot } = makeBook({
      figures: ['PHOTO1'],
      mapping: [{ originalImage: 'PHOTO1', outputName: 'PHOTO1_IS.png', extension: '.png' }],
    });
    const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(photo), booksRoot });
    expect(rec(result, 'PHOTO1').outcome).toBe('copied-photo');
    expect(rec(result, 'PHOTO1').mapping).toEqual({
      status: 'mapped',
      outputName: 'PHOTO1_IS.png',
    });
    expect(result.verdict.ok).toBe(true);
  });

  // The second control: a healthy mapped .svg on a translated figure goes all the way through.
  it('publishes a translated figure whose mapped entry is a flat .svg (the control)', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
    });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(spawn.countOf('translate')).toBe(1);
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
  });

  // …and the repair completes at ZERO spend, because the refusal happened before the purchase.
  it('completes at zero spend once the row is repaired', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.png', extension: '.png' }],
    });
    const first = fakeSpawn();
    await runFigures(live(booksRoot), { spawn: first, booksRoot });
    expect(first.countOf('translate')).toBe(0);
    fs.writeFileSync(
      path.join(bookDir, 'media', 'image-mapping.json'),
      `${JSON.stringify([{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }], null, 2)}\n`
    );
    const second = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn: second, booksRoot });
    expect(second.countOf('translate')).toBe(1); // bought once, on the run that could publish it
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 editorial/F5 — isStale AND THE PUBLISHER DISAGREED ABOUT renderHash, SO A COMPOSER_VERSION
// BUMP PUT EVERY FIGURE INTO A PERMANENT RECOMPOSE-AND-REPUBLISH LOOP.
//
// `isStale` re-hashed `blocks` under the module's CURRENT COMPOSER_VERSION and compared against
// the STORED renderHash — the documented way to invalidate every stored hash on a bump. But
// NOTHING in the driver ever rewrites renderHash: the publisher stamps
// `composedHash = sidecar.renderHash`, the value already stored, so its write guard was false
// and it wrote nothing. The figure recomposed and republished on every run, for ever, reporting
// `translated` and VERDICT ok. `applyApprovedFigureEdits` is the only writer that refreshes
// renderHash, so the loop's only exit was a human review pass — and the R7 figures with no
// <figure> node have no editor who can perform one.
//
// 🔴 THE FIX IS A SECOND STAMP, NOT A REFRESHED renderHash. Refreshing renderHash on recompose
// silently re-certifies a head editor's approval for output produced by a composer they never
// saw (measured: mt-preview/mt-preview -> approved/approved), which is the one reader-visible
// failure anywhere in this finding. `composedVersion` describes the PUBLISHED ARTWORK, exactly
// as `composedHash` does; `renderHash`/`composerVersion` keep describing the TEXT, so
// `editorialState` still demotes an approved figure to mt-preview after a bump — which is what
// COMPOSER_VERSION's own docstring promises.
describe('a COMPOSER_VERSION bump recomposes ONCE, not for ever', () => {
  const blocks = { k0: 'IS k0', k1: 'IS k1' };
  const OLD = '0'; // "the composer the stored hashes were computed under", i.e. a bump happened
  const oldHash = computeRenderHash(blocks, OLD);
  /** A sidecar minted and published by an OLDER composer: self-consistent, and now out of date. */
  const bumped = () => ({
    version: 1,
    basename: 'FIG_A',
    renderHash: oldHash,
    composedHash: oldHash,
    composerVersion: OLD,
    composedVersion: OLD,
    blocks,
  });

  it('does not loop: run 1 recomposes and republishes, run 2 is skipped-current', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
      sidecars: { FIG_A: bumped() },
    });
    expect(isStale(bumped())).toBe(true); // the premise: the bump really does reach it

    const one = fakeSpawn();
    const first = await runFigures(live(booksRoot), { spawn: one, booksRoot });
    expect(one.countOf('translate')).toBe(0); // a recompose spends NOTHING
    expect(rec(first, 'FIG_A').outcome).toBe('translated');
    expect(one.countOf('compose')).toBe(1);
    expect(rec(first, 'FIG_A').published).not.toBeNull();

    // 🔴 THE WRITE GUARD IS THE HALF THAT IS EASY TO MISS. `composedHash` did not move — it is
    // still the old hash — so a guard keyed on `composedHash` alone writes NOTHING here and the
    // new stamp is a no-op in exactly the scenario it exists to fix.
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.composedHash).toBe(oldHash); // unchanged…
    expect(after.composedVersion).toBe(COMPOSER_VERSION); // …and the version stamp DID land
    expect(isStale(after)).toBe(false);

    const two = fakeSpawn();
    const second = await runFigures(live(booksRoot), { spawn: two, booksRoot });
    expect(rec(second, 'FIG_A').outcome).toBe('skipped-current');
    expect(two.countOf('prepare')).toBe(0);
    expect(two.countOf('compose')).toBe(0);
    expect(two.countOf('translate')).toBe(0);
  });

  // 🔴 THE TWO SIDES, PINNED AGAINST EACH OTHER RATHER THAN EACH ASSERTED ALONE. Whatever the
  // publisher has just stamped, `isStale` must call current — that is the property whose absence
  // WAS the loop, and it is the one a future edit to either side can break.
  it('every sidecar the publisher stamps reads NOT stale', async () => {
    const shapes = {
      FRESH: null, // bought this run
      BUMPED: bumped(),
      PAID_UNPUBLISHED: madeSidecar('X', blocks), // renderHash, no composedHash
    };
    for (const [label, planted] of Object.entries(shapes)) {
      const { booksRoot, bookDir } = makeBook({
        figures: ['FIG_A'],
        sidecars: planted ? { FIG_A: { ...planted, basename: 'FIG_A' } } : {},
      });
      const result = await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
      expect(`${label}:${rec(result, 'FIG_A').outcome}`).toBe(`${label}:translated`);
      expect(`${label}:${isStale(readSidecar(bookDir, 'FIG_A'))}`).toBe(`${label}:false`);
    }
  });

  // 🔴 THE PROPERTY THE OBVIOUS ALTERNATIVE FIX BREAKS. A bump must send an APPROVED figure back
  // to mt-preview until a human re-reviews it — that is what COMPOSER_VERSION is for. Refreshing
  // renderHash on recompose would leave it reading 'approved' for artwork nobody approved.
  it('still demotes an approved figure to mt-preview after the bump, and after the recompose', async () => {
    const approved = { ...bumped(), state: 'approved' };
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }],
      sidecars: { FIG_A: approved },
    });
    await runFigures(live(booksRoot), { spawn: fakeSpawn(), booksRoot });
    const after = readSidecar(bookDir, 'FIG_A');
    expect(after.state).toBe('approved'); // the stored column is untouched…
    expect(editorialState(after, after.blocks, COMPOSER_VERSION)).toBe('mt-preview');
    expect(effectiveState(after, after.blocks, COMPOSER_VERSION)).toBe('mt-preview');
    // …and the CONTROL: a sidecar whose hashes are current under THIS composer still reads
    // approved, so the demotion above is the bump and not a driver that demotes everything.
    const current = { ...currentSidecar('FIG_B', blocks), state: 'approved' };
    expect(effectiveState(current, current.blocks, COMPOSER_VERSION)).toBe('approved');
  });

  // The block-drift detector must survive the change: a sidecar whose stored renderHash no
  // longer matches its own blocks (someone edited the file by hand) is still stale. Hashing
  // under the sidecar's OWN composerVersion is what keeps this true without reopening the loop.
  it('still calls a hand-edited sidecar stale when its renderHash no longer matches its blocks', () => {
    const drifted = {
      ...currentSidecar('FIG_A', blocks),
      composedVersion: COMPOSER_VERSION,
      blocks: { ...blocks, k0: 'SOMEONE EDITED THIS BY HAND' },
    };
    expect(isStale(drifted)).toBe(true);
    // The control: the same sidecar with its blocks untouched is current.
    const clean = { ...currentSidecar('FIG_A', blocks), composedVersion: COMPOSER_VERSION };
    expect(isStale(clean)).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 editorial/F2 — A RECOMPOSE WAS NEVER CHECKED AGAINST THE READ LAYER'S CURRENT KEY SET,
// AND THE FAILURE IS AN ERASED LABEL UNDER `VERDICT ok`.
//
// `applyDriftGuard` fires only for DRIFTABLE = {copied-photo, copied-textless,
// unreadable-text}, i.e. only when the classifier saw `sendable === 0` — TOTAL loss. A
// PARTIAL loss keeps `sendable > 0` and the outcome `translated`, so the guard is silent.
// `figure-compose.py`'s two multiset assertions cannot see it either: they compare
// blocks.json against itself and against `report.missing`, and a sidecar key blocks.json no
// longer declares appears in neither. `strip-text.py` removes EVERY glyph from the artwork
// with pikepdf while the block set comes from a different reader, so the orphaned label is
// ERASED, not left in English — and the driver then stamps composedHash and files the figure
// `skipped-current` for ever after.
//
// Refuted by execution before it was fixed: a real drift built on the live
// CNX_Chem_05_02_FoodLabel directory (one block's 2 runs dropped, blocks.json re-derived with
// the real figtext/blockkey rules) composed exit 0, published, and the sentinel count in the
// published SVG went 28 -> 27 with the dropped key's sentinel absent and no English fallback.
describe('a recompose is refused when the read layer no longer declares a bought key', () => {
  const mapped = [{ originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' }];

  /** A stale sidecar (no composedHash) for three keys, so the figure is pending, not skipped. */
  const threeKeys = () => ({
    FIG_A: madeSidecar('FIG_A', { k0: 'IS k0', k1: 'IS k1', k2: 'IS k2' }),
  });

  it('refuses, spawns no composer, and spends nothing when a bought key is GONE', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], mapping: mapped, sidecars: threeKeys() });
    // The read layer now emits k0 and k1 only — k2 is not in blocks.json at all.
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 2 }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(rec(result, 'FIG_A').reason).toMatch(/k2/);
    expect(spawn.countOf('compose')).toBe(0);
    expect(spawn.countOf('translate')).toBe(0); // 0 ISK — a recompose never spends
    expect(result.verdict.ok).toBe(false);
  });

  it('says so in a DRY RUN too, so the free report agrees with the live one', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], mapping: mapped, sidecars: threeKeys() });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 2 }) });
    const result = await runFigures(live(booksRoot, { dryRun: true }), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(summarise(result)).toMatch(/k2/);
  });

  // 🔴 THE CONTROL. Without it every assertion above passes against a driver that refuses
  // every recompose — which would strand every figure the campaign has already bought.
  it('recomposes and publishes when the key sets still agree', async () => {
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: mapped,
      sidecars: threeKeys(),
    });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 3 }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(spawn.countOf('compose')).toBe(1);
    expect(spawn.countOf('translate')).toBe(0);
    expect(rec(result, 'FIG_A').published).toBeTruthy();
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
    expect(result.verdict.ok).toBe(true);
  });

  // The other direction of `extra`, and it is a DIFFERENT fact: the key is still in
  // blocks.json but the read layer now holds it back as send:false. figure-compose.py refuses
  // that loudly ("blocks.json holds back as send:false were translated anyway"), so nothing is
  // erased — but it refuses AFTER a composer spawn, and the driver can say which it is.
  it('distinguishes a key that is now HELD BACK from one that is gone', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], mapping: mapped, sidecars: threeKeys() });
    const spawn = fakeSpawn({
      prepare: () => ({
        sendable: 2,
        __blocks: [
          { key: 'k0', english: 'E0', lines: ['E0'], arc: false, send: true },
          { key: 'k1', english: 'E1', lines: ['E1'], arc: false, send: true },
          { key: 'k2', english: 'E2', lines: ['E2'], arc: false, send: false },
        ],
      }),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('failed-compose');
    expect(rec(result, 'FIG_A').reason).toMatch(/held back|send:false/);
    expect(rec(result, 'FIG_A').reason).not.toMatch(/ERASED/);
    expect(spawn.countOf('compose')).toBe(0);
    // 🔴 AND IT NAMES THE NON-DESTRUCTIVE REPAIR. The only remedy this message used to
    // document was "delete the sidecar", which re-buys the figure AND destroys a head
    // editor's ruling — over a fault the next test proves costs 0 ISK to repair.
    expect(rec(result, 'FIG_A').reason).toMatch(/REMOVING EXACTLY THOSE KEY\(S\)/);
    // …and BOTH halves of what it costs. Naming only the mt-preview demotion would leave the
    // recompose loop out, which is the same half-stated-remedy shape this message just fixed.
    expect(rec(result, 'FIG_A').reason).toMatch(/mt-preview/);
    expect(rec(result, 'FIG_A').reason).toMatch(/recomposes and republishes/);
  });

  // 🔴 THE REMEDY, EXECUTED. A message naming a repair nobody has run is prose; this drives
  // it. `figure-compose.py`'s own docstring hands this exact direction to the driver in
  // writing — "a sidecar that had acquired a translation for a `send:false` block … would
  // leave that key out of `missing` and refuse a CORRECT recompose … making it non-fatal is
  // a behaviour change and is not this wrapper's to take" — so the driver's answer must be
  // an operator instruction that WORKS, not one that merely sounds safe.
  //
  // ⚠️ THE PRUNE IS A HAND EDIT: the stored `renderHash` is left exactly as it was, because
  // that is what an operator with a text editor does. `isStale` therefore reads true and the
  // figure is pending rather than skipped.
  //
  // ⚠️ AND THE COST IS ASSERTED BESIDE THE BENEFIT. `renderHash` is computed OVER the blocks,
  // so pruning one moves it: `state` survives on disk while `effectiveState` drops to
  // mt-preview. Asserting only the happy half would make this test evidence for a claim the
  // message must not make.
  it('the repair its message names WORKS: prune the drifted key, publish, 0 ISK', async () => {
    const approved = {
      version: 1,
      basename: 'FIG_A',
      state: 'approved',
      renderHash: computeRenderHash(
        { k0: 'IS k0', k1: 'IS k1', k2: 'IS k2', HELD: 'IS held' },
        COMPOSER_VERSION
      ),
      composerVersion: COMPOSER_VERSION,
      blocks: { k0: 'IS k0', k1: 'IS k1', k2: 'IS k2', HELD: 'IS held' },
    };
    const { booksRoot, bookDir } = makeBook({
      figures: ['FIG_A'],
      mapping: mapped,
      sidecars: { FIG_A: approved },
    });
    const drifted = {
      prepare: () => ({
        sendable: 3,
        __blocks: [
          { key: 'k0', english: 'E0', lines: ['E0'], arc: false, send: true },
          { key: 'k1', english: 'E1', lines: ['E1'], arc: false, send: true },
          { key: 'k2', english: 'E2', lines: ['E2'], arc: false, send: true },
          { key: 'HELD', english: 'HELD', lines: ['HELD'], arc: false, send: false },
        ],
      }),
    };

    // Run 1: the refusal, which is the premise. Without it the run below is not a repair.
    const first = fakeSpawn(drifted);
    const before = await runFigures(live(booksRoot), { spawn: first, booksRoot });
    expect(rec(before, 'FIG_A').outcome).toBe('failed-compose');
    expect(first.countOf('compose')).toBe(0);

    // THE REPAIR: drop exactly the drifted key. Everything else in the file is untouched,
    // renderHash included — a hand edit, not a re-mint.
    const pruned = { ...approved, blocks: { k0: 'IS k0', k1: 'IS k1', k2: 'IS k2' } };
    writeSidecar(bookDir, 'FIG_A', pruned);

    const second = fakeSpawn(drifted);
    const after = await runFigures(live(booksRoot), { spawn: second, booksRoot });
    expect(rec(after, 'FIG_A').outcome).toBe('translated');
    expect(second.countOf('translate')).toBe(0); // 0 ISK — nothing was re-bought
    expect(second.countOf('compose')).toBe(1);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);

    const onDisk = readSidecar(bookDir, 'FIG_A');
    // The benefit: the other three translations survived, and so did the `state` column.
    expect(onDisk.blocks).toEqual({ k0: 'IS k0', k1: 'IS k1', k2: 'IS k2' });
    expect(onDisk.state).toBe('approved');
    // THE FIRST COST, measured rather than hoped: the ruling is kept but no longer honoured,
    // so the figure is back in front of a head editor instead of shipping as approved.
    expect(effectiveState(onDisk, onDisk.blocks, COMPOSER_VERSION)).toBe('mt-preview');
    expect(editorialState(onDisk, onDisk.blocks, COMPOSER_VERSION)).toBe('mt-preview');

    // 🔴 THE SECOND COST, AND IT IS ONLY VISIBLE ON A THIRD RUN. A hand prune moves the
    // blocks and not the stored renderHash, and the publisher stamps composedHash FROM that
    // stale renderHash — so the two agree with a value neither side recomputed, and `isStale`
    // (which re-hashes the blocks) stays TRUE for ever. The figure recomposes and republishes
    // on every subsequent run, `translated`, VERDICT ok: editorial/F5's loop, reached by an
    // operator's text editor rather than by a COMPOSER_VERSION bump. It is bounded — 0 ISK,
    // identical bytes, and a head editor's re-approval is the exit, because the review
    // service is the only writer that recomputes renderHash — but the message must say so,
    // and the assertion above is what stops it being dropped.
    expect(isStale(onDisk)).toBe(true);
    const third = fakeSpawn(drifted);
    const again = await runFigures(live(booksRoot), { spawn: third, booksRoot });
    expect(rec(again, 'FIG_A').outcome).toBe('translated');
    expect(third.countOf('compose')).toBe(1); // …composed AGAIN, not skipped-current
    expect(third.countOf('translate')).toBe(0); // …and still 0 ISK, which is what bounds it
    expect(again.tally['skipped-current']).toBe(0);
  });

  // 🔴 THE BUY PATH'S OWN `send` FILTER, WHICH NO FIXTURE EXERCISED: every block either fake
  // makes is `send: true`, so `sendKeysFrom` could return `keys.all` instead of `keys.send`
  // with the whole suite green (measured). `expected` then names every block the figure HAS,
  // while `translate-blocks.mjs` keeps its own `blocks.filter((b) => b.send)` and returns only
  // the bought ones — so step 8 reports the HELD-BACK keys as `missing`, i.e. as "BOUGHT AND
  // NOT RETURNED (these ship in English)", and a figure translated completely and correctly is
  // bucketed `failed-mt`, never composed, never published, with the chapter exiting 1.
  //
  // Held blocks are the NORM on this corpus, not an edge: `figtext.looks_verbatim` holds any
  // block with no 3+ letter run — formulae, units, tick labels, `(a)` — and the committed
  // fixture alone prepares as 4 blocks / 3 sendable.
  //
  // ⚠️ THE ASSERTIONS ARE ON THE SIDECAR'S KEY SET, NOT ONLY THE BUCKET. A weaker future
  // mutant that counted the held key as bought but still composed would satisfy a
  // bucket-only check; what must be true is that the driver asked for, paid for and recorded
  // EXACTLY the send:true keys.
  it('asks for, records and composes exactly the send:true keys when the read layer holds one back', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A'], mapping: mapped });
    const spawn = fakeSpawn({
      prepare: () => ({
        sendable: 3,
        __blocks: [
          { key: 'k0', english: 'E0', lines: ['E0'], arc: false, send: true },
          { key: 'k1', english: 'E1', lines: ['E1'], arc: false, send: true },
          { key: 'k2', english: 'E2', lines: ['E2'], arc: false, send: true },
          // The held-back block: present in blocks.json, never offered to the MT.
          { key: 'H2O (g)', english: 'H2O (g)', lines: ['H2O (g)'], arc: false, send: false },
        ],
      }),
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(rec(result, 'FIG_A').reason).toBeNull(); // the held key was NOT counted as bought
    expect(rec(result, 'FIG_A').spent).toBe(true); // …and this figure really was the paid one
    expect(Object.keys(readSidecar(bookDir, 'FIG_A').blocks).sort()).toEqual(['k0', 'k1', 'k2']);
    expect(spawn.countOf('compose')).toBe(1);
    expect(fs.existsSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'))).toBe(true);
  });

  // A figure with NO sidecar goes down the buy path, where step 8 already compares the same
  // two key sets. The new guard must not fire there and change that bucket.
  it('does not touch the BUY path, where step 8 already compares the key sets', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_A'], mapping: mapped });
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 2 }) });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_A').outcome).toBe('translated');
    expect(rec(result, 'FIG_A').spent).toBe(true);
    expect(spawn.countOf('translate')).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 money/F2 — NOTHING CAUGHT A THROW BETWEEN THE PURCHASE AND THE SIDECAR WRITE.
//
// `writeSidecar` is `mkdirSync` + `writeFileSync` + `renameSync`, all unguarded, and
// `processFigureLive` is called bare in the per-figure loop. So a filesystem fault on the
// books volume after the paid spawn discards that figure's paid Icelandic (it lives only in
// the mkdtemp the `finally` deletes), abandons every remaining figure, and skips
// `summarise()` entirely — the operator is never told which figures were bought.
//
// 🔴 THE REVIEWER'S SUGGESTED FIX IS MEASURED WORSE AND IS NOT APPLIED: "bucket the throw and
// continue" spends 3x where the current code spends 1x, because the commonest cause of this
// fault is CHAPTER-WIDE (the sidecar directory) and continuing buys every remaining figure
// into the same broken write. See the commit body.
//
// What is fixed instead: the chapter-wide cause is refused BEFORE any money, the way
// `assertMappingReadable` refuses a corrupt mapping; and the abandonment message names what
// was bought, so the one thing that survived the refuter's downgrade is closed too.
describe('the sidecar directory is pre-flighted before any money moves', () => {
  const three = ['FIG_A', 'FIG_B', 'FIG_C'];
  const mapping = three.map((b) => ({
    originalImage: b,
    outputName: `${b}_IS.svg`,
    extension: '.svg',
  }));

  it('REFUSES the run when books/<slug>/figure-text is not usable, spending nothing', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: three, mapping });
    // The reviewer's own fixture: the sidecar directory's path is occupied by a FILE, so
    // writeSidecar's mkdirSync dies with EEXIST — in production the same shape arrives as
    // EACCES/EROFS/ENOSPC on the books volume.
    fs.writeFileSync(path.join(bookDir, 'figure-text'), 'not a directory');
    const spawn = fakeSpawn();

    await expect(runFigures(live(booksRoot), { spawn, booksRoot })).rejects.toThrow(/figure-text/);
    expect(spawn.countOf('translate')).toBe(0); // THE MONEY ASSERTION
    expect(spawn.countOf('prepare')).toBe(0);
  });

  // 🔴 THE CONTROL. Without it the assertion above passes against a driver that refuses every
  // live run — and "0 translate spawns" is exactly what that looks like.
  it('runs normally on the same fixture without the planted file', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: three, mapping });
    const spawn = fakeSpawn();
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(spawn.countOf('translate')).toBe(3);
    expect(result.tally.translated).toBe(3);
    expect(fs.existsSync(path.join(bookDir, 'figure-text'))).toBe(true);
  });

  // A DRY RUN must not create anything under books/, so it checks what it can see rather than
  // creating the directory to find out.
  it('a dry run refuses the same fixture and creates nothing', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: three, mapping });
    fs.writeFileSync(path.join(bookDir, 'figure-text'), 'not a directory');
    await expect(
      runFigures(live(booksRoot, { dryRun: true }), { spawn: fakeSpawn(), booksRoot })
    ).rejects.toThrow(/figure-text/);
  });

  it('a dry run on a healthy book creates no figure-text directory', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: three, mapping });
    const result = await runFigures(live(booksRoot, { dryRun: true }), {
      spawn: fakeSpawn(),
      booksRoot,
    });
    expect(result.tally.translated).toBe(3);
    expect(fs.existsSync(path.join(bookDir, 'figure-text'))).toBe(false);
  });

  // 🔴 THE FAULT THAT ARRIVES MID-RUN CANNOT BE PRE-FLIGHTED, so the abandonment must at
  // least say what was bought. The publisher chmods the sidecar directory read-only after
  // FIG_A publishes, so FIG_B's writeSidecar hits EACCES with FIG_B already paid for.
  it('names the figures already bought when a mid-run fault abandons the chapter', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: three, mapping });
    const dir = path.join(bookDir, 'figure-text');
    const spawn = fakeSpawn();
    const publish = () => {
      fs.chmodSync(dir, 0o555);
      return { ok: true, outputName: 'FIG_A_IS.svg', path: '/dev/null', replaced: false };
    };
    try {
      await expect(runFigures(live(booksRoot), { spawn, publish, booksRoot })).rejects.toThrow(
        /FIG_A/
      );
      // The abandonment is bounded: FIG_B was bought and lost (~1 ISK, §C134's shape), FIG_C
      // was never reached. "Bucket and continue" would have bought FIG_C into the same fault.
      expect(spawn.countOf('translate')).toBe(2);
      expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(true);
      expect(fs.existsSync(sidecarPath(bookDir, 'FIG_C'))).toBe(false);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
describe('§C140 ⑦ — what a live run would buy', () => {
  it('counts billable characters only for a figure with no sidecar, and prints them', async () => {
    const { booksRoot } = makeBook({
      figures: ['FIG_NEW', 'FIG_OLD'],
      sidecars: { FIG_OLD: currentSidecar('FIG_OLD', { k0: 'IS k0', k1: 'IS k1' }) },
    });
    // The fake prepare's default blocks are k0/k1 reading 'English 0'/'English 1' (9 chars each).
    // §C140 ㉔ — two labels also buy one joined request ('English 0\nEnglish 1' = 19 chars), so
    // the wire total is 18 (per-label) + 19 (joined) = 37.
    const spawn = fakeSpawn({ prepare: () => ({ sendable: 2 }) });
    const result = await runFigures(live(booksRoot, { force: true }), { spawn, booksRoot });
    expect(rec(result, 'FIG_NEW').billable).toEqual({ blocks: 2, chars: 37 });
    // NON-VACUITY: --force took FIG_OLD through prepare to `translated`; it is still not buyable
    expect(rec(result, 'FIG_OLD').outcome).toBe('translated');
    expect(rec(result, 'FIG_OLD').billable).toBeNull();
    expect(spawn.countOf('translate')).toBe(1); // only FIG_NEW was bought (R8)
    const text = summarise(result);
    expect(text).toContain('buyable this run 1 figure(s): 37 billable characters');
    expect(text).toContain('MT spawned for 1 figure(s), 37 billable characters');
    // K = 0: nothing is flagged UNKNOWN when every size is known (the control for the case below).
    expect(text).not.toMatch(/billable size is UNKNOWN/);
  });

  // ⚠️ AN UNKNOWN BILLABLE SIZE IS NEVER SUMMED AS ZERO. FIG_ODD's send block carries no `english`,
  // so its key set can be bought while `billableFrom` cannot count it — both headlines must say so
  // rather than fold it into the known figure's numbers.
  it('names a figure whose billable size is UNKNOWN instead of counting it as zero', async () => {
    const { booksRoot } = makeBook({ figures: ['FIG_NEW', 'FIG_ODD'] });
    const spawn = fakeSpawn({
      prepare: (b) =>
        b === 'FIG_ODD'
          ? { sendable: 1, __blocks: [{ key: 'k0', lines: ['?'], arc: false, send: true }] }
          : { sendable: 2 },
    });
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });
    expect(rec(result, 'FIG_ODD').billable.chars).toBeNull();
    expect(rec(result, 'FIG_ODD').spent).toBe(true); // it WAS bought — the size is what is unknown
    expect(spawn.countOf('translate')).toBe(2);
    const text = summarise(result);
    expect(text).toContain(
      'buyable this run 1 figure(s): 37 billable characters, est 0.37 ISK at list rate ' +
        '(+1 figure(s) whose billable size is UNKNOWN)'
    );
    // The spend line's N is EVERY spawned figure — two were bought, so it must never read "1"; only
    // its characters are limited to the figures whose size is known, and it says how many those are.
    expect(text).toContain(
      'MT spawned for 2 figure(s), 37 billable characters ' +
        '(1 counted; 1 figure(s) whose billable size is UNKNOWN)'
    );
    expect(text).not.toMatch(/MT spawned for 1 figure\(s\)/);
    expect(text).toMatch(/FIG_ODD\s+billable count UNKNOWN/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 §C140 ㊾ (spec 2026-10-02 D1) — A KEPT COPY SURVIVES EVERY ROUTE, BYTE FOR BYTE.
// sources.py refuses a `keptCopies` figure as `kept` at RESOLUTION; the fake resolver here returns
// exactly that shape (test_sources.py pins it). Three routes reach a figure, and each is run with
// a CONTROL figure in the SAME run that the same route does recompose or buy — so "the kept copy
// is unchanged" cannot pass because the route did nothing at all:
//   --stale over a bumped sidecar (what the '4' → '5' bump makes of every sidecar);
//   --force over a current sidecar (--force suppresses only `skipped-current`);
//   a plain run over a figure with NO sidecar (a kept figure's sidecar is deleted in its restore
//   commit, so the refusal, not a sidecar, is what stops a buy).
// ⚠️ The plumbing is borrowed: the bumped shape from 'a COMPOSER_VERSION bump recomposes ONCE',
// the --force arm from '--stale and --force never RE-buy', the plain buy from the minting tests.
// ─────────────────────────────────────────────────────────────────────────────────────────
describe('§C140 ㊾ — a kept copy is never recomposed, never bought over, on any route', () => {
  const KEEP_REASON =
    '[USER] ruled (test): the June copy readers are served is kept as it is, never recomposed';
  const KEPT = { path: null, refused: 'kept', edition: null, candidates: [], reason: KEEP_REASON };
  const keepFigA = {
    resolve: (n) =>
      n === 'FIG_A' ? KEPT : { path: `/fake/artwork/${n}.pdf`, edition: 'first-edition' },
  };
  const rows = [
    { originalImage: 'FIG_A', outputName: 'FIG_A_IS.svg', extension: '.svg' },
    { originalImage: 'FIG_B', outputName: 'FIG_B_IS.svg', extension: '.svg' },
  ];
  // A root <svg> with a viewBox that is no paper size, so `paperSheetCopy` reads it cleanly and
  // adds no line of its own to the report.
  const JUNE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" id="june-A"/>';
  const blocks = { k0: 'IS k0', k1: 'IS k1' };
  const OLD = '0';
  const bumpedSidecar = (basename) => {
    const h = computeRenderHash(blocks, OLD);
    return {
      version: 1,
      basename,
      renderHash: h,
      composedHash: h,
      composerVersion: OLD,
      composedVersion: OLD,
      blocks,
    };
  };
  const plantCopies = (bookDir) => {
    fs.writeFileSync(path.join(bookDir, 'media', 'FIG_A_IS.svg'), JUNE);
    fs.writeFileSync(
      path.join(bookDir, 'media', 'FIG_B_IS.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" id="old-B"/>'
    );
  };
  const copyOf = (bookDir, b) =>
    fs.readFileSync(path.join(bookDir, 'media', `${b}_IS.svg`), 'utf-8');

  it.each([
    ['--stale over a bumped sidecar', { stale: true }, bumpedSidecar],
    ['--force over a current sidecar', { force: true }, (b) => currentSidecar(b, blocks)],
  ])(
    '%s: the kept copy is untouched, and the control figure is recomposed',
    async (_l, over, sidecarOf) => {
      const { booksRoot, bookDir } = makeBook({
        figures: ['FIG_A', 'FIG_B'],
        mapping: rows,
        sidecars: { FIG_A: sidecarOf('FIG_A'), FIG_B: sidecarOf('FIG_B') },
      });
      plantCopies(bookDir);
      const spawn = fakeSpawn(keepFigA);
      const result = await runFigures(live(booksRoot, over), { spawn, booksRoot });

      const a = rec(result, 'FIG_A');
      expect(a.outcome).toBe('unresolved');
      expect(a.artworkRefusal.refused).toBe('kept');
      expect(a.reason).toBe(
        'REFUSED, not missing: its translated copy is kept by ruling, so no run recomposes, ' +
          `re-buys or overwrites it — ${KEEP_REASON}`
      );
      expect(copyOf(bookDir, 'FIG_A')).toBe(JUNE);
      expect(spawn.outDirsFor('prepare')).toEqual(['FIG_B']);
      expect(spawn.countOf('translate')).toBe(0);
      // CONTROL, same run: this route really does recompose a figure that is not kept.
      expect(rec(result, 'FIG_B').outcome).toBe('translated');
      expect(spawn.outDirsFor('compose')).toEqual(['FIG_B']);
      expect(copyOf(bookDir, 'FIG_B')).toBe('<svg id="FIG_B"/>');
      expect(result.verdict.ok).toBe(true); // unresolved is a NOTE, never fatal (R9)
      const text = summarise(result);
      expect(text).toContain(`REFUSED — kept: FIG_A: ${KEEP_REASON}`);
      expect(text).toContain(
        'readers still see an earlier translated copy of FIG_A: media/FIG_A_IS.svg (mapping row present)'
      );
    }
  );

  it('a plain run over a kept figure with NO sidecar buys nothing for it; the control is bought', async () => {
    const { booksRoot, bookDir } = makeBook({ figures: ['FIG_A', 'FIG_B'], mapping: rows });
    plantCopies(bookDir);
    const spawn = fakeSpawn(keepFigA);
    const result = await runFigures(live(booksRoot), { spawn, booksRoot });

    expect(rec(result, 'FIG_A').artworkRefusal.refused).toBe('kept');
    expect(rec(result, 'FIG_A').reason).toMatch(/kept by ruling, so no run recomposes, re-buys/);
    expect(copyOf(bookDir, 'FIG_A')).toBe(JUNE);
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_A'))).toBe(false); // no sidecar was minted
    // CONTROL, same run: a plain run DOES buy a sidecar-less figure that is not kept, so the
    // single translate spawn below is FIG_B's, and none of it is FIG_A's.
    expect(spawn.outDirsFor('translate')).toEqual(['FIG_B']);
    expect(rec(result, 'FIG_B').outcome).toBe('translated');
    expect(fs.existsSync(sidecarPath(bookDir, 'FIG_B'))).toBe(true);
  });
});
