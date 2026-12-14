#!/usr/bin/env node
/**
 * The M5 figure driver. It enumerates a chapter's figures, resolves each to its artwork,
 * prepares it, classifies it and — without `--dry-run` — buys, records, composes and publishes it.
 *
 *   node tools/figure-run.js --book <slug> --chapter <N|appendices>
 *        [--module m…] [--figure B…] [--stale] [--force] [--dry-run]
 *
 * 🔴 THE ONLY STAGE THAT SPENDS MONEY IS `translate-blocks.mjs`, AND THE ONLY FIGURE IT IS EVER
 * RUN FOR IS ONE WITH **NO SIDECAR FILE**. ⚠️ The word FILE is load-bearing and was missing:
 * `readSidecar` returns null for a malformed sidecar as well as an absent one, so a
 * git-conflicted or truncated file read as "nobody has bought this" and was bought AND
 * overwritten — see `applySidecarGuard`. That is R8, and it is not a flag: after an editor's
 * correction the sidecar's blocks ARE the corrected Icelandic, so re-running the MT would
 * overwrite the correction *and* charge for it. So neither `--stale` nor `--force` can RE-buy a
 * figure that has a sidecar: `--stale` recomposes it when it is stale, `--force` even when it is
 * current. ⚠️ ONLY `--stale` SPENDS NOTHING AT ALL — it refuses the paid step outright (§C140 ㊴)
 * — while `--force`, like a plain run, still buys any figure with no sidecar file that classifies
 * `translated`. *(Corrected 2026-10-01: this said both flags "spend NOTHING".)* **To re-buy a
 * figure, a human deletes its `books/<slug>/figure-text/<basename>.is.json` and runs
 * `--figure <basename>` without `--stale`** — dry-run that command first: a chapter-wide plain run
 * buys EVERY figure in the chapter that has no sidecar. Every child process goes through ONE
 * injectable `spawn`, tagged by stage, so "the MT was spawned zero times" is a counter a test can
 * read rather than a claim.
 *
 * 🔴 THE ORDER IS THE FIX, AND IT IS THE WHOLE POINT OF THIS FILE:
 *
 *    5. PRE-FLIGHT   is a mapping entry present or mintable? + the identity seam   PURE, no write
 *    6. translate    ONLY when no sidecar exists, and never under --stale (㊴)     ← the paid step
 *    7. SIDECAR      writeSidecar IMMEDIATELY, and REGARDLESS of step 8            ← records it
 *    8. verify       compare key SETS both ways → decides the BUCKET, never the record
 *    9. compose      figure-compose.py, from the sidecar's own blocks
 *   10. mint+publish the mapping entry (tmp+rename), then publish → stamps composedHash AND
 *                   composedVersion, the two fields that describe the PUBLISHED ARTWORK
 *
 * Step 7 sits ahead of everything that can fail after payment. Without it, ADDING step 8 would
 * make things worse: a 7-of-8 return would be bucketed `failed-mt` and all 7 paid translations
 * discarded — a new DETECTION converted into a new LOSS, since the paid Icelandic otherwise
 * lives only in a `mkdtemp` directory nothing records and nothing re-reads.
 *
 * ⚠️ THE PAID STAGE IS ALL-OR-NOTHING PER FIGURE, AND THAT IS ACCEPTED RATHER THAN FIXED.
 * `translate-blocks.mjs` writes its outputs only after its whole loop, so a throw at block k of
 * n persists nothing; the figure lands `failed-mt` with NO sidecar and the next run re-buys it.
 * Exposure is one figure, ~1 ISK — §C134's shape, where [USER] ruled retry over coding around
 * it. **Do NOT "fix" it with a partial write on catch:** a partial sidecar makes the figure
 * R8-ineligible to spend and permanently part-English, with no review row for the missing keys.
 *
 * WHY A DRY RUN STILL RUNS PYTHON. Classification consumes `figure-prepare.py`'s summary
 * integers, and prepare costs nothing but CPU. Three of the four things this run exists to
 * catch — a prepare that fails, a figure whose text cannot be read, and the identity seam
 * below — are invisible without it.
 *
 * 🔴 THE IDENTITY SEAM IS THE ONE A NAIVE DRY RUN COULD NOT SEE, AND IT IS WHY THE PRE-FLIGHT
 * READS meta.json. `publishFigureSvg` cross-checks `basenameFromMeta(meta.json)` against the
 * sidecar key and refuses `basename-mismatch` — AFTER the figure has been paid for, on every
 * run, for ever. `meta.json` exists the moment prepare returns, so asserting the equality here
 * costs nothing. ▶ A figure's identity is the UNSTRIPPED CNXML basename EVERYWHERE; the
 * `-[0-9a-f]{4}` de-hash below is a LOOKUP-ONLY fallback for finding artwork and must never
 * rename anything.
 *
 * 🔴 THE MIT->AGPL EDGE IS DELIBERATE AND RECORDED. The static import of
 * `server/lib/chapterLabel.js` is a class 2(a) "required, unguarded, at load time" edge; root
 * `LICENSE` lists it. `chapterLabel` is the project's canonical converter between the two
 * on-disk spellings of the appendices chapter, and reimplementing it inline is forbidden:
 * `normalizeChapter` is the PARSER ('appendices' -> -1, '4' -> 4) and `chapterDir` builds the
 * directory name. `Number('appendices')` is NaN and `chapterDir(NaN)` is 'chNaN'.
 * ⚠️ The edge lives HERE and not in `tools/lib/figure-enumerate.cjs`, which the AGPL server
 * requires: `server/` -> `tools/lib` is the permitted direction and the reverse is not, so the
 * enumerator takes the chapter DIRECTORY NAME as a parameter and this file resolves it.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

import { normalizeChapter, chapterDir } from '../server/lib/chapterLabel.js';
import { classifyFigure } from './lib/figure-classify.js';
import { emptyTally, tallyOutcome, verdict, ALL_OUTCOMES } from './lib/figure-outcomes.js';
import {
  basenameFromMeta,
  escapesMediaDir,
  publishFigureSvg,
  publishTextlessSvg,
} from './publish-figure-svg.js';
import {
  DEFAULT_SUFFIX,
  indexSourceImageBasenames,
  buildMappingEntries,
  mergeMapping,
} from './generate-image-mapping.js';
import {
  dedupeSendBlocks,
  wireChars,
} from '../experiments/figure-text-translation/translate-blocks.mjs';
import { estimateIsk } from './lib/malstadur-api.js';
import { openTagPattern } from './lib/cnxml-parser.js';
import {
  FIGURE_LABEL_STATUS_FILE,
  loadFigureLabelStatus,
  heldLabelStatusOf,
  loadSidecarLabelStatus,
  sidecarLabelStatusDrift,
} from './lib/figure-label-status.js';
import {
  ORIGIN_OVERRIDES,
  deriveSidecarRulings,
  readSidecarHistories,
  isShallowRepository,
} from './lib/figure-sidecar-rulings.js';

const require = createRequire(import.meta.url);
const { enumerateChapterImages } = require('./lib/figure-enumerate.cjs');
const { loadImageBasenameMap } = require('./lib/image-basename-map.cjs');
const {
  SIDECAR_VERSION,
  readSidecar,
  writeSidecar,
  sidecarPath,
  computeRenderHash,
  COMPOSER_VERSION,
} = require('./lib/figure-text-sidecar.cjs');

// Resolved against this file, never process.cwd(): the operator stands wherever they like and
// the Python stages must be started with cwd = the experiment directory (their children spawn
// each other by relative path).
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const EXPERIMENT_DIR = path.join(REPO_ROOT, 'experiments', 'figure-text-translation');
const PYTHON = process.env.FIGTEXT_PYTHON || 'python3';
/** The figure pipeline's config — the single owner of the paper-size table (§C140 ⑦). */
const FIGURE_TEXT_CONFIG = path.join(EXPERIMENT_DIR, 'figure-text.config.json');

/**
 * Render DPI for §C140 ⑩'s ring gate. 200 dpi is what every measurement behind that gate's
 * thresholds was taken at (`evidence/2026-09-15-c10-ring-gate/`), and the thresholds are
 * luminance contrasts over a +-2 px band — so changing this changes what the gate decides.
 * It is not a display setting; do not "tidy" it to 96.
 */
const RING_RENDER_DPI = 200;

/** A hashed CNXML basename: `CNX_Chem_03_02_moles-6296`. LOOKUP ONLY — never an identity. */
const HASH_SUFFIX = /-[0-9a-f]{4}$/;

/** Every flag this tool accepts. An argv token outside it is a typo, not a no-op. */
const KNOWN_FLAGS = new Set([
  '--book',
  '--chapter',
  '--module',
  '--figure',
  '--stale',
  '--force',
  '--dry-run',
]);

/** Flags that take a value, kept as its own set so the missing-value check is a property of
 *  the flag rather than a branch somebody has to remember to add. */
const VALUED_FLAGS = new Set(['--book', '--chapter', '--module', '--figure']);

/** A usage refusal. Exit 2, the same code `translate-blocks.mjs` and argparse use. */
export class CliError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CliError';
    this.code = 2;
  }
}

/**
 * Parse argv, REFUSING anything unrecognised.
 *
 * `tools/lib/parseArgs.js` silently DROPS unknown flags (CLAUDE.md), which is how a
 * "safe rehearsal into a scratch directory" became a full-strength run over a read-only tree.
 *
 * ⚠️ A VALUED FLAG WHOSE VALUE IS MISSING OR BEGINS WITH `--` IS ALSO A REFUSAL:
 * `--book --dry-run` would otherwise parse as `{book: '--dry-run', dryRun: FALSE}` — the
 * operator asked for a dry run and would have got a paid one, the safety flag eaten by the slug.
 *
 * 🔴 THE RETURNED KEY IS `dryRun`, AND THERE IS NO `'dry-run'` KEY. The plan's own skeleton read
 * `args.dryRun` from a parser that only ever set `args['dry-run']`, so every consumer written
 * that way would have run LIVE.
 *
 * ⚠️ `--stale` AND `--force` ARE BOOLEANS, AND NEITHER CAN CAUSE A PURCHASE. `--stale` narrows
 * the run to the figures readers are served a copy of ours for (a sidecar file or an
 * image-mapping row) and refuses to buy any of them (§C140 ㊴); `--force` stops a current one
 * being skipped so it is recomposed anyway. A figure with no sidecar is bought with or without
 * `--force`, because that is not a re-do — it is the first do — but never under `--stale`.
 * Neither is in VALUED_FLAGS: adding them there would make the bare `--stale` a usage error.
 *
 * @param {string[]} argv
 * @returns {{book:string, chapter:string, modules:string[]|null, figures:string[]|null,
 *            stale:boolean, force:boolean, dryRun:boolean}}
 */
export function parseCli(argv) {
  const args = {
    book: null,
    chapter: null,
    modules: null,
    figures: null,
    stale: false,
    force: false,
    dryRun: false,
  };
  const lists = { '--module': [], '--figure': [] };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!KNOWN_FLAGS.has(token)) {
      throw new CliError(`Unknown argument: ${token}\nKnown: ${[...KNOWN_FLAGS].sort().join(' ')}`);
    }
    if (!VALUED_FLAGS.has(token)) {
      if (token === '--dry-run') args.dryRun = true;
      else if (token === '--stale') args.stale = true;
      else if (token === '--force') args.force = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new CliError(
        `${token} needs a value, and got ${value === undefined ? 'nothing' : JSON.stringify(value)}`
      );
    }
    i += 1;
    // Both list flags are repeatable AND comma-separated: a driver invocation is written by
    // hand, and refusing one of the two spellings buys nothing.
    if (token === '--module' || token === '--figure') {
      lists[token].push(
        ...value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (token === '--book') {
      args.book = value;
    } else {
      args.chapter = value;
    }
  }

  if (!args.book) throw new CliError('--book is required');
  if (args.chapter === null) throw new CliError('--chapter is required');
  if (lists['--module'].length) args.modules = lists['--module'];
  if (lists['--figure'].length) args.figures = lists['--figure'];
  return args;
}

/**
 * Both of R7's sets for one chapter: every `<image src>` in the CNXML, and which of them the
 * review panel can show. Returns `figure-enumerate.cjs`'s whole result — not a bare array —
 * because the driver needs `unreviewable` by NAME (that gap is what R7 orders it to report) and
 * `structureDirExists` to tell "nothing extracted yet" from "this chapter has no figures".
 *
 * @param {string} bookSlug
 * ⚠️ `booksRoot` IS A TEST SEAM AND IT IS NOT OPTIONAL EQUIPMENT. The paid half WRITES —
 * a sidecar, a mapping entry, an SVG in `media/` — so its suite has to drive the real code
 * against a throwaway tree. Pointing the whole run at one root is the only injection point
 * that covers all three writers, because every one of them derives its path from `bookDir`.
 *
 * @param {string|number} chapter any dialect: 4, '4', 'appendices'
 * @param {{modules?: string[]|null, booksRoot?: string}} [opts]
 */
export function enumerateChapterFigures(bookSlug, chapter, opts = {}) {
  const canonical = normalizeChapter(chapter);
  if (canonical === null) {
    throw new CliError(
      `--chapter ${JSON.stringify(String(chapter))} is not a chapter: give a number or the word "appendices"`
    );
  }
  return enumerateChapterImages({
    bookDir: path.join(opts.booksRoot || path.join(REPO_ROOT, 'books'), bookSlug),
    chapterDir: chapterDir(canonical),
    moduleIds: opts.modules || undefined,
  });
}

/**
 * Is this figure's published artwork out of date with its translations?
 *
 * 🔴 DERIVED FROM THE HASHES, NEVER FROM A FILE EXISTING (D3). Editorial state in this project
 * is computed, not stored, and `publish-figure-svg.js` stamps `composedHash` only on a
 * successful publish — which makes the stamp the publish-success marker for free. So a sidecar
 * carrying `renderHash` and no `composedHash` was PAID FOR AND NEVER PUBLISHED, and is stale.
 *
 * 🔴 A COMPOSER_VERSION BUMP IS ANSWERED BY `composedVersion`, NOT BY RE-HASHING THE BLOCKS —
 * AND THE DIFFERENCE WAS A PERMANENT LOOP. This used to re-hash `blocks` under the module's
 * CURRENT COMPOSER_VERSION and compare against the STORED `renderHash`, which is a perfectly
 * good bump detector and has no way to be SATISFIED: nothing in the driver ever rewrites
 * `renderHash`, and the publisher stamps `composedHash = sidecar.renderHash`, the value already
 * there. So after a bump every figure recomposed and republished on every run, wrote nothing,
 * and reported VERDICT ok — measured over four consecutive runs, `sidecarBytesUnchanged=true`
 * each time. The only writer that refreshes `renderHash` is an editor approving, so the loop's
 * exit was a human review pass, which the R7 figures with no `<figure>` node cannot have.
 *
 * ⚠️ A SIDECAR WITH NO `composedVersion` IS STALE, DELIBERATELY. "I do not know which composer
 * drew this SVG" fails safe, exactly as an absent `composedHash` does — it costs ONE recompose
 * (0 ISK) and then converges, because that recompose stamps the version.
 *
 * ⚠️ AND THE BLOCK RE-HASH STAYS, UNDER THE SIDECAR'S OWN `composerVersion`. It still catches a
 * sidecar whose `blocks` were hand-edited while its `renderHash` was left alone. Hashing under
 * the CURRENT version instead would re-open the loop the moment the publisher stamps a new
 * `composedVersion`, because `renderHash` was computed under the old one and never moves.
 *
 * ▶ WHAT IT DELIBERATELY DOES NOT ANSWER: whether an EDITOR still approves. That is
 * `editorialState`, which re-hashes the blocks under the CURRENT composer against `renderHash`
 * and therefore still demotes an approved figure to mt-preview after a bump — which is what
 * COMPOSER_VERSION's own docstring promises. "The artwork is current" and "the approval is
 * current" are different questions and this one answers only the first.
 */
export function isStale(sidecar) {
  if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) return true;
  const { blocks, renderHash, composedHash, composerVersion, composedVersion } = sidecar;
  if (!renderHash || !composedHash) return true;
  if (composedHash !== renderHash) return true;
  if (composedVersion !== COMPOSER_VERSION) return true;
  if (blocks && typeof blocks === 'object') {
    if (computeRenderHash(blocks, composerVersion || COMPOSER_VERSION) !== renderHash) return true;
  }
  return false;
}

/** One CR/LF run → one space: the ONE collapse intake applies to every MT string (D9, G21 #15). */
const collapseBreaks = (s) => s.replace(/[\r\n]+/g, ' ');

/**
 * Turn `translations-api.json`'s payload into the flat `{key: string}` a sidecar carries.
 *
 * ⚠️ AN ARC BLOCK'S VALUE IS A BARE STRING AND EVERY OTHER BLOCK'S IS A ONE-ELEMENT ARRAY
 * (`translate-blocks.mjs`: `out[b.key] = b.arc ? got : [got]`). `Array.isArray(v) ? v[0] : v`
 * discriminates the two exactly; a naive `v[0]` yields the first CHARACTER of an arc block.
 *
 * 🔴 IT REPORTS WHAT IT DROPPED (D9). An empty MT value vanishing silently means English left
 * in the image with no review row for anyone to notice it, so the survivors alone are not an
 * answer — the caller gets the casualties too.
 *
 * 🔴 AND WHAT IT FLATTENED (§C140 '6' R-5a, decision 9). An LF in a sidecar value is an editor's
 * explicit line break, which the composer draws as a line of its own; unreviewed MT must never
 * issue one. Each run of CR/LF characters (`[\r\n]+`, so a bare CR and a CRLF too — G21 #15:
 * `blockValueProblems` refuses any CR, and the two owners must agree on what one is) in an MT value
 * is collapsed to ONE space, and the key is reported in `newlines`, so the change is named rather
 * than silent. (The joined arm cannot return one — `translate-blocks.mjs` `joinable` refuses a
 * label holding an LF — so this guards the per-label arm.)
 * ⚠️ THE PER-LABEL ARM REACHES THE SIDECAR TWICE, so both are collapsed by the SAME function
 * (G21 #13/#14/#19): as a kept value, and inside `alternatives` — `other` is the wording the review
 * panel offers as a one-click replacement (shown via textContent, where a break reads as a space),
 * and `mt` is the fixed point `figure-consistency.cjs` `mtAlternativeWarnings` compares the block
 * against; collapsing the value but not `mt` would silently suppress the ㉔ fallback note. A key
 * whose alternative alone was collapsed is reported in `newlines` too, once.
 *
 * @param {object|null} apiJson
 * @returns {{blocks: Record<string,string>, dropped: string[], newlines: string[],
 *   alternatives: object, mtJoined: object|null}}
 */
export function normaliseTranslations(apiJson) {
  const blocks = {};
  const dropped = [];
  const newlines = [];
  const source = apiJson && typeof apiJson === 'object' ? apiJson.blocks : null;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { blocks, dropped, newlines, alternatives: {}, mtJoined: null };
  }
  for (const [key, raw] of Object.entries(source)) {
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string' || value.trim() === '') {
      dropped.push(key);
      continue;
    }
    const flat = collapseBreaks(value);
    if (flat !== value) newlines.push(key);
    blocks[key] = flat;
  }

  // §C140 ㉔ — the joined arm's per-key verdicts. An alternative for a key that did not survive
  // is discarded with it: a warning must never point at a block that does not exist.
  const alternatives = {};
  const rawAlt = apiJson.alternatives;
  if (rawAlt && typeof rawAlt === 'object' && !Array.isArray(rawAlt)) {
    for (const [key, alt] of Object.entries(rawAlt)) {
      if (key in blocks && alt && typeof alt === 'object' && !Array.isArray(alt)) {
        const flatAlt = { ...alt };
        for (const field of ['other', 'mt']) {
          if (typeof alt[field] === 'string') flatAlt[field] = collapseBreaks(alt[field]);
        }
        const changed = flatAlt.other !== alt.other || flatAlt.mt !== alt.mt;
        if (changed && !newlines.includes(key)) newlines.push(key);
        alternatives[key] = flatAlt;
      }
    }
  }
  const mtJoined =
    apiJson.mtJoined && typeof apiJson.mtJoined === 'object' && !Array.isArray(apiJson.mtJoined)
      ? apiJson.mtJoined
      : null;
  return { blocks, dropped, newlines, alternatives, mtJoined };
}

/**
 * Can this figure's composed SVG ever reach a reader?
 *
 * `publishFigureSvg` refuses `unmapped` when `books/<slug>/media/image-mapping.json` has no
 * entry for the basename — AFTER the money is spent. Organic has no mapping file at all, so
 * without this check every one of its figures would be bought and then refused.
 *
 * 🔴 MINTABILITY IS COMPUTED WITH THE MINTER'S OWN CODE, and that is what makes it more than a
 * tautology. `generate-image-mapping.js` finds source basenames with a `[^>]*` regex, while
 * enumeration uses the quote-aware `TAG_ATTR_SPAN`; a raw `>` inside an attribute value
 * truncates the naive form silently (§C115). Where the two disagree, the figure is enumerated,
 * translated, and then permanently unpublishable — so the disagreement must be a REFUSAL, not
 * a shrug.
 *
 * ⚠️ Conservative on purpose: the minter scans the whole book, this scans the enumerated
 * modules. Over the enumerated set the two scopes coincide, because every basename here came
 * out of one of those files.
 *
 * @returns {{status: 'mapped'|'mintable'|'unmintable', outputName: string|null}}
 */
export function mappingPreflight(basename, { mapped, mintIndex }) {
  const existing = mapped.get(basename);
  if (existing) return { status: 'mapped', outputName: existing.outputName };
  if (!mintIndex.has(basename)) return { status: 'unmintable', outputName: null };
  // Ask the minter, rather than rebuilding `<basename><suffix>.svg` by hand: DEFAULT_SUFFIX is
  // an enforceable value owned by generate-image-mapping.js and pinned against the corpus.
  const outputName = `${basename}${DEFAULT_SUFFIX}.svg`;
  const { entries } = buildMappingEntries([outputName], mintIndex, DEFAULT_SUFFIX);
  if (entries.length !== 1 || entries[0].originalImage !== basename) {
    return { status: 'unmintable', outputName: null };
  }
  return { status: 'mintable', outputName };
}

/**
 * The outcomes whose `image-mapping.json` row is INSPECTED. Not "the outcomes that end as a
 * file in `books/<slug>/media/`", which is what this comment used to say and is false:
 * THIS DRIVER PUBLISHES NOTHING FOR A COPY, WITH ONE EXCEPTION: a `copied-textless` figure that
 * already has a mapping row naming an `.svg` is recomposed from source and published over it
 * (§C159, `isRecomposableTextless`). ⚠️ For every other copy the reader does not necessarily get
 * OpenStax's artwork: an EARLIER run's `_IS.*` file and mapping row, where they exist, keep
 * serving (§C140 ⑦). And `ls books/efnafraedi-2e/media/` is all `*_IS.*` bar its housekeeping
 * files.
 *
 * A copy is still inspected, and that is deliberate: a row whose `outputName` escapes
 * `media/` is a defect in a COMMITTED data file whatever the figure's bucket. What a copy is
 * NOT subject to is the `unmintable` downgrade — see `applyMappingPreflight`.
 *
 * `unresolved` and `unreadable-text` are absent because neither produces anything to publish;
 * `skipped-current` because its artwork is already there.
 */
const PUBLISH_BOUND = new Set(['translated', 'copied-photo', 'copied-textless']);

/**
 * Attach the mapping pre-flight to one figure, and DOWNGRADE it when publication is impossible.
 *
 * 🔴 A FIGURE THAT CAN NEVER BE PUBLISHED IS NOT `translated`. Leaving it in that bucket would
 * report as done a figure no reader can ever see, and — because the run would then be green —
 * the next paid run would buy it again. `failed-publish` is the honest bucket: it keeps the
 * partition summing (a throw would not) and it makes the run not-ok, which is the entire point
 * of doing this check before the money is spent.
 *
 * 🔴 AND IT CHECKS THAT AN ALREADY-`mapped` ENTRY CAN ACTUALLY BE PUBLISHED. Returning `mapped`
 * for any existing row without inspecting its `outputName` left TWO publish refusals landing
 * after the money — the extension check in `processFigureLive` and `publishFigureSvg`'s
 * `unsafe-output-name` — both decidable here, from a value this function already holds.
 *
 * ⚠️ THE TWO CHECKS HAVE DIFFERENT SCOPES, AND CONFLATING THEM MANUFACTURES A FALSE RED.
 * CONTAINMENT applies to every PUBLISH_BOUND outcome: nothing may ever be written outside
 * `media/`, and the rule has ONE owner (`escapesMediaDir`, in the publisher) rather than a copy
 * here. The `.svg` EXTENSION applies only to `translated`, the one outcome whose composer output
 * is an SVG — a `copied-photo` carrying a legitimate `PHOTO1_IS.png` row is healthy, and
 * asserting `.svg` across all of PUBLISH_BOUND flips it to a spurious `failed-publish`
 * (measured).
 *
 * @param {object} rec a per-figure record; MUTATED
 * @param {{mapped: Map, mintIndex: Set, bookDir: string}} ctx
 * @returns {object} the same record
 */
export function applyMappingPreflight(rec, ctx) {
  if (!PUBLISH_BOUND.has(rec.outcome)) return rec;
  rec.mapping = mappingPreflight(rec.basename, ctx);
  if (rec.mapping.status === 'unmintable') {
    // 🔴 A COPY IS NOT FAILED OVER A PUBLISH THAT NEVER HAPPENS. Nothing is composed, minted or
    // published for a `copied-*` without a row — §C159's textless recompose needs an EXISTING
    // `mapped` row and never mints — so "no row, and the minter cannot make one" is the ORDINARY state of a figure
    // nobody publishes (organic has no mapping file at all and every one of its figures reads
    // `mintable`). Downgrading it made `verdict()` FATAL and the chapter exit 1, "needs a
    // human", over work that does not exist. The pre-flight's ANSWER is still recorded above,
    // because it is a fact about the book; it just stops being a failure.
    // ⚠️ THIS IS NOT THE CONTAINMENT CHECK BELOW, WHICH STILL COVERS COPIES. An outputName
    // that escapes media/ is a defect in a committed data file whatever the bucket.
    if (rec.outcome !== 'translated') return rec;
    rec.outcome = 'failed-publish';
    rec.reason =
      `no image-mapping.json entry, and generate-image-mapping.js would not mint one: ` +
      `its own source scan does not see ${rec.basename}. publish-figure-svg.js refuses ` +
      `"unmapped", so this figure is permanently unpublishable.`;
    return rec;
  }
  const { outputName } = rec.mapping;
  if (escapesMediaDir(ctx.bookDir, outputName)) {
    rec.outcome = 'failed-publish';
    rec.reason =
      `the image-mapping.json entry for ${rec.basename} names an outputName that escapes ` +
      `media/: ${JSON.stringify(outputName)}. A published figure is a flat file in the book's ` +
      `media/ directory; nothing may be written outside it — 01-source/ in particular holds ` +
      `the licensed OpenStax copy. publish-figure-svg.js refuses "unsafe-output-name", so this ` +
      `figure is unpublishable until the row is repaired.`;
    return rec;
  }
  // ⚠️ `translated` ONLY. The composer writes an SVG; a copy publishes its own bytes, and
  // `.png` is a correct outputName for one.
  if (rec.outcome === 'translated' && path.extname(outputName) !== '.svg') {
    rec.outcome = 'failed-publish';
    rec.reason =
      `the image-mapping.json entry for ${rec.basename} names ${outputName}, but the composer ` +
      `writes an .svg: publishing would put ${path.extname(outputName) || '(no extension)'} ` +
      `bytes into that filename. Repair the row before this figure is bought.`;
  }
  return rec;
}

/** The default child-process runner. Every stage goes through here so a test can count them. */
function defaultSpawn({ stage, command, argv, cwd, env, timeout }) {
  const result = spawnSync(command, argv, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf-8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  // `signal` rides along so a caller can name a kill (an OOM SIGKILL leaves status null and stderr
  // empty — without it the only trace is "exit null").
  const signal = result.signal || null;
  if (result.error) {
    return { status: null, signal, stdout: '', stderr: `${stage}: ${result.error.message}` };
  }
  return {
    status: result.status,
    signal,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

/** Read a JSON file, or null. Used where absence is a fact the caller must handle, not a crash. */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

/**
 * Resolve every basename to its artwork in ONE spawn.
 *
 * 🔴 A RESOLVER FAILURE ABORTS THE RUN; IT NEVER BECOMES N x `unresolved`. `sources.py` raises
 * on a CONFIGURED-but-unmounted artwork tree precisely so a per-figure `except` cannot swallow
 * it into a skip — with `updates-2e` unmounted every figure silently resolves to its superseded
 * 1st-edition artwork, which is a correct-looking translation of the wrong picture. Catching
 * the failed spawn here and filing everything `unresolved` would rebuild that defect one
 * process up.
 */
function resolveArtwork(spawn, book, names) {
  if (names.length === 0) return new Map();
  const result = spawn({
    stage: 'resolve',
    command: PYTHON,
    argv: [path.join(EXPERIMENT_DIR, 'sources.py'), '--json', book, ...names],
    cwd: EXPERIMENT_DIR,
    env: { FIGTEXT_PYLIBS: path.join(EXPERIMENT_DIR, 'pylibs') },
    timeout: 120_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `sources.py refused to resolve ${book}'s artwork (exit ${result.status}). ` +
        `This is NOT "these figures are missing" — it is the resolver itself failing, and ` +
        `falling back would silently source superseded artwork:\n${result.stderr.trim()}`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (err) {
    throw new Error(`sources.py --json returned something that is not JSON: ${err.message}`);
  }
  return new Map(Object.entries(parsed));
}

/**
 * 🔴 WHICH STRIPPED STEMS MORE THAN ONE ENUMERATED FIGURE WOULD CLAIM.
 *
 * The de-hash fallback assumed the stripped -> delivered map is INJECTIVE. On chemistry ch21 it
 * is not: `CNX_Chem_21_03_RadioDecay-d92b` (a table of PARTICLE types) and
 * `…-e619` (a table of DECAY types) are different pictures, neither resolves directly, and both
 * strip to `CNX_Chem_21_03_RadioDecay`. Both were handed the SAME PDF — the MT bought twice for
 * one picture, and one figure published the other's artwork under its own caption and alt text.
 *
 * 🔴 AND NOTHING DOWNSTREAM COULD SEE IT. `figure-prepare.py` stages the artwork AS the
 * requested basename, so `basenameFromMeta(meta.json) === rec.basename` compares the name with
 * ITSELF whatever picture was staged; `publishFigureSvg`'s `basename-mismatch` reads that same
 * meta.json; `figure-compose.py`'s key-set assertions compare the sidecar against a blocks.json
 * derived from the same wrong artwork. Every stage reports its own success truthfully.
 *
 * ⚠️ AN UNHASHED FIGURE OF THE SAME NAME IS A CLAIMANT TOO. `FOO` enumerated beside `FOO-abcd`
 * means the artwork delivered as `FOO` is `FOO`'s OWN picture, so de-hashing onto it is the same
 * defect with one claimant arriving through the first resolver pass instead of the second.
 *
 * ⚠️ THE INPUT MUST BE THE WHOLE CHAPTER'S BASENAMES, NEVER THE RUN'S SELECTION. `--figure` or
 * `--module` naming only ONE claimant hides the contest inside the run — and that is precisely
 * the invocation that would buy the wrong picture, because there is no second record to compare
 * against. Its caller re-enumerates without `modules` when the run is narrowed.
 *
 * @param {string[]} basenames every figure basename in the chapter
 * @returns {Map<string, string[]>} contested stem -> the basenames claiming it, sorted
 */
export function dehashStemClaims(basenames) {
  const unhashed = new Set(basenames.filter((b) => !HASH_SUFFIX.test(b)));
  const byStem = new Map();
  for (const b of basenames) {
    if (!HASH_SUFFIX.test(b)) continue;
    const stem = b.replace(HASH_SUFFIX, '');
    if (!byStem.has(stem)) byStem.set(stem, new Set());
    byStem.get(stem).add(b);
  }
  const contested = new Map();
  for (const [stem, claimants] of byStem) {
    if (unhashed.has(stem)) claimants.add(stem);
    if (claimants.size > 1) contested.set(stem, [...claimants].sort());
  }
  return contested;
}

/** How many translated blocks a sidecar carries. `null`/malformed counts as zero. */
function sidecarBlockCount(sidecar) {
  if (!sidecar || typeof sidecar.blocks !== 'object' || sidecar.blocks === null) return 0;
  return Object.keys(sidecar.blocks).length;
}

/**
 * The block keys the paid stage was asked to translate — `blocks.json`'s `send:true` entries.
 *
 * ⚠️ READ AS A SET, NOT A MULTISET, AND THAT IS CORRECT ONLY HERE. `figure-compose.py` compares
 * the same keys as MULTISETS because `compose.py` DRAWS a duplicate key twice; this comparison
 * is against `translations-api.json`, whose `blocks` is a JSON OBJECT, so duplicates have
 * already collapsed by construction and a multiset check would report a loss that cannot exist.
 *
 * @returns {string[]|null} null when blocks.json is missing or is not an array
 */
function sendKeysFrom(outDir) {
  const keys = blockKeysFrom(outDir);
  return keys && keys.send;
}

/**
 * The ONE reader of `blocks.json`, so the two questions asked of it cannot drift apart:
 * which keys were offered for translation (`send`) and which keys the figure HAS (`all`).
 * The difference is what tells a key the read layer has DROPPED from one it now holds back —
 * see `applyPartialDriftGuard`, where the two mean opposite things.
 *
 * @returns {{send: string[], all: string[]}|null} null when blocks.json is missing or is not
 *   an array
 */
function blockKeysFrom(outDir) {
  const blocks = readJson(path.join(outDir, 'blocks.json'));
  if (!Array.isArray(blocks)) return null;
  const present = blocks.filter((b) => b);
  return {
    send: present.filter((b) => b.send).map((b) => b.key),
    all: present.map((b) => b.key),
  };
}

/**
 * STEP 8. Compare the keys we PAID FOR against the keys that came BACK, in both directions.
 *
 * 🔴 IT DECIDES THE BUCKET, NEVER THE RECORD. The sidecar has already been written by the time
 * this runs, deliberately — see the module header.
 *
 * `missing` is the money finding: a key that was bought and returned nothing usable ships in
 * English, and nothing downstream can see it. `extra` is the stale-directory finding: a key we
 * never asked for means the payload belongs to another figure or another vintage.
 */
export function verifyTranslatedKeys(expected, blocks) {
  const got = new Set(Object.keys(blocks));
  const want = new Set(expected);
  return {
    missing: [...want].filter((k) => !got.has(k)),
    extra: [...got].filter((k) => !want.has(k)),
  };
}

/** The one construction of the mapping path, so the two readers cannot drift apart. */
function mappingFilePath(bookDir) {
  return path.join(bookDir, 'media', 'image-mapping.json');
}

/**
 * 🔴 THE ONE PLACE A MAPPING PAYLOAD IS JUDGED. Both the run-level pre-flight and the mint call
 * it, so they cannot disagree about what "readable" means — and a third `JSON.parse` here would
 * have been the third representation of the same question.
 *
 * ⚠️ `loadImageBasenameMap` deliberately swallows a parse error into `[]`, and that is right for
 * the RENDERER — one bad file must not kill a chapter. It is wrong for a gate: every figure then
 * reads `mintable`, the pre-flight passes, and `mintMappingEntry` refuses the SAME file one
 * purchase later. Same shape as `readSidecar`'s null (see `applySidecarGuard`).
 *
 * @throws {Error} when the bytes are not a JSON array
 */
function parseMappingOrRefuse(mappingPath, raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `${mappingPath} is not valid JSON (${err.message}); refusing to merge over it. ` +
        `Repair the file — a run that continued would buy this chapter's figures and then be ` +
        `unable to publish a single one of them.`
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      `${mappingPath} is a ${Array.isArray(parsed) ? 'array' : typeof parsed}, not an array; ` +
        `refusing to merge over it. Repair the file — a run that continued would buy this ` +
        `chapter's figures and then be unable to publish a single one of them.`
    );
  }
  return parsed;
}

/**
 * The run-level pre-flight for the mapping file. ABORTS the run rather than bucketing figures,
 * for the reason `resolveArtwork` aborts: this is one broken FILE, not N broken figures, and
 * filing it per-figure would report a chapter-wide fault as a scatter of individual ones.
 *
 * ⚠️ It runs in a DRY RUN too. A dry run over a corrupt mapping printed a report BYTE-IDENTICAL
 * to the healthy case — VERDICT ok — which is the report an operator reads before spending.
 *
 * A MISSING file is fine and stays fine: organic has none, and every one of its figures is
 * legitimately `mintable`.
 */
function assertMappingReadable(bookDir) {
  const mappingPath = mappingFilePath(bookDir);
  let raw;
  try {
    raw = fs.readFileSync(mappingPath, 'utf-8');
  } catch {
    return; // absent: the ordinary state of a book that has published no figure
  }
  parseMappingOrRefuse(mappingPath, raw);
}

/**
 * The run-level pre-flight for the SIDECAR DIRECTORY. Aborts the run, for the reason
 * `assertMappingReadable` aborts: this is one broken PATH shared by every figure in the book,
 * not N broken figures.
 *
 * 🔴 IT IS A MONEY GATE, AND IT IS THE ONE FAULT THAT COSTS A PURCHASE OUTRIGHT. `writeSidecar`
 * is `mkdirSync` + `writeFileSync` + `renameSync`, all unguarded, and it runs IMMEDIATELY after
 * the paid stage returns — deliberately, so the purchase is recorded ahead of everything that
 * can fail after it. If that write cannot succeed, the paid Icelandic exists only in a
 * `mkdtemp` the run then deletes: the money is spent and the translation is gone.
 *
 * ⚠️ AND THE COMMONEST CAUSES ARE CHAPTER-WIDE — the path occupied by a file, EACCES/EROFS on
 * the books volume, ENOSPC — which is exactly why "catch the throw and carry on" is the wrong
 * remedy: measured on the reviewer's own fixture, continuing spends once PER FIGURE into the
 * same broken write and records nothing. Refusing here costs one `mkdir` and 0 ISK.
 *
 * ⚠️ A DRY RUN MUST NOT CREATE THE DIRECTORY TO FIND OUT. The report's first line promises
 * "nothing written under books/", so it checks what it can see instead: the path is not
 * occupied by a non-directory, and whichever of the directory or its parent exists is
 * writable. That is weaker than the live check and it is supposed to be.
 */
function assertSidecarDirWritable(bookDir, dryRun) {
  // Derived from `sidecarPath`, never spelled out: the directory name is that module's to own.
  const dir = path.dirname(sidecarPath(bookDir, 'probe'));
  const refuse = (why) => {
    throw new Error(
      `${dir} is not usable as this book's sidecar directory (${why}). Every purchase is ` +
        `recorded by writing a file there the moment the MT returns, so a run that continued ` +
        `would pay for figures it could not record — the paid Icelandic lives only in a ` +
        `temporary directory the run then deletes. NOTHING WAS SPENT. Repair the path and ` +
        `re-run.`
    );
  };
  let stat = null;
  try {
    stat = fs.statSync(dir);
  } catch {
    stat = null; // absent is the ordinary state of a book that has bought no figure
  }
  if (stat && !stat.isDirectory()) refuse('it exists and is not a directory');
  try {
    if (dryRun) fs.accessSync(stat ? dir : bookDir, fs.constants.W_OK);
    else {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
    }
  } catch (err) {
    refuse(err.message);
  }
}

/**
 * STEP 10a. Add this figure's entry to `books/<slug>/media/image-mapping.json`.
 *
 * 🔴 THE OBVIOUS ALTERNATIVE IS MEASURED CLOSED: "just run generate-image-mapping.js first" is a
 * NO-OP here. It derives entries from files ALREADY IN `media/`, so with nothing published yet
 * it mints zero — it helps only the figures that need no help — and it throws outright on a book
 * with no `media/` directory at all.
 *
 * ⚠️ IT REFUSES OVER AN UNPARSABLE MAPPING rather than replacing it. Overwriting would silently
 * discard whatever legacy entries the file held, and `mergeMapping` keys on `originalImage`, so
 * a file it cannot read is a file it must not merge into.
 *
 * ⚠️ tmp + rename, like `writeSidecar`: this file is read by `cnxml-inject` on every render, and
 * a crash mid-write would leave half a JSON array in the reader's path.
 *
 * @returns {{mappingPath: string, previous: string|null}} `previous` is the exact bytes that
 *   were there (null when the file did not exist), which is what a rollback needs.
 */
function mintMappingEntry(bookDir, basename, outputName) {
  const mappingPath = mappingFilePath(bookDir);
  let previous = null;
  try {
    previous = fs.readFileSync(mappingPath, 'utf-8');
  } catch {
    previous = null;
  }
  // Re-read and re-checked here rather than trusting the pre-flight's earlier verdict: the file
  // is committed and two writers touch it, so the bytes may have moved since the run started.
  const existing = previous === null ? [] : parseMappingOrRefuse(mappingPath, previous);
  const fresh = [{ originalImage: basename, outputName, extension: path.extname(outputName) }];

  // 🔴 `mergeMapping` KEYS ON `originalImage`, SO EVERY ROW WITHOUT ONE COLLAPSES ONTO
  // `undefined` AND ALL BUT THE LAST IS LOST. This is not hypothetical: measured 2026-09-07,
  // `books/liffraedi-2e/media/image-mapping.json` holds 34 rows and ALL 34 lack the field —
  // it is the docx-import route, keyed on `figureId`, which `cnxml-inject`'s legacy
  // `resolveTranslatedImage` still consumes. Handing that file to `mergeMapping` whole returns
  // ONE row. So the rows it cannot key are held out, and every row is re-emitted in its
  // ORIGINAL POSITION — a reordered mapping is diff churn on a committed data file.
  const keyed = existing.filter((e) => e && e.originalImage);
  const mergedKeyed = new Map(mergeMapping(keyed, fresh).map((e) => [e.originalImage, e]));
  const merged = [];
  const emitted = new Set();
  for (const entry of existing) {
    if (!entry || !entry.originalImage) {
      merged.push(entry);
      continue;
    }
    if (emitted.has(entry.originalImage)) continue; // mergeMapping dedupes; match it
    emitted.add(entry.originalImage);
    merged.push(mergedKeyed.get(entry.originalImage));
  }
  for (const entry of mergedKeyed.values()) {
    if (emitted.has(entry.originalImage)) continue;
    emitted.add(entry.originalImage);
    merged.push(entry);
  }

  fs.mkdirSync(path.dirname(mappingPath), { recursive: true });
  const tmp = `${mappingPath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmp, mappingPath);
  return { mappingPath, previous };
}

/**
 * Undo a mint whose publish then failed.
 *
 * 🔴 A DANGLING MAPPING ENTRY IS A READER-VISIBLE BROKEN IMAGE, NOT A HARMLESS LEFTOVER.
 * `cnxml-inject.js`'s `applyImageBasenameSwaps` rewrites `<image src>` on a basename match and
 * NEVER checks that the target exists, so an entry pointing at a file the publish did not write
 * puts a 404 on the page at the next render.
 */
function restoreMapping(minted) {
  if (!minted) return;
  if (minted.previous === null) fs.rmSync(minted.mappingPath, { force: true });
  else fs.writeFileSync(minted.mappingPath, minted.previous, 'utf-8');
}

/**
 * The classification outcomes a figure can land in while a PAID sidecar already exists for it.
 * `unresolved` is deliberately absent: a missing artwork is a hole in the delivery (R9, named
 * and non-fatal), not a composition problem, and re-labelling it would hide the one number in
 * the pipeline that looks at the delivery at all.
 */
const DRIFTABLE = new Set(['copied-photo', 'copied-textless', 'unreadable-text']);

/**
 * 🔴 THE READ LAYER MOVED UNDER A FIGURE WE HAVE ALREADY PAID FOR — REFUSE, DO NOT RECOMPOSE.
 *
 * The sidecar says this figure has text; prepare now finds none. `figure-compose.py` CANNOT see
 * it: with an empty `blocks.json` both of its multiset assertions compare `[]` against `[]` and
 * pass, and it would happily publish the artwork with its text STRIPPED and nothing drawn back —
 * a figure whose labels have been deleted, reported as a success.
 *
 * ⚠️ It fires in a DRY RUN too, on purpose. A dry run exists to surface exactly this before any
 * money moves, and the reason string says plainly that compose was never spawned.
 */
/**
 * STEP 8b — §C140 ⑩'s SOFT-MASK RING GATE, between prepare and compose ([USER] ruling Q2,
 * 2026-09-15).
 *
 * `pdftocairo -svg` rasterises a PDF soft mask over the WHOLE-NUMBER extents of the clip it is
 * painted under and fills that surface with the mask's `/BC` backdrop, so an outer row or column
 * the clip only partly covers keeps the backdrop. The browser upsamples it bilinearly and the
 * reader sees a 1–2 px light outline of the masked form's BBox that is in neither the source nor
 * `pdftocairo -png`. Full account: `experiments/figure-text-translation/figrings.py`.
 *
 * 🔴 THE BYTE SIGNATURE IS NOT THE DEFECT, WHICH IS THE ONLY REASON THIS IS A STEP AND NOT A
 * ONE-LINE PASS INSIDE PREPARE. Measured over all 691 composed SVGs on 2026-09-15, before brain's heal
 * was committed: 9 masks carry the signature, in 2 figures, and exactly ONE ring is visible. The
 * driver still sees all 9, because it gates the artwork prepare re-derives from the source PDF. Healing the other 8 destroys real picture content
 * (`evidence/2026-09-13-t23/reports/exo-spike.md` §7). So the decision is interventional and is
 * made on a RENDER: heal a side only when healing it demonstrably removes a light line.
 *
 * ⚠️ THE CENSUS GATES THE COST. It is a pure read of the SVG, no browser, ~5 ms, and on 689 of 691
 * figures it returns nothing and this step spawns NOTHING further. Only a figure that carries a
 * candidate pays for two Chromium renders.
 *
 * 🔴 FAIL-CLOSED TOWARDS NOT HEALING. Every failure here — no renderer, a render that times out, a
 * malformed report — leaves `artwork.svg` byte-identical and records a warning. A figure is never
 * blocked by this step and artwork is never rewritten on a guess: the damage a wrong heal does is
 * silent and reader-visible, while a skipped heal is one outline somebody can still see.
 *
 * 🔴 §C140 ㊼ — BUT A GATE THAT COULD NOT RUN MUST NOT LEAVE THE RUN GREEN. Not blocking the FIGURE
 * is right; letting the RUN say `VERDICT ok` is not. Every such failure also sets
 * `rec.ringGateFailed`, and `verdict()` turns any figure carrying it into a fatal reason, so the run
 * says a human must look. Measured cases of the silent green: 2026-09-15, a `pylibs/` without
 * numpy shipped brain's visible ring unhealed under `VERDICT ok`; and until §C140 ㊸ (2026-10-02)
 * the census on Econfig could not finish, so a recompose would have spent this step's 600 s timeout
 * and gone on with its gate unrun. A candidate the gate DECLINES is a decision, not a failure, and
 * stays a warning; so does a dry run's candidate list.
 *
 * @param {object} rec the figure record; `rec.rings`, `rec.ringWarnings` and, when the gate could
 *   not run to a decision, `rec.ringGateFailed` are written
 * @param {string} outDir this figure's prepared directory
 */
export function applyRingGate(rec, outDir, { spawn, dryRun = false, existsSync = fs.existsSync }) {
  const artwork = path.join(outDir, 'artwork.svg');
  // Nothing to gate: a raster-sourced figure has no cairo artwork at all.
  if (!existsSync(artwork)) return rec;

  // ⚠️ ITS OWN CHANNEL, NOT `rec.warnings`. That list is `figure-prepare.py`'s, and the summary
  // prints it under the producer's name as "its own !! lines" — folding a driver-side warning in
  // there attributes it to a tool that never emitted it.
  const warn = (msg) => {
    rec.ringWarnings = rec.ringWarnings || [];
    rec.ringWarnings.push(msg);
  };
  // §C140 ㊼ — the gate could not reach a decision: a warning AND a mark the verdict reads.
  const fail = (msg) => {
    warn(msg);
    rec.ringGateFailed = true;
  };
  // 🔴 EVERY FAILURE BELOW CARRIES THE CHILD'S OWN CAUSE. Fail-closed means the run goes on and
  // exits 0, so this warning is the only place the cause can surface: on 2026-09-15 a `pylibs/`
  // without numpy printed "could not build the counterfactual heal (exit 1)" and shipped the ring
  // unhealed, with the ModuleNotFoundError discarded.
  // ⚠️ HEAD AND TAIL, NOT A TAIL. Python prints its exception LAST; Node prints an uncaught error's
  // message FIRST and then a stack and a `Node.js vNN` footer — a bare tail keeps one and loses
  // the other. Stack frames, the footer, the run_main preamble, carets and box drawing are dropped
  // first, and the rest is folded onto ONE line, because `summarise` prints one line per warning.
  const oneLine = (text) => {
    const kept = text
      .split(/\r?\n/)
      .map((l) =>
        l
          .replace(/[╔╗╚╝║═]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter(
        (l) =>
          l &&
          !/^at\s/.test(l) &&
          !/^Node\.js v\d/.test(l) &&
          !/^node:internal\//.test(l) &&
          !/^triggerUncaughtException\($/.test(l) &&
          !/^[~^]+$/.test(l) &&
          !/^[{}]$/.test(l)
      )
      .join(' ⏎ ');
    return kept.length <= 400 ? kept : `${kept.slice(0, 200)} … ${kept.slice(-190)}`;
  };
  const cause = (...results) => {
    const parts = [];
    for (const r of results) {
      if (!r || r.status === 0) continue;
      const bits = [];
      if (r.signal) bits.push(`killed by ${r.signal}`);
      if (r.stderr && r.stderr.trim()) bits.push(oneLine(r.stderr));
      const said = bits.join(': ');
      if (said && !parts.includes(said)) parts.push(said);
    }
    return parts.length ? ` — ${parts.join(' | ')}` : '';
  };
  const runPy = (argv) =>
    spawn({
      stage: 'ring-gate',
      command: PYTHON,
      argv: [path.join(EXPERIMENT_DIR, 'figure-rings.py'), ...argv],
      cwd: EXPERIMENT_DIR,
      env: { FIGTEXT_PYLIBS: path.join(EXPERIMENT_DIR, 'pylibs') },
      timeout: 600_000,
    });

  const censused = runPy(['census', artwork, '--json']);
  let census;
  try {
    census = JSON.parse(censused.stdout)[0];
  } catch {
    fail(
      `census did not return JSON (exit ${censused.status}); artwork left untouched${cause(censused)}`
    );
    return rec;
  }
  const candidates = (census && census.candidates) || [];
  rec.rings = { candidates: candidates.length, approved: [], refused: [] };
  if (candidates.length === 0) return rec;

  // A dry run reports the exposure and stops. The census is what makes a candidate visible
  // before any money moves; the renders are not free and decide nothing a dry run acts on.
  if (dryRun) {
    warn(
      `${candidates.length} soft-mask ring candidate(s) — ` +
        `${candidates.map((c) => c.mask).join(', ')}; not gated in a dry run`
    );
    return rec;
  }

  const vb = census.viewBox || [0, 0, 0, 0];
  if (!(vb[2] > 0 && vb[3] > 0)) {
    fail('artwork has no usable viewBox, so a render cannot be mapped to it; left untouched');
    return rec;
  }
  const scale = RING_RENDER_DPI / 72;
  const w = Math.round(vb[2] * scale);
  const h = vb[3] * scale;

  const counterfactual = path.join(outDir, 'artwork.ring-all.svg');
  const healedAll = runPy(['heal', artwork, '--out', counterfactual, '--approve-all']);
  if (healedAll.status !== 0 || !existsSync(counterfactual)) {
    fail(
      `could not build the counterfactual heal (exit ${healedAll.status}); left untouched${cause(healedAll)}`
    );
    return rec;
  }

  const render = (src, dst) =>
    spawn({
      stage: 'ring-render',
      command: process.execPath,
      argv: [path.join(EXPERIMENT_DIR, 'render-check.mjs'), src, dst, String(w), String(h), '1'],
      cwd: EXPERIMENT_DIR,
      env: {},
      timeout: 600_000,
    });
  const before = path.join(outDir, 'ring-before.png');
  const after = path.join(outDir, 'ring-after.png');
  const rb = render(artwork, before);
  const ra = render(counterfactual, after);
  if (rb.status !== 0 || ra.status !== 0 || !existsSync(before) || !existsSync(after)) {
    fail(
      `could not render the artwork (before ${rb.status}, after ${ra.status}), so ` +
        `${candidates.length} ring candidate(s) were NOT judged; artwork left untouched${cause(rb, ra)}`
    );
    return rec;
  }

  const reportPath = path.join(outDir, 'ring-gate.json');
  const gated = runPy([
    'gate',
    artwork,
    '--before',
    before,
    '--after',
    after,
    '--report',
    reportPath,
  ]);
  const report = readJson(reportPath);
  if (gated.status !== 0 || !report) {
    fail(
      `the gate produced no verdict (exit ${gated.status}); artwork left untouched${cause(gated)}`
    );
    return rec;
  }
  const approved = report.approved || [];
  rec.rings.approved = approved;
  rec.rings.refused = candidates.map((c) => c.mask).filter((m) => !approved.includes(m));

  // Q4 — a refused candidate is NAMED, never silent. It is the thing a later poppler change
  // turns into a regression, and the byte detector still firing on it is the signal that this
  // whole step is still looking at the shape it was built for.
  if (rec.rings.refused.length) {
    warn(
      `${rec.rings.refused.length} soft-mask ring candidate(s) carry the byte signature but no ` +
        `visible ring, so they were NOT healed: ${rec.rings.refused.join(', ')}`
    );
  }
  if (approved.length === 0) return rec;

  const healedPath = path.join(outDir, 'artwork.ring-healed.svg');
  const healed = runPy(['heal', artwork, '--out', healedPath, '--gate-report', reportPath]);
  if (healed.status !== 0 || !existsSync(healedPath)) {
    fail(`the gated heal failed (exit ${healed.status}); artwork left untouched${cause(healed)}`);
    rec.rings.approved = [];
    return rec;
  }
  // Replace in place only once the healed bytes exist, so a failure anywhere above cannot leave
  // a half-written artwork for compose to draw on.
  fs.renameSync(healedPath, artwork);
  return rec;
}

export function applyDriftGuard(rec) {
  if (!DRIFTABLE.has(rec.outcome) || sidecarBlockCount(rec.sidecar) === 0) return rec;
  // Captured BEFORE the overwrite: it is the whole diagnosis. Reading `rec.outcome` after the
  // assignment reports `failed-compose` back to itself and loses which bucket the figure had
  // actually drifted into — `copied-photo`, `copied-textless` and `unreadable-text` each mean
  // something different about what went wrong upstream.
  const classified = rec.outcome;
  rec.outcome = 'failed-compose';
  rec.reason =
    `a sidecar with ${sidecarBlockCount(rec.sidecar)} translated block(s) exists, but the read ` +
    `layer now finds no sendable text in this figure (classified ${classified}). ` +
    `Composing would publish the artwork with its labels stripped and nothing drawn back, and ` +
    `figure-compose.py cannot detect that — its key-set assertions compare [] against []. ` +
    `Compose was NOT run. Re-check the artwork edition, or delete the sidecar to start over.`;
  return rec;
}

/**
 * 🔴 THE READ LAYER MOVED UNDER A FIGURE WE HAVE ALREADY PAID FOR — *PARTIALLY*. REFUSE.
 *
 * `applyDriftGuard` above covers TOTAL loss only: it fires for DRIFTABLE outcomes, i.e. only
 * where the classifier saw `sendable === 0`. A partial loss keeps `sendable > 0` and the
 * outcome `translated`, so that guard is silent — and `figure-compose.py` cannot see it
 * either. Its two multiset assertions compare `blocks.json` against ITSELF and against
 * `report.missing`; a sidecar key `blocks.json` no longer declares is in neither side of
 * either comparison.
 *
 * 🔴 THE CONSEQUENCE IS AN ERASED LABEL, NOT AN ENGLISH ONE. `strip-text.py` removes every
 * BT..ET object from the artwork with pikepdf while the block set comes from a different
 * reader (pdfplumber, via `extract.py`), so a label whose key has gone is stripped and NEVER
 * DRAWN BACK. Measured on a real drift built from the live CNX_Chem_05_02_FoodLabel directory
 * (one block's runs dropped, `blocks.json` re-derived with the real figtext/blockkey rules):
 * compose exited 0, the driver published, the sentinel count in the published SVG went 28 ->
 * 27 with the dropped key's sentinel absent and NO English fallback, `VERDICT ok`,
 * `composedHash` stamped — and the figure is `skipped-current` for ever after.
 *
 * ⚠️ ONLY `extra` NEEDS A NEW GATE. `missing` — a key `blocks.json` declares that the sidecar
 * does not carry — is the direction `figure-compose.py` already refuses, loudly and by name.
 *
 * ⚠️ IT RUNS IN A DRY RUN TOO, like the guard above: the free report is what an operator reads
 * before committing to a chapter, and a dry run calling a figure `translated` that the live
 * run refuses is the dry/live disagreement this driver keeps closing.
 *
 * @param {object} rec MUTATED
 * @param {string} outDir this figure's prepared directory
 * @returns {object} the same record
 */
export function applyPartialDriftGuard(rec, outDir) {
  if (rec.outcome !== 'translated' || !rec.sidecar) return rec;
  const keys = blockKeysFrom(outDir);
  if (keys === null) {
    rec.outcome = 'failed-compose';
    rec.reason =
      `a sidecar exists for this figure but figure-prepare.py wrote no readable blocks.json ` +
      `in ${outDir}, so there is no key set to check the paid translations against. Compose ` +
      `was NOT run: it would draw from the sidecar and nothing could tell which labels the ` +
      `read layer has stopped offering.`;
    return rec;
  }
  const { extra } = verifyTranslatedKeys(keys.send, (rec.sidecar && rec.sidecar.blocks) || {});
  if (!extra.length) return rec;

  // Two different facts, and the operator's next move differs. A key that is GONE from
  // blocks.json altogether is the silent erasure above; a key still there but now `send:false`
  // is refused by figure-compose.py anyway — this just says which, before a composer spawn.
  //
  // 🔴 AND THE TWO REMEDIES DIFFER, WHICH IS WHY THE ADVICE IS NOT IN THE SHARED TAIL. For a
  // HELD-BACK key the sidecar is salvageable: dropping exactly those keys leaves every other
  // translation in place, re-buys nothing, and the figure composes and publishes (measured end
  // to end — the composer accepts a driver-minted sidecar carrying only the current send:true
  // keys; `test_figure_compose.py` case 10). For a GONE key it is not: the block is no longer
  // in blocks.json at all, so `strip-text.py` erases that label whatever the sidecar says, and
  // the repair is upstream — the artwork edition or the extraction.
  // ⚠️ THE SALVAGE IS NOT FREE, AND SAYING SO IS THE POINT. A HAND prune changes the blocks
  // and NOT the stored `renderHash`, which is computed over them. Measured, four runs deep on
  // an approved sidecar: run 2 composes and publishes, and `isStale` is STILL true afterwards
  // (`composedHash` is stamped from the stale `renderHash`, so it agrees with a value neither
  // side recomputed) — runs 3 and 4 recompose and republish again, `translated`, VERDICT ok,
  // for ever. That is editorial/F5's loop, reached this time by an operator's text editor
  // rather than by a COMPOSER_VERSION bump. Meanwhile `state` stays 'approved' on disk while
  // `editorialState` and `effectiveState` both read 'mt-preview'.
  // ▶ BOTH END ON ONE ACTION, which is why the message names it: the review service is the
  // ONLY writer that recomputes `renderHash` (`figureReviewService.js`, from the current
  // blocks), so a head editor re-approving the figure ends the loop AND restores the ruling.
  // Telling an operator the prune is free would be a wrong remedy — worse than the
  // destructive one it replaces — and so would telling them only half of what it costs.
  const declared = new Set(keys.all);
  const gone = extra.filter((k) => !declared.has(k));
  const heldBack = extra.filter((k) => declared.has(k));
  const parts = [];
  if (gone.length) {
    parts.push(
      `${gone.length} key(s) this sidecar was bought for are no longer in blocks.json AT ALL ` +
        `(${gone.join(', ')}). strip-text.py removes every glyph from the artwork, so ` +
        `composing would publish those labels ERASED rather than in English, and ` +
        `figure-compose.py cannot detect it — its key-set assertions never look at a key that ` +
        `is on neither side.`
    );
  }
  if (heldBack.length) {
    parts.push(
      `${heldBack.length} key(s) are still in blocks.json but the read layer now holds them ` +
        `back as send:false (${heldBack.join(', ')}). figure-compose.py refuses that too, but ` +
        `only after a composer spawn; refusing here saves the spawn. REMOVING EXACTLY THOSE ` +
        `KEY(S) FROM THE SIDECAR is the non-destructive repair: every other translation stays, ` +
        `nothing is re-bought, and the next run composes and publishes. Editing the file by ` +
        `hand does not move its stored renderHash, which is computed over the blocks, so ` +
        `until a head editor re-approves the figure in the review UI — the only writer that ` +
        `recomputes renderHash — it reads mt-preview and every later run recomposes and ` +
        `republishes it (0 ISK, identical bytes). That one approval ends both.`
    );
  }
  rec.outcome = 'failed-compose';
  rec.reason =
    `the sidecar and this figure's CURRENT read layer disagree about which blocks exist. ` +
    `${parts.join(' ')} Compose was NOT run. Block keys are content-addressed, so a ` +
    `re-extraction, a read-layer change or a different artwork edition MOVES them — re-check ` +
    `the artwork edition first. Deleting the sidecar is what makes the figure buyable again, ` +
    `and it destroys any editorial ruling the file carries.`;
  return rec;
}

/**
 * 🔴 A SIDECAR THAT EXISTS AND CANNOT BE READ IS NOT "NO SIDECAR" — REFUSE, NEVER RE-BUY.
 *
 * `readSidecar` answers `null` for BOTH "the file is absent" and "the file is present and
 * malformed", and its own comment gives the RENDERER's reason for that: one bad file must not
 * kill a whole chapter's render. The spend gate one function down reads that single value, so
 * a git-conflicted, truncated or hand-mangled sidecar was indistinguishable from a figure
 * nobody has ever bought — it was sent to the paid MT, and step 7's `writeSidecar` then
 * overwrote it, destroying a head editor's approved Icelandic and the `state` key, with a
 * green verdict and no bucket.
 *
 * ⚠️ THIS IS CLAUDE.md §C14 ③'s CLASS, NOT A ONE-OFF: a gate keyed on one representation of
 * "nothing", walked past by another representation of "nothing". There it was four bytes of
 * `null` in `glossary-unified.json`, which parsed, so `kind` was not `'absent'` while the
 * payload was the exact sentinel for "no previous producer", and all three gates stood down.
 * Expect the shape wherever a reader collapses "missing" and "broken" into one falsy value.
 *
 * ▶ `publishFigureSvg` already gets this right — it refuses `no-sidecar` with "missing OR
 * malformed" — but it runs AFTER the money and AFTER the overwrite, so it can never see the
 * file the driver destroyed.
 *
 * The check is `existsSync` on the path `readSidecar` just failed on: it costs one stat, it
 * runs before anything is resolved or prepared, and it cannot be reached by `--force` (which
 * suppresses only the skipped-current skip) or by `--dry-run`.
 *
 * ⚠️ `exists` IS INJECTABLE, AND THAT IS A TEST-SEAM FIX, NOT A WEAKENING. This check and
 * `readSidecar` answer two halves of ONE question, and only one of them was stubbable — so a
 * test could inject "this figure has no sidecar" while the real file sat on disk and this
 * `existsSync` correctly fired. It went unnoticed until the FIRST REAL PURCHASE in the project
 * (2026-09-12, CNX_Chem_04_03_flowchart) put one sidecar in `books/`, which turned 7 tests red
 * on `main` at once. ▶ The driver was right and the tests were coupled to what had been bought;
 * a suite that breaks the moment the pipeline is used for real is measuring the wrong thing.
 * Injecting both halves together is what keeps them consistent.
 *
 * @param {object} rec MUTATED
 * @param {string} bookDir
 * @param {(path: string) => boolean} [exists] defaults to the real filesystem
 * @returns {object} the same record
 */
export function applySidecarGuard(rec, bookDir, exists = fs.existsSync) {
  if (rec.sidecar) return rec;
  const file = sidecarPath(bookDir, rec.basename);
  if (!exists(file)) return rec; // genuinely absent: the ordinary, spendable state
  rec.sidecarUnreadable = true;
  rec.outcome = 'failed-sidecar';
  rec.reason =
    `${file} EXISTS and could not be read as a sidecar object (malformed JSON, a git merge ` +
    `conflict, a truncated write, or a top-level array). That is NOT "no sidecar": this ` +
    `figure may already carry an editor's approved Icelandic, so it was neither sent to the ` +
    `MT nor overwritten. Repair or delete the file by hand — deleting it is what makes the ` +
    `figure spendable again.`;
  return rec;
}

/**
 * The composer's NOTE lists, in the order the verdict and the report print them (§C140):
 * `unformatted` formula formatting a translated label could not carry (②), `overflow` words drawn
 * at the floor that overhang their space (③, R5), `localized` English-kept numbers drawn with a
 * decimal comma (⑨), `containerErrors` blocks whose container detection failed (③), `held`
 * labels drawn from `heldBlockValues`, [USER]'s values (㊾ D5(a)), each `{key, block, changed}`
 * in draw order WITH multiplicity; and the '6' report keys (G8): `relaid` labels laid out on the
 * source's own row breaks (M1, `rule: 'source-breaks'`, with `shrunkFromPt`) or rows (M3,
 * `rule: 'source-rows'`), `belowSource` labels drawn below their source size (R-16), and
 * `anchorExcluded` labels laid out without M1's cuts by `anchorExclusions` (R-20), and `sourceAligned`
 * labels laid out in a box with the source's alignment by `sourceAlignedBoxes` (R-5c2), and `placed`
 * labels drawn line for line where `labelPlacements` says (㉓).
 * `figure-compose.py` copies them out of compose-report.json into compose.json.
 *
 * 🔴 EXPORTED SO A TEST CAN HOLD IT AGAINST `figure-compose.py`'s `COMPOSE_NOTES` tuple: two
 * copies of one list, and a list the wrapper copies but this driver does not name is a list
 * nobody sees. `heldErrors` is deliberately in NEITHER: a refused value is fatal at the
 * wrapper's verify, so it reaches this driver as `failed-compose`, never as a note.
 */
export const COMPOSE_NOTE_LISTS = [
  'unformatted',
  'overflow',
  'localized',
  'containerErrors',
  'held',
  'relaid',
  'belowSource',
  'anchorExcluded',
  'sourceAligned',
  'placed',
];

/**
 * compose.json's note lists, each an array. ⚠️ AN ABSENT LIST IS AN EMPTY ONE, NEVER A REFUSAL:
 * a compose.json written before §C140 carries only `outputPath`, and every list is a NOTE — the
 * figure is drawn either way, so nothing here may fail a compose `figure-compose.py` accepted.
 *
 * @param {object} composeVerdict the parsed compose.json of a successful compose
 * @returns {{unformatted: object[], overflow: object[], localized: string[],
 *   containerErrors: object[], held: {key: string, block: number, changed: number[]}[],
 *   relaid: {key: string, block: number, rule: string, sizePt: number}[],
 *   belowSource: {key: string, block: number, sizePt: number, sourcePt: number}[],
 *   anchorExcluded: {key: string, block: number, changed: boolean}[],
 *   sourceAligned: {key: string, block: number}[],
 *   placed: {key: string, block: number, lines: number, sizePt: number}[]}}
 */
function composeNotesFrom(composeVerdict) {
  return Object.fromEntries(
    COMPOSE_NOTE_LISTS.map((k) => [k, Array.isArray(composeVerdict[k]) ? composeVerdict[k] : []])
  );
}

/**
 * The figures whose compose reported something on `list`. 🔴 `translated` ONLY — the same stance
 * as the undecoded NOTE: a figure whose publish then failed shipped nothing and already carries
 * its own fatal reason. The verdict's count and the report's section both come from here, so the
 * number in the NOTE is the number of figures the report names.
 *
 * @param {object[]} figures run records
 * @param {string} list one of COMPOSE_NOTE_LISTS
 */
function figuresWithComposeNote(figures, list) {
  return figures.filter(
    (f) => f.outcome === 'translated' && f.composeNotes && f.composeNotes[list].length > 0
  );
}

/**
 * §C140 ㊾ D5(a) — the figures that drew labels from `heldBlockValues` ([USER]'s values) and
 * shipped them. 🔴 NOT `figuresWithComposeNote(figures, 'held')`: that keeps `translated` only
 * (the ㊹ shape), and two of the ruled figures — HNO2_img and OxStNonmts — are TEXTLESS, so their
 * held labels reach readers through `recomposeTextless` while the record stays `copied-textless`.
 * Only a PUBLISHED one counts, for the same reason a failed publish counts nothing above: it
 * shipped nothing. The verdict's NOTE and the report's section both come from here.
 *
 * @param {object[]} figures run records
 * @returns {object[]}
 */
function figuresWithHeldValues(figures) {
  return figures.filter(
    (f) =>
      (f.outcome === 'translated' || (f.outcome === 'copied-textless' && f.published)) &&
      f.composeNotes &&
      f.composeNotes.held.length > 0
  );
}

/**
 * §C140 '6' R-15a (G8) — the figures that SHIPPED a picture composed from artwork their
 * `artworkEdits` entry edited ([USER]'s edits; `figure-prepare.py` records them in prepare.json,
 * copied onto `rec.artworkEdits`). `held`'s stance exactly: `translated`, or a PUBLISHED
 * `copied-textless` recompose, and only once composed — so a dry run, which composes nothing,
 * names none although the record carries the edits. The verdict's NOTE and the report's section
 * both come from here.
 *
 * @param {object[]} figures run records
 * @returns {object[]}
 */
function figuresWithArtworkEdits(figures) {
  return figures.filter(
    (f) =>
      (f.outcome === 'translated' || (f.outcome === 'copied-textless' && f.published)) &&
      f.composeNotes &&
      Array.isArray(f.artworkEdits) &&
      f.artworkEdits.length > 0
  );
}

/**
 * STEP 9 — spawn the composer and read its verdict. Returns the composed SVG's path, or null
 * after bucketing the figure `failed-compose`. Records the composer's notes on success.
 *
 * ⚠️ THE VERDICT IS compose.json, NEVER THE EXIT CODE ALONE — `compose.py` keeps the English
 * for any key it cannot match and exits 0. The wrapper REMOVES translated.svg on any refusal,
 * so the file's presence means exit 0; reading the file is still what decides.
 *
 * @param {object} rec MUTATED
 * @param {{spawn:Function, outDir:string, translationsPath:string}} ctx
 * @returns {string|null}
 */
function composeFigure(rec, { spawn, outDir, translationsPath }) {
  const composed = spawn({
    stage: 'compose',
    command: PYTHON,
    argv: [
      path.join(EXPERIMENT_DIR, 'figure-compose.py'),
      '--out',
      outDir,
      '--translations',
      translationsPath,
    ],
    cwd: EXPERIMENT_DIR,
    env: { FIGTEXT_PYLIBS: path.join(EXPERIMENT_DIR, 'pylibs') },
    timeout: 900_000,
  });
  const composeVerdict = readJson(path.join(outDir, 'compose.json'));
  if (
    composed.status !== 0 ||
    !composeVerdict ||
    composeVerdict.error ||
    !composeVerdict.outputPath
  ) {
    rec.outcome = 'failed-compose';
    rec.reason =
      (composeVerdict && composeVerdict.error) ||
      composed.stderr.trim().slice(-400) ||
      `figure-compose.py exited ${composed.status} and wrote no verdict`;
    return null;
  }
  rec.composeNotes = composeNotesFrom(composeVerdict);
  return composeVerdict.outputPath;
}

/**
 * §C159 — is this a textless figure the driver recomposes? ([USER] ruling 2026-09-19.)
 *
 * A `copied-textless` figure has no block worth buying: every label it has is kept verbatim
 * (element symbols, numbers), or it has none. The ruling is that such a figure is composed from
 * its SOURCE artwork like a translated one — its verbatim labels drawn by the composer — and
 * published over whatever `_IS.svg` readers had, spending 0 ISK. The trigger was 32 figures in
 * chemistry ch03–ch06 served Claude Cowork-era artwork no pipeline had produced, one of which
 * (Econfig) carried a visible smudge.
 *
 * 🔴 ONLY A FIGURE THAT ALREADY HAS A MAPPING ROW NAMING AN `.svg`. That is the figure whose
 * reader-facing picture is a composed copy today, which is what the ruling replaces. A textless
 * figure with NO row serves the OpenStax artwork itself, and recomposing it would mint a row and
 * change a reader's picture that nothing is wrong with — a wider change the ruling did not ask
 * for. A row naming another format (`.png`) is a deliberate non-SVG publication, and the
 * composer writes only SVG.
 *
 * 🔴 AND ONLY A PURE VECTOR — `imageXObjects === 0`. "The read layer found no sendable text" is
 * NOT "the figure has no text" when the figure embeds a RASTER: text drawn inside a bitmap is
 * invisible to it, the figure lands in `copied-textless`, and a recompose publishes that raster's
 * ENGLISH over whatever translated copy readers had. Measured 2026-09-19 on the first live run:
 * `CNX_Chem_03_01_ibuprofenmass_img` (chars 0, images 3) carried its whole table — "Element",
 * "Average atomic mass (amu)", "Molecular mass" — in a raster, and replaced a Cowork copy whose
 * table was in Icelandic with decimal commas. It was the only one of 32 with an image, and the
 * only one that regressed; the 3-panel check caught it, no count could have.
 *
 * @param {object} rec a classified per-figure record
 * @returns {boolean}
 */
export function isRecomposableTextless(rec) {
  return (
    rec.outcome === 'copied-textless' &&
    rec.imageXObjects === 0 &&
    Boolean(rec.mapping) &&
    rec.mapping.status === 'mapped' &&
    path.extname(rec.mapping.outputName || '') === '.svg'
  );
}

/**
 * §C159 — compose a textless figure from an EMPTY translation set and publish it, live.
 *
 * `figure-compose.py` then keeps every block in its source text, and its own key-set check is
 * exactly right for this figure: every block is `send:false`, so "kept verbatim" must equal
 * "every block". A textless figure whose read layer finds a sendable block is `translated`, not
 * this, so nothing here can ship English that should have been bought.
 *
 * 🔴 NO SIDECAR IS WRITTEN — see `publishTextlessSvg`, which refuses a figure that has one. A
 * sidecar would badge the reader's figure "unreviewed" and queue it for editors with nothing to
 * review. With no stamp, nothing marks the figure current, so it is recomposed on every run;
 * that is cheap (it is prepared on every run anyway) and churn-free (the compose is
 * byte-deterministic). A failure leaves the earlier copy serving and fails the run, because the
 * reader then has artwork this ruling says to replace.
 *
 * @param {object} rec MUTATED — gains `published`, or becomes failed-compose / failed-publish
 * @param {{spawn:Function, publishTextless:Function, bookDir:string, outDir:string}} ctx
 */
function recomposeTextless(rec, { spawn, publishTextless, bookDir, outDir }) {
  const emptySet = path.join(outDir, 'textless-translations.json');
  fs.writeFileSync(emptySet, `${JSON.stringify({ blocks: {} })}\n`);
  const svgPath = composeFigure(rec, { spawn, outDir, translationsPath: emptySet });
  if (!svgPath) return;
  let result;
  try {
    result = publishTextless({
      bookDir,
      basename: rec.basename,
      svgPath,
      metaPath: path.join(outDir, 'meta.json'),
    });
  } catch (err) {
    rec.outcome = 'failed-publish';
    rec.reason = `publishTextlessSvg THREW: ${err && err.message}`;
    return;
  }
  if (!result || !result.ok) {
    rec.outcome = 'failed-publish';
    rec.reason = `textless publish refused (${result ? result.reason : 'no result'}): ${result ? result.message : 'the publisher returned nothing'}`;
    return;
  }
  rec.published = {
    outputName: result.outputName,
    path: result.path,
    replaced: result.replaced,
    composedHash: null,
  };
}

/**
 * STEPS 6–10 for ONE figure, live. Mutates `rec`; returns nothing.
 *
 * 🔴 TWO PATHS, SELECTED BY WHETHER A SIDECAR EXISTS — NOT BY A FLAG.
 *   no sidecar  → buy it (the ONLY spendable state), record it, verify it, compose, publish
 *   a sidecar   → RECOMPOSE from its own blocks, 0 ISK, and write nothing but the publisher's
 *                 stamp. The blocks may be an editor's corrections; re-running the MT would
 *                 overwrite them and charge for it.
 * ⚠️ Under `--stale` the first path is never entered: `runFigures` refuses that figure as
 * `skipped-unbought` before calling this, in both modes, and the branch throws if it ever is
 * (§C140 ㊴).
 *
 * 🔴 AND A THIRD, FOR A TEXTLESS FIGURE THAT ALREADY SERVES A COMPOSED COPY (§C159) — see
 * `recomposeTextless`. It spends nothing and writes no sidecar.
 *
 * @param {object} rec MUTATED
 * @param {{spawn:Function, publish:Function, publishTextless:Function, readSidecar:Function,
 *          args:object, bookDir:string, outDir:string}} ctx
 */
function processFigureLive(
  rec,
  { spawn, publish, publishTextless, readSidecar: readSidecarFor, args, bookDir, outDir }
) {
  if (isRecomposableTextless(rec)) {
    recomposeTextless(rec, { spawn, publishTextless, bookDir, outDir });
    return;
  }
  // Every other copy, failure and unresolved figure ends at classification: this run composes
  // and publishes nothing for it. ⚠️ That does NOT mean a reader gets OpenStax's own artwork:
  // where an earlier run left a June `_IS.svg` and an image-mapping row, that copy stays live and
  // keeps serving readers (measured 2026-10-02, after §C140 ㊵'s retire: catalyst, ICETable2_img
  // and ICETable13_img, unresolved until their artwork pins and buys) — this run does not retire
  // it, and `summarise` names it (§C140 ⑦); a ruling does, through `retiredFigures` and
  // `tools/retire-translated-figure.js`. Only where no such copy exists is the reader's picture
  // the OpenStax media file.
  if (rec.outcome !== 'translated') return;
  if (!rec.mapping) {
    rec.outcome = 'failed-publish';
    rec.reason = 'no mapping pre-flight ran for this figure; refusing to publish blind';
    return;
  }
  const sidecarFile = sidecarPath(bookDir, rec.basename);

  if (!rec.sidecar) {
    // ── STEP 6. THE ONLY PAID STEP IN THE WHOLE DRIVER. ──────────────────────────────────
    // 🔴 §C140 ㊴ — THE BACKSTOP, AT THE SPEND SITE. `runFigures` refuses a sidecar-less
    // `translated` figure under `--stale` before calling this, so the branch below is unreachable
    // by construction. It THROWS rather than setting an outcome because reaching it means that
    // refusal was moved or broken: a purchase under `--stale` is a driver bug, never a result to
    // tally, and the run's abandonment message names anything already bought.
    if (args.stale) {
      throw new Error(
        `refusing to buy ${rec.basename} under --stale: the per-figure refusal in runFigures ` +
          `did not fire. This is a driver bug, not a figure outcome; nothing was sent to the MT ` +
          `for this figure.`
      );
    }
    const expected = sendKeysFrom(outDir);
    if (expected === null) {
      rec.outcome = 'failed-mt';
      rec.reason = `figure-prepare.py wrote no readable blocks.json in ${outDir}, so there is no key set to buy against and nothing was sent`;
      return;
    }
    rec.spent = true;
    const mt = spawn({
      stage: 'translate',
      command: process.execPath,
      // ⚠️ `--book` is REQUIRED and is provenance, not glossary selection — the figure MT leg
      // sends no glossary at all ([USER] 2026-09-06, §C133). `--no-glossary` is deliberately
      // NOT passed: it is a redundant no-op kept only so old callers are not rejected as typos.
      argv: [
        path.join(EXPERIMENT_DIR, 'translate-blocks.mjs'),
        '--book',
        args.book,
        '--out',
        outDir,
      ],
      cwd: EXPERIMENT_DIR,
      env: {},
      timeout: 900_000,
    });
    if (mt.status !== 0) {
      rec.outcome = 'failed-mt';
      rec.reason =
        `translate-blocks.mjs exited ${mt.status}. It writes its output files only after its ` +
        `whole loop, so NOTHING was persisted and no sidecar was minted — the figure stays ` +
        `eligible and the next run re-buys it (~1 ISK). ${mt.stderr.trim().slice(-400)}`;
      return;
    }
    const { blocks, dropped, newlines, alternatives, mtJoined } = normaliseTranslations(
      readJson(path.join(outDir, 'translations-api.json'))
    );
    rec.droppedKeys = dropped;
    rec.newlineKeys = newlines;
    // ⚠️ THE CLAUSE THAT STOPS AN EMPTY SIDECAR. Read literally, "write the sidecar regardless
    // of step 8's verdict" invites `blocks: {}` with a perfectly valid renderHash — which R8
    // then locks out of ever being bought again.
    if (Object.keys(blocks).length === 0) {
      rec.outcome = 'failed-mt';
      rec.reason =
        `translations-api.json is absent or carries no usable translation` +
        (dropped.length ? ` (${dropped.length} empty value(s): ${dropped.join(', ')})` : '') +
        `. NO sidecar was minted, deliberately: an empty one would make this figure ` +
        `permanently ineligible to spend.`;
      return;
    }

    // ── STEP 7. RECORD THE PURCHASE, AHEAD OF EVERYTHING THAT CAN FAIL AFTER IT. ─────────
    const minted = {
      version: SIDECAR_VERSION,
      basename: rec.basename,
      renderHash: computeRenderHash(blocks, COMPOSER_VERSION),
      composerVersion: COMPOSER_VERSION,
      blocks,
      // §C140 ㉔ — OUTSIDE renderHash by construction (computeRenderHash reads `blocks` only), so
      // no approval or staleness verdict moves. `mtAlternatives` is omitted when there is nothing
      // to say — a figure where every label agreed keeps today's exact shape.
      // ⚠️ R15 (final review, 2026-09-18): `mtJoined` does NOT keep today's shape even for a
      // single-label figure, and this comment used to claim it did. The MT leg always records
      // an outcome for it (`{status:'single-label', labels:1}` here), so a single-label figure's
      // sidecar always gains this key. That is fine — it rides outside renderHash and costs
      // nothing that matters — but it is a change, not a no-op.
      ...(Object.keys(alternatives).length ? { mtAlternatives: alternatives } : {}),
      ...(mtJoined ? { mtJoined } : {}),
    };
    // 🔴 NO `state` KEY, AND THAT IS LOAD-BEARING. `editorialState` returns 'mt-preview' on
    // `!sidecar.state` before it looks at any hash, so an unreviewed machine translation reads
    // as mt-preview for free; storing a derived value is what this design exists not to do.
    // `renderHash` IS required — `publish-figure-svg.js` stamps `composedHash` iff it is
    // truthy, which makes the stamp the publish-success marker at no extra cost.
    writeSidecar(bookDir, rec.basename, minted);
    rec.sidecar = minted;
    rec.sidecarWritten = true;

    // ── STEP 8. VERIFY. IT DECIDES THE BUCKET, NEVER THE RECORD. ────────────────────────
    const { missing, extra } = verifyTranslatedKeys(expected, blocks);
    if (missing.length || extra.length) {
      rec.outcome = 'failed-mt';
      rec.reason =
        `the MT returned a different key set from the one it was paid for. ` +
        (missing.length
          ? `BOUGHT AND NOT RETURNED (these ship in English): ${missing.join(', ')}. `
          : '') +
        (extra.length ? `RETURNED BUT NEVER ASKED FOR: ${extra.join(', ')}. ` : '') +
        `The ${Object.keys(blocks).length} translation(s) that DID come back are on disk in ` +
        `${sidecarFile} — they are paid for and are not thrown away. To re-buy the whole ` +
        `figure, delete that file.`;
      return;
    }
  }

  // ── STEP 9. COMPOSE — from the SIDECAR, on both paths. ────────────────────────────────
  // `compose.py` reads `TR = _tr.get('blocks', _tr)`, so a sidecar is a valid --translations
  // payload as it stands, and `normalise_block_value` accepts its flat strings. Passing the
  // sidecar itself rather than a second copy is what makes "recompose from the sidecar's own
  // blocks" a fact about the command line rather than a claim.
  if (sidecarBlockCount(rec.sidecar) === 0) {
    rec.outcome = 'failed-compose';
    rec.reason = `the sidecar at ${sidecarFile} carries no translated blocks; composing from it would strip this figure's text and draw nothing back`;
    return;
  }
  // 🔴 THE COMPOSE VINTAGE, READ AS LATE AS POSSIBLE. `publishFigureSvg` re-reads this file
  // after the composer has run — it must, because it MERGES its stamp into whatever the file
  // now holds — so a `writeSidecar` landing in between (a head editor approving THIS figure)
  // used to have the stamp certify blocks the SVG was never drawn from: composedHash ===
  // renderHash, effectiveState 'approved', no badge, `isStale` false, and the reader kept the
  // pre-correction artwork for ever. The publisher refuses `sidecar-moved` on a disagreement,
  // and this is the value it disagrees with.
  //
  // ⚠️ RE-READ RATHER THAN REUSING `rec.sidecar`, WHICH IS READ FOR THE WHOLE CHAPTER UP
  // FRONT. On a 50-figure run that read can be minutes old, and an approval landing in THAT
  // window is composed correctly — the composer reads the file, not our copy — so comparing
  // against the stale copy would refuse a publish that was right. Reading here narrows the
  // window to the compose itself, which is the part that cannot be closed.
  //
  // ⚠️ AND IT IS COPIED, NEVER RECOMPUTED FROM `blocks`: a sidecar whose stored hash disagrees
  // with its own blocks is legal, and hashing here would refuse it on every run for ever.
  // `rec.sidecar` is deliberately NOT overwritten — the report must say what the driver minted
  // or found, not what someone else wrote underneath it.
  const composeFrom = readSidecarFor(bookDir, rec.basename) || rec.sidecar;
  const svgPath = composeFigure(rec, { spawn, outDir, translationsPath: sidecarFile });
  if (!svgPath) return;

  // ── STEP 10. MINT THE MAPPING ENTRY, THEN PUBLISH. ────────────────────────────────────
  const outputName = rec.mapping.outputName;
  if (path.extname(outputName) !== path.extname(svgPath)) {
    // The pre-flight builds the mintable name with a `.svg` literal while the composer's
    // extension is whatever it actually wrote. They agree today; if they ever stop, publishing
    // would copy one format's bytes into the other format's filename, silently.
    rec.outcome = 'failed-publish';
    rec.reason =
      `the composer produced ${path.basename(svgPath)} but image-mapping.json names ` +
      `${outputName}: publishing would write ${path.extname(svgPath)} bytes into a ` +
      `${path.extname(outputName)} file.`;
    return;
  }
  let minted = null;
  if (rec.mapping.status === 'mintable') {
    try {
      minted = mintMappingEntry(bookDir, rec.basename, outputName);
    } catch (err) {
      rec.outcome = 'failed-publish';
      rec.reason = `could not mint the image-mapping.json entry for ${rec.basename}: ${err.message}`;
      return;
    }
  }

  // 🔴 `publishFigureSvg` HAS THREE OUTCOMES, NOT TWO. It refuses with seven distinct reason
  // codes, and it also THROWS: `fs.copyFileSync` is unguarded, and so is the `writeSidecar`
  // that follows it — the second fires with the artwork ALREADY on disk, which is why the
  // rollback below only takes the mapping entry back and leaves an unreferenced file alone.
  // Such a file is inert (nothing points at it) and the next run republishes over it, whereas
  // a mapping entry with no file is a 404 on the reader's page.
  let result;
  try {
    result = publish({
      sidecarPath: sidecarFile,
      svgPath,
      metaPath: path.join(outDir, 'meta.json'),
      // Present even when null — the key's PRESENCE is what turns the check on, and a
      // legacy sidecar with no renderHash is a real expectation, not an absent one.
      expectedRenderHash: (composeFrom && composeFrom.renderHash) || null,
    });
  } catch (err) {
    restoreMapping(minted);
    rec.outcome = 'failed-publish';
    rec.reason = `publish-figure-svg.js THREW: ${err && err.message}`;
    return;
  }
  if (!result || !result.ok) {
    restoreMapping(minted);
    rec.outcome = 'failed-publish';
    rec.reason = `publish refused (${result ? result.reason : 'no result'}): ${result ? result.message : 'the publisher returned nothing'}`;
    return;
  }
  rec.published = {
    outputName: result.outputName,
    path: result.path,
    replaced: result.replaced,
    // ⚠️ RECORDED FROM THE RETURN VALUE FOR THE REPORT ONLY. §C138 was a bug in which the
    // publisher returned the correct stamp while writing the stale one, so nothing may treat
    // this as evidence that the file on disk is stamped — read the sidecar for that.
    composedHash: result.composedHash,
  };
}

/**
 * §C140 ⑦ — the operator-facing reason for artwork `sources.py` REFUSED. A refusal is not a hole:
 * the delivery has a file, and the run declined it.
 * @param {{refused: string, reason?: string, edition?: string, via?: string, candidates?: Array<{path:string,page:number[],paper:string}>}} refusal
 */
export function refusalReason(refusal) {
  if (refusal.refused === 'production-page') {
    const found = (refusal.candidates || [])
      .map((c) => `${c.path} (${c.page[0]}×${c.page[1]} pt, ${c.paper})`)
      .join('; ');
    // §C140 ㊵ — a PINNED file (sources.py sets `via`, as on a pinned hit) is ONE file the pin chose,
    // so "the only artwork in <edition>" would be false: print the resolver's own reason for it.
    const what =
      refusal.via && refusal.reason
        ? refusal.reason
        : `the only artwork in ${refusal.edition} is a production page, not a figure`;
    return `REFUSED, not missing: ${what} — ${found}. Nothing is bought or composed.`;
  }
  if (refusal.refused === 'superseded') {
    return `REFUSED, not missing: known-superseded artwork — ${refusal.reason}`;
  }
  // §C140 ㊵ — the four kinds the retired record and the artwork pins add.
  if (refusal.refused === 'retired') {
    return `REFUSED, not missing: retired by ruling, so no translated copy is made again — ${refusal.reason}`;
  }
  // §C140 ㊾ — the inverse of retired: a ruling KEEPS the translated copy (`keptCopies`). Its
  // mapping row and `_IS` file stay, and the summary's "readers still see" line names them.
  if (refusal.refused === 'kept') {
    return `REFUSED, not missing: its translated copy is kept by ruling, so no run recomposes, re-buys or overwrites it — ${refusal.reason}`;
  }
  if (refusal.refused === 'pin-conflict') {
    return `REFUSED, not missing: its artwork pin no longer holds — ${refusal.reason}`;
  }
  if (refusal.refused === 'pin-missing') {
    return `REFUSED, not missing: its pinned artwork file is not there, and a pin never falls back — ${refusal.reason}`;
  }
  if (refusal.refused === 'pin-invalid') {
    return `REFUSED, not missing: its artwork pin is malformed — ${refusal.reason}`;
  }
  // An unknown kind still carries its reason: the operator acts on the reason, not the label.
  return `REFUSED, not missing: ${refusal.refused}${refusal.reason ? ` — ${refusal.reason}` : ''}`;
}

/**
 * §C140 ⑦ — WHERE a figure's live translated copy is: its image-mapping row's `outputName`, else
 * `media/<basename>_IS.svg`. The ONE lookup behind both `stillMappedCopy` and `paperSheetCopy`,
 * so the two cannot come to disagree about which file a reader is served.
 * @returns {{rel: string, file: string, mappingRow: boolean}}
 */
export function liveCopyOf(basename, { mapped, bookDir }) {
  const row = mapped.get(basename);
  const name = row ? row.outputName : `${basename}${DEFAULT_SUFFIX}.svg`;
  return {
    rel: `media/${name}`,
    file: path.join(bookDir, 'media', name),
    mappingRow: Boolean(row),
  };
}

/**
 * §C140 ⑦ — an EARLIER translated copy a refusal leaves live. Nothing is composed or published for
 * a refused figure, so a June `_IS.svg` and its mapping row keep serving readers.
 * @returns {string|null}
 */
export function stillMappedCopy(basename, { mapped, bookDir, exists = fs.existsSync }) {
  const copy = liveCopyOf(basename, { mapped, bookDir });
  if (copy.mappingRow) return `${copy.rel} (mapping row present)`;
  return exists(copy.file) ? `${copy.rel} (no mapping row)` : null;
}

/**
 * §C140 ⑦ — the paper-size table, read from its single owner, `figure-text.config.json`
 * (`paperSizes`: name -> [w, h] in pt; `paperTolerancePt`). `sources.py` reads the same keys.
 * 🔴 NO SIZE IS RESTATED IN THIS FILE: a second copy of the table would be free to drift from the
 * one the resolver refuses by. A config without a usable table THROWS — silently naming no sheet
 * is exactly the absence this check exists to replace.
 * @returns {{sizes: Object<string, number[]>, tolerancePt: number}}
 */
export function loadPaperSizes(readFile = fs.readFileSync) {
  const cfg = JSON.parse(readFile(FIGURE_TEXT_CONFIG, 'utf-8'));
  const sizes = cfg.paperSizes;
  const ok =
    sizes &&
    typeof sizes === 'object' &&
    Object.keys(sizes).length > 0 &&
    Object.values(sizes).every(
      (v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n) && n > 0)
    ) &&
    Number.isFinite(cfg.paperTolerancePt) &&
    cfg.paperTolerancePt >= 0;
  if (!ok) {
    throw new Error(
      `${FIGURE_TEXT_CONFIG} has no usable paperSizes / paperTolerancePt — refusing to run a ` +
        `report that could not name a paper-size sheet`
    );
  }
  return { sizes, tolerancePt: cfg.paperTolerancePt };
}

/**
 * §C295 o18 (c) — the config's `heldBlockValues`, [USER]'s wording for labels the MT is never sent,
 * read so the report can print each held label's review status against the book's
 * `figure-label-status.json`. An absent table is `{}`.
 * @returns {Object<string, Object<string, string>>}
 */
export function loadHeldBlockValues(readFile = fs.readFileSync) {
  return JSON.parse(readFile(FIGURE_TEXT_CONFIG, 'utf-8')).heldBlockValues || {};
}

/**
 * §C295 blocker 9 — a book's committed sidecar histories, for the report's `pending:` lines. Throws
 * on a shallow clone, where every sidecar's first add reads as its current value.
 * @param {string} bookDir
 */
function readCommittedSidecarHistories(bookDir) {
  if (isShallowRepository(REPO_ROOT)) {
    throw new Error('this clone is shallow; run on a full clone (git fetch --unshallow)');
  }
  return readSidecarHistories(REPO_ROOT, path.relative(REPO_ROOT, bookDir));
}

/**
 * §C295 blocker 9, Q3 (b) — the report's `sidecarLabels` lines for the figures this run worked on,
 * as `figure-sidecar-rulings.js --check` prints them: each ruling an editor's change superseded (from
 * the sidecars on disk) and each reversal recorded by hand whose commit is not yet classified (from
 * committed history), with a count of the other findings only `--check` prints. Read after the loop,
 * since a live run can rewrite a sidecar. It never throws: the report prints after the money, so a
 * history it cannot read becomes a note.
 * @param {object|null} labels  the book's `sidecarLabels`, null when it has none
 * @param {string[]} basenames  this run's figures
 * @param {{bookDir: string, readSidecarFor: Function, readHistories: Function}} io
 * @returns {{superseded: string[], pending: string[], others: number, note: string|null}|null}
 *   null when none of this run's figures has an entry
 */
function sidecarLabelNotes(labels, basenames, { bookDir, readSidecarFor, readHistories }) {
  if (!labels) return null;
  const pick = (obj) =>
    Object.fromEntries(basenames.filter((b) => Object.hasOwn(obj, b)).map((b) => [b, obj[b]]));
  const mine = pick(labels);
  if (Object.keys(mine).length === 0) return null;
  const sidecars = {};
  for (const b of Object.keys(mine)) {
    const sidecar = readSidecarFor(bookDir, b);
    if (sidecar) sidecars[b] = sidecar;
  }
  const { failures, superseded } = sidecarLabelStatusDrift(sidecars, mine);
  let pending = [];
  let refused = 0;
  let note = null;
  try {
    const overrides = Object.fromEntries(
      Object.entries(ORIGIN_OVERRIDES).map(([commit, figures]) => [commit, pick(figures)])
    );
    const derived = deriveSidecarRulings(pick(readHistories(bookDir)), {
      existing: mine,
      overrides,
    });
    pending = derived.pending;
    refused = derived.refusals.length;
  } catch (err) {
    note = `pending reversals not read: ${err.message}`;
  }
  return { superseded, pending, others: failures.length + refused, note };
}

/**
 * §C140 ⑦ — the paper-size name `[w, h]` matches in either orientation within the tolerance, or
 * null. The same rule as `sources.paper_size_name`, over the same table.
 */
export function paperSizeName([w, h], { sizes, tolerancePt }) {
  for (const [name, [pw, ph]] of Object.entries(sizes)) {
    const upright = Math.abs(w - pw) <= tolerancePt && Math.abs(h - ph) <= tolerancePt;
    const turned = Math.abs(w - ph) <= tolerancePt && Math.abs(h - pw) <= tolerancePt;
    if (upright || turned) return name;
  }
  return null;
}

/** How much of a copy is read to find its root `<svg>` tag: it opens the file, and a composed SVG
 *  runs to megabytes of embedded data after it. */
const SVG_HEAD_BYTES = 64 * 1024;

function readFileHead(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(SVG_HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, SVG_HEAD_BYTES, 0);
    return buf.subarray(0, n).toString('utf-8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The root `<svg>`'s viewBox width and height, from the head of an SVG file.
 *
 * 🔴 QUOTE-AWARE, NEVER `<svg[^>]*>` OR `indexOf('>')`: a bare `>` is legal inside an attribute
 * value, and a span that stops there truncates the tag and reads an EMPTY viewBox — which would
 * look like "no sheet" rather than "could not read" (CLAUDE.md, §C115). `openTagPattern` owns the
 * quote-aware span; attribute values are read in either quote style.
 * @returns {{w: number, h: number}|{error: string}}
 */
export function rootViewBox(head) {
  const tag = openTagPattern('svg', { capture: true, selfClosing: true }).exec(head);
  if (!tag) return { error: `no root <svg> open tag in the first ${SVG_HEAD_BYTES} bytes` };
  let viewBox = null;
  const attr = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = attr.exec(tag[1])) !== null) {
    if (m[1] === 'viewBox') viewBox = m[2] !== undefined ? m[2] : m[3];
  }
  if (viewBox === null) return { error: 'the root <svg> has no viewBox' };
  const parts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) {
    return {
      error: `the root <svg> viewBox is not four numbers with a positive size: ${JSON.stringify(viewBox)}`,
    };
  }
  return { w: parts[2], h: parts[3] };
}

/**
 * §C140 ⑦ — is this figure's LIVE translated copy a whole paper-size sheet?
 *
 * 🔴 KEYED ON THE COPY, NOT ON THIS RUN'S OUTCOME. The reader hazard is "the file readers are served
 * is a Letter page", and on N2O5 that came apart from "this run refused the figure": its resolver
 * found the real EPS, so no refusal fired, while its June `_IS.svg` was still a whole sheet. (That
 * copy was retired by §C140 ㊵ on 2026-10-02, and N2O5 now refuses first, as `retired`.)
 * Measuring the copy itself also covers a sheet whose source page has since left the tree.
 *
 * @returns {null|{rel:string, mappingRow:boolean, w:number, h:number, paper:string}|
 *           {rel:string, mappingRow:boolean, unreadable:string}}
 *   null when there is no SVG copy, or it is not a paper size
 */
export function paperSheetCopy(
  basename,
  { mapped, bookDir, paper, existsSync = fs.existsSync, readHead = readFileHead }
) {
  const copy = liveCopyOf(basename, { mapped, bookDir });
  if (!copy.rel.toLowerCase().endsWith('.svg') || !existsSync(copy.file)) return null;
  const found = { rel: copy.rel, mappingRow: copy.mappingRow };
  let head;
  try {
    head = readHead(copy.file);
  } catch (err) {
    return { ...found, unreadable: `the file could not be read: ${err.message}` };
  }
  const box = rootViewBox(head);
  if (box.error) return { ...found, unreadable: box.error };
  const name = paperSizeName([box.w, box.h], paper);
  return name ? { ...found, w: box.w, h: box.h, paper: name } : null;
}

/**
 * §C140 ⑦ — the characters a live run would BUY for one prepared figure.
 *
 * 🔴 CORRECTED 2026-09-18 (§C140 ㉔). This docstring used to say that a change to what is sent
 * "changes this in one place" — while the body summed `english.length` ITSELF, so ㉔'s joined
 * request would have been invisible here and the dry-run would have under-reported a live run by
 * about half. It now asks the translate leg's `wireChars`, the one owner of the billed size.
 * An unreadable blocks.json is UNKNOWN, never zero.
 */
export function billableFrom(outDir) {
  try {
    const blocks = JSON.parse(fs.readFileSync(path.join(outDir, 'blocks.json'), 'utf-8'));
    const send = dedupeSendBlocks(blocks.filter((b) => b.send));
    return { blocks: send.length, chars: wireChars(send).total };
  } catch (err) {
    return { blocks: null, chars: null, error: err.message };
  }
}

/**
 * Walk one chapter's figures.
 *
 * ⚠️ `readSidecar`, `publish` and `booksRoot` are injectable for the same reason `spawn` is:
 * the live path WRITES, so its suite has to drive the real code against a throwaway tree.
 * `booksRoot` covers all three writers at once (sidecar, mapping entry, published SVG) because
 * every one of them derives its path from `bookDir`.
 *
 * ⚠️ `readSidecar` is injectable for a second reason, and it is not a convenience:
 * `books/efnafraedi-2e/figure-text/` DOES NOT EXIST — the campaign has minted no sidecar for a
 * real book yet — so on every chapter of the real corpus `readSidecar` returns null, `&&`
 * short-circuits, and the `skipped-current` branch below is unreachable from any corpus-driven
 * test. Two mutations of that branch survived all 57 tests before this seam existed. It is the
 * branch that decides whether 6b re-buys a figure, so it needs an exerciser, and the only
 * honest way to get one without writing into `books/` is to inject the reader.
 *
 * @param {ReturnType<typeof parseCli>} args
 * @param {{spawn?: Function, readSidecar?: Function, publish?: Function, booksRoot?: string}} [deps]
 */
export async function runFigures(args, deps = {}) {
  const spawn = deps.spawn || defaultSpawn;
  const readSidecarFor = deps.readSidecar || readSidecar;
  // Paired with `readSidecar` on purpose — see applySidecarGuard's header. Stubbing one without
  // the other lets a test believe in a corpus that has bought nothing while the disk disagrees.
  const sidecarExists = deps.sidecarExists || fs.existsSync;
  const publish = deps.publish || publishFigureSvg;
  const publishTextless = deps.publishTextless || publishTextlessSvg;
  const enumeration = enumerateChapterFigures(args.book, args.chapter, {
    modules: args.modules,
    booksRoot: deps.booksRoot,
  });

  let figures = enumeration.figures;
  if (args.figures) {
    const present = new Set(figures.map((f) => f.basename));
    const missing = args.figures.filter((b) => !present.has(b));
    if (missing.length) {
      // §C83: a declared flag that selects nothing must REFUSE, not exit 0 having done nothing.
      throw new CliError(
        `--figure names ${missing.length} figure(s) that ${enumeration.chapterDir} does not ` +
          `contain: ${missing.join(', ')}`
      );
    }
    const want = new Set(args.figures);
    figures = figures.filter((f) => want.has(f.basename));
  }

  const { bookDir } = enumeration;
  // 🔴 BEFORE THE PER-FIGURE LOOP, AND SO BEFORE ANY MONEY. `loadImageBasenameMap` swallows a
  // corrupt payload into `[]`, which makes every figure read `mintable` and the pre-flight pass
  // — while `mintMappingEntry` refuses the same file one purchase later.
  assertMappingReadable(bookDir);
  // 🔴 AND SO IS THIS ONE: the sidecar write is what RECORDS a purchase, and its commonest
  // failures are properties of the book's directory rather than of any figure.
  assertSidecarDirWritable(bookDir, args.dryRun);
  // §C140 ⑦ — read before the loop, so a broken table refuses the run before anything is bought.
  const paper = deps.paperSizes || loadPaperSizes();
  // §C295 o18 (c) — read before the loop for the same reason: a malformed status file names itself
  // and refuses the run before anything is bought, rather than after, when the report is printed.
  const heldStatus = {
    heldBlockValues: deps.heldBlockValues || loadHeldBlockValues(),
    labels: loadFigureLabelStatus(bookDir),
  };
  // §C295 blocker 9 — likewise: a malformed `sidecarLabels` refuses the run before anything is bought.
  const sidecarLabels = loadSidecarLabelStatus(bookDir);
  const mediaFs = deps.mediaFs || {};
  const mapped = new Map(loadImageBasenameMap(bookDir).map((e) => [e.originalImage, e]));
  const mintIndex = new Set();
  for (const id of enumeration.moduleIds) {
    const file = path.join(enumeration.sourceDir, `${id}.cnxml`);
    for (const b of indexSourceImageBasenames(fs.readFileSync(file, 'utf-8'))) mintIndex.add(b);
  }

  // Which figures still need artwork at all. A figure whose sidecar is CURRENT is skipped
  // before anything is resolved or prepared — "already done" is a hash question, not a file
  // question, and answering it first is what keeps a re-run cheap.
  const records = figures.map((f) => ({
    basename: f.basename,
    moduleId: f.moduleId,
    src: f.src,
    reviewable: f.reviewable,
    captionSegmentId: f.captionSegmentId,
    altSegmentId: f.altSegmentId,
    sidecar: readSidecarFor(bookDir, f.basename),
    // 🔴 THE FILE IS THERE AND THE READ CAME BACK NULL — SEE `applySidecarGuard`. Recorded
    // beside the parsed value rather than replacing it, because every other consumer of
    // `rec.sidecar` (the spend gate, `--stale`, the drift guard, compose) wants the parsed
    // object and must keep seeing `null` here.
    sidecarUnreadable: false,
    artwork: null,
    edition: null,
    resolvedVia: null,
    // Set when two or more enumerated figures would be given ONE artwork file — by the de-hash,
    // or by the resolver itself. It turns `unresolved` from "the delivery has a hole" into
    // "we refused to guess", which is a different fact and gets its own report line.
    artworkContest: null,
    // §C140 ⑦/㊵/㊾ — artwork `sources.py` found and REFUSED (a production page, known-superseded,
    // retired, a translated copy kept by ruling, or an artwork pin that does not hold), with its
    // reason. Like a contest it is `unresolved` but is not a hole.
    artworkRefusal: null,
    pageUnknown: false,
    stillMapped: null,
    // §C140 ⑦ — set when this figure's live translated copy is a whole paper-size sheet, or when
    // a copy exists whose viewBox could not be read. Checked for EVERY record, whatever its outcome.
    sheetCopy: null,
    outcome: null,
    reason: null,
    sendable: 0,
    blocks: 0,
    chars: null,
    formTextXObjects: null,
    imageXObjects: null,
    paintOps: null,
    holds: null,
    glyphs: null,
    mapping: null,
    outDir: null,
    // The paid half's own record. `spent` is TRUE only when the MT was actually spawned for
    // this figure, so a run's total spend is a count over the records rather than a claim.
    spent: false,
    // §C140 ⑦ — what buying this figure would cost, set only when it is buyable.
    billable: null,
    sidecarWritten: false,
    droppedKeys: [],
    // §C140 '6' R-5a: the MT values whose line break was collapsed to a space at intake.
    newlineKeys: [],
    // §C140 '6' R-15a: prepare.json `artworkEdits` ({op, selected, objects} per op), [] when the
    // figure has no entry. prepare.json does not outlive the run, so the record carries it.
    artworkEdits: [],
    published: null,
    warnings: [],
    // What the composer reported about the figure it DREW (§C140), read from compose.json by
    // `composeNotesFrom`. Null until a compose succeeds, so a figure never composed has none.
    composeNotes: null,
  }));

  for (const rec of records) applySidecarGuard(rec, bookDir, sidecarExists);

  // `--stale`: narrow to the figures readers are served a copy OF OURS for — a sidecar FILE, or a
  // basename-keyed image-mapping row (`cnxml-inject` swaps in our `_IS.svg` exactly when that row
  // exists). That covers every figure a composer change can have made stale; a figure with
  // neither is served no composed copy of ours, so no recompose changes what its readers see. The
  // selection also reaches the few mapped figures no driver run composed (the June copies, §C140
  // ㊵), which then resolve and classify exactly as in a plain run. A legacy `figureId` row is a
  // docx-import raster, never composer output, and `loadImageBasenameMap` leaves it out on purpose.
  // Selecting the rest OUT of the run rather than giving them an outcome is deliberate and matches
  // `--figure`: the tally then describes what was worked on, and the partition still sums.
  // Selecting nothing is a legitimate answer here (nothing is stranded), so — unlike a `--figure`
  // that names no figure — it is not a refusal.
  //
  // 🔴 §C140 ㊴ — THE MAPPING ROW IS WHAT REACHES THE §C159 TEXTLESS FIGURES. They are composed and
  // published but carry no sidecar (one would badge them "unreviewed"), so a predicate of "has a
  // sidecar" deselected them before prepare, and a COMPOSER_VERSION bump's bare `--stale`
  // recompose missed a third of the composed corpus. ⚠️ Widening the selection is what makes the
  // refusal in the loop below necessary: a selected figure with no sidecar that classifies
  // `translated` would otherwise reach the paid step — for example a figure whose sidecar a human
  // deleted to re-buy it, which keeps its row, or a ㊵ June figure once its artwork resolves.
  //
  // 🔴 THE SIDECAR HALF IS "A SIDECAR FILE IS PRESENT", NOT "readSidecar RETURNED SOMETHING". An
  // unreadable sidecar HAS a file, so `--stale` must SELECT it — deselecting it printed the
  // operator the exact opposite of the truth: "have no sidecar … the ones a run WITHOUT
  // --stale would buy", about the one file in the chapter that must never be bought again.
  const selected = args.stale
    ? records.filter((r) => r.sidecar || r.sidecarUnreadable || mapped.has(r.basename))
    : records;

  // 🔴 "ALREADY DONE" IS A HASH QUESTION, NOT A FILE QUESTION, AND IT IS ASKED FIRST — before
  // anything is resolved or prepared, because a figure that needs nothing should cost nothing.
  // ⚠️ A STALE SIDECAR MUST NOT BE SKIPPED. `renderHash` with no `composedHash` means the
  // figure was PAID FOR and never published; skipping it would strand that spend for ever.
  // ⚠️ `--force` suppresses ONLY this skip. It cannot make a figure spendable, because
  // spendability is decided by whether a sidecar EXISTS, one branch further down.
  for (const rec of selected) {
    if (rec.sidecar && !isStale(rec.sidecar) && !args.force) {
      rec.outcome = 'skipped-current';
      rec.reason = 'sidecar is published and current';
    }
  }

  const pending = selected.filter((r) => r.outcome === null);
  const resolved = resolveArtwork(
    spawn,
    args.book,
    pending.map((r) => r.basename)
  );
  for (const rec of pending) {
    const hit = resolved.get(rec.basename);
    if (hit && hit.path) {
      rec.artwork = hit.path;
      rec.edition = hit.edition;
      rec.resolvedVia = 'basename';
      rec.pageUnknown = Boolean(hit.pageUnknown);
    } else if (hit && hit.refused) {
      rec.artworkRefusal = hit;
    }
  }

  // 🔴 THE DE-HASH IS LOOKUP-ONLY. `CNX_Chem_03_02_moles-6296` is delivered as
  // `CNX_Chem_03_02_moles`, and reporting the gap as a hole in the artwork delivery would be
  // wrong. The figure keeps its UNSTRIPPED name everywhere downstream — sidecar key, --out
  // directory, image-mapping entry — because that is what publish cross-checks against.
  const hashed = pending.filter(
    (r) => !r.artwork && !r.artworkRefusal && HASH_SUFFIX.test(r.basename)
  );
  if (hashed.length) {
    // 🔴 THE CONTEST IS A PROPERTY OF THE CHAPTER, NOT OF THIS RUN'S SELECTION — so when
    // `--module` narrowed the enumeration, ask the chapter again. It is pure file reading, no
    // spawn, and it is what stops `--module m68852` (one claimant, no second record to compare
    // against) buying the picture that belongs to the module next door.
    const chapterFigures = args.modules
      ? enumerateChapterFigures(args.book, args.chapter, { booksRoot: deps.booksRoot }).figures
      : enumeration.figures;
    const contested = dehashStemClaims(chapterFigures.map((f) => f.basename));

    const dehashable = [];
    for (const rec of hashed) {
      const stem = rec.basename.replace(HASH_SUFFIX, '');
      const claimants = contested.get(stem);
      if (claimants) rec.artworkContest = { source: stem, claimants };
      else dehashable.push(rec);
    }
    if (dehashable.length) {
      const stripped = dehashable.map((r) => r.basename.replace(HASH_SUFFIX, ''));
      const second = resolveArtwork(spawn, args.book, [...new Set(stripped)]);
      dehashable.forEach((rec, i) => {
        const hit = second.get(stripped[i]);
        if (hit && hit.path) {
          rec.artwork = hit.path;
          rec.edition = hit.edition;
          rec.resolvedVia = 'de-hashed';
          rec.pageUnknown = Boolean(hit.pageUnknown);
        } else if (hit && hit.refused) {
          rec.artworkRefusal = hit;
        }
      });
    }
  }

  // 🔴 THE BACKSTOP, AND IT IS NOT A DUPLICATE OF THE GUARD ABOVE. The invariant is "one
  // artwork file, one figure", however the two got there: the resolver itself can map two
  // distinct names onto one delivered file, which no stem check can see. Neither guard can
  // replace the other — this one cannot fire when a narrowed run holds a single claimant, and
  // the stem guard cannot see a collision that never involved a de-hash. Measured 0 times on
  // the corpus today, so this is the class rather than the instance.
  const byArtwork = new Map();
  for (const rec of pending) {
    if (!rec.artwork) continue;
    if (!byArtwork.has(rec.artwork)) byArtwork.set(rec.artwork, []);
    byArtwork.get(rec.artwork).push(rec);
  }
  for (const [file, claimants] of byArtwork) {
    if (claimants.length < 2) continue;
    const names = claimants.map((r) => r.basename).sort();
    for (const rec of claimants) {
      rec.artwork = null;
      rec.edition = null;
      rec.resolvedVia = null;
      rec.artworkContest = { source: file, claimants: names };
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'figure-run-'));
  try {
    for (const rec of pending) {
      if (!rec.artwork) {
        rec.outcome = 'unresolved';
        rec.reason = rec.artworkContest
          ? `REFUSED, not missing: ${rec.artworkContest.claimants.length} enumerated figures ` +
            `would be handed the same artwork ${JSON.stringify(rec.artworkContest.source)} ` +
            `(${rec.artworkContest.claimants.join(', ')}). They are different figures, so at ` +
            `most one of them owns that picture and nothing here can tell which — translating ` +
            `on a guess publishes one figure's artwork under another's caption and alt text, ` +
            `and no downstream check can see it. Deliver the artwork under each figure's own ` +
            `basename, or narrow the run to the one that owns it once that is known.`
          : rec.artworkRefusal
            ? refusalReason(rec.artworkRefusal)
            : 'no artwork in any configured source tree';
        if (rec.artworkContest || rec.artworkRefusal) {
          rec.stillMapped = stillMappedCopy(rec.basename, { mapped, bookDir });
        }
        continue;
      }
      const outDir = path.join(tmpRoot, rec.basename);
      rec.outDir = outDir;
      fs.mkdirSync(outDir, { recursive: true });
      const prepared = spawn({
        stage: 'prepare',
        command: PYTHON,
        argv: [
          path.join(EXPERIMENT_DIR, 'figure-prepare.py'),
          rec.artwork,
          '--basename',
          rec.basename,
          '--out',
          outDir,
        ],
        cwd: EXPERIMENT_DIR,
        env: { FIGTEXT_PYLIBS: path.join(EXPERIMENT_DIR, 'pylibs') },
        timeout: 1_200_000,
      });
      const payload = readJson(path.join(outDir, 'prepare.json'));
      if (prepared.status !== 0 || !payload || payload.error) {
        rec.outcome = 'failed-prepare';
        rec.reason =
          (payload && payload.error) ||
          prepared.stderr.trim().slice(-400) ||
          `figure-prepare.py exited ${prepared.status}`;
      } else {
        rec.blocks = payload.blocks;
        rec.chars = payload.chars;
        rec.formTextXObjects = payload.formTextXObjects;
        rec.imageXObjects = payload.imageXObjects;
        rec.paintOps = payload.paintOps;
        // Why blocks were NOT sent, kept apart: `figure-prepare.py` counts three independent
        // hold reasons that one boolean cannot express, and they mean different things. A
        // verbatim hold is correct (an element symbol is the same word in Icelandic); a
        // missing-font hold means the plumbing is broken.
        rec.holds = {
          verbatim: payload.verbatimBlocks,
          undecoded: payload.undecodedBlocks,
          missingFont: payload.missingFontBlocks,
        };
        rec.warnings = payload.warnings || [];
        // §C140 '6' R-15a — the edits prepare applied to the STAGED artwork; no key = no entry.
        rec.artworkEdits = Array.isArray(payload.artworkEdits) ? payload.artworkEdits : [];
        // §C140 ⑦ — what the read layer repaired, or could not, by glyph name.
        rec.glyphs = {
          repaired: payload.glyphRepairs || [],
          unrepaired: payload.glyphUnrepaired || [],
          ambiguous: payload.glyphAmbiguous || [],
        };
        // THE IDENTITY SEAM — see the module header. Free here, unrecoverable after payment.
        const composed = basenameFromMeta(path.join(outDir, 'meta.json'));
        if (composed !== rec.basename) {
          rec.outcome = 'failed-prepare';
          rec.reason =
            `basename-mismatch: meta.json names ${composed || '(unreadable meta.json)'} but ` +
            `this figure is ${rec.basename}. publish-figure-svg.js would refuse it AFTER the ` +
            `MT had been paid for.`;
        } else {
          const { outcome, sendable } = classifyFigure({
            vectorPath: rec.artwork,
            rasterPath: null,
            ...payload,
          });
          rec.outcome = outcome;
          rec.sendable = sendable;
          // STEP 8b — the ring gate, on the artwork prepare just wrote and before anything
          // composes from it. It never changes an outcome: a figure is published or not for
          // reasons that have nothing to do with a mask ring.
          applyRingGate(rec, outDir, { spawn, dryRun: args.dryRun });
        }
      }
      // 🔴 THE PRE-FLIGHT RUNS HERE, PER FIGURE, AND NOT IN A SECOND PASS AFTERWARDS. It has
      // to be ahead of THIS figure's paid stage, or "refuses an unmintable figure before the
      // MT is called" is unsatisfiable. Nothing outside this loop needs it: every record is
      // either `skipped-current` or in `pending`, and neither of the outcomes reached by the
      // early `continue` above is PUBLISH_BOUND.
      applyDriftGuard(rec);
      applyPartialDriftGuard(rec, outDir);
      applyMappingPreflight(rec, { mapped, mintIndex, bookDir });
      if (rec.outcome === 'translated' && !rec.sidecar) {
        rec.billable = billableFrom(outDir);
        // 🔴 §C140 ㊴ — `--stale` NEVER BUYS, AND THE REFUSAL IS HERE, IN BOTH MODES. Its selection
        // reaches figures with no sidecar (the textless ones it exists to recompose, and any whose
        // sidecar a human deleted to re-buy), so this one is refused before `processFigureLive`,
        // whose paid step is reachable only through outcome `translated`. A guard inside the paid
        // branch alone would leave a `--stale --dry-run` — which never calls it — reporting "would
        // buy" about a figure the live run refuses. `billable` is kept: the report says what a
        // run without `--stale` would spend on it. `processFigureLive` refuses as well, as a
        // fail-closed backstop at the spend site itself.
        // ⚠️ AFTER `applyMappingPreflight`, DELIBERATELY: a row that can never publish (a `.png`
        // row on a figure the composer would draw, an `outputName` escaping media/) is a fact
        // about the book that a plain run hits too, so it stays `failed-publish` here rather than
        // being masked as a refusal.
        if (args.stale) {
          rec.outcome = 'skipped-unbought';
          rec.reason =
            'no sidecar, and it classifies translated: --stale never buys. A run without ' +
            '--stale would buy it; to buy only this one, run --figure <basename> without --stale.';
        }
      }
      if (!args.dryRun)
        processFigureLive(rec, {
          spawn,
          publish,
          publishTextless,
          readSidecar: readSidecarFor,
          args,
          bookDir,
          outDir,
        });

      // 🔴 PEAK DISK, IN BOTH MODES. One figure's output directory is ~14 MB and /tmp here is
      // a 4.9 GB tmpfs routinely over 90% full, so 30 figures kept at once is ~420 MB and a
      // whole book ~16 GB — an ENOSPC that reads as a code fault. The live path needs the
      // directory right up to publish (compose reads artwork.svg from it, the MT writes
      // translations-api.json into it) and not one figure longer.
      fs.rmSync(outDir, { recursive: true, force: true });
      rec.outDir = null;
    }

    // §C140 ⑦ — EVERY record, whatever its outcome (translated, copied, refused, a hole,
    // skipped-current): the question is about the file readers are served, not about this run.
    // After the loop, so on a live run it reads the copy as the run leaves it. Read-only.
    for (const rec of selected) {
      rec.sheetCopy = paperSheetCopy(rec.basename, {
        mapped,
        bookDir,
        paper,
        existsSync: mediaFs.existsSync,
        readHead: mediaFs.readHead,
      });
    }

    const tally = emptyTally();
    for (const rec of selected) tallyOutcome(tally, rec.outcome);
    const shipsUndecoded = selected.filter(
      (r) => r.outcome === 'translated' && r.holds && r.holds.undecoded > 0
    );

    return {
      mode: args.dryRun ? 'dry-run' : 'live',
      book: args.book,
      chapter: args.chapter,
      chapterDir: enumeration.chapterDir,
      bookDir,
      moduleIds: enumeration.moduleIds,
      structureDirExists: enumeration.structureDirExists,
      structureOnly: enumeration.structureOnly,
      enumerationWarnings: enumeration.warnings,
      enumerated: selected.length,
      // How many the chapter holds that this run did not work on — `--stale` narrows the run,
      // and a report that silently dropped them would look like a chapter that shrank.
      deselected: records.length - selected.length,
      figures: selected,
      // §C295 o18 (c) — what the report reads each held label's review status from.
      heldStatus,
      // §C295 blocker 9 — the sidecarLabels lines, for this run's figures; never a verdict reason.
      sidecarLabelNotes: sidecarLabelNotes(
        sidecarLabels,
        selected.map((r) => r.basename),
        {
          bookDir,
          readSidecarFor,
          readHistories: deps.readSidecarHistories || readCommittedSidecarHistories,
        }
      ),
      tally,
      // 🔴 COUNTED OVER THE RECORDS, BECAUSE A TALLY COUNTS BUCKETS AND THIS IS A PROPERTY
      // OF A FIGURE INSIDE ONE. A `translated` figure may still carry labels the read layer
      // could not decode — see `verdict`'s NOTE and the report section that names them.
      verdict: verdict(tally, selected.length, {
        undecodedFigures: shipsUndecoded.length,
        undecodedLabels: shipsUndecoded.reduce((n, r) => n + r.holds.undecoded, 0),
        unformattedFigures: figuresWithComposeNote(selected, 'unformatted').length,
        overflowFigures: figuresWithComposeNote(selected, 'overflow').length,
        localizedFigures: figuresWithComposeNote(selected, 'localized').length,
        containerErrorFigures: figuresWithComposeNote(selected, 'containerErrors').length,
        heldFigures: figuresWithHeldValues(selected).length,
        relaidFigures: figuresWithComposeNote(selected, 'relaid').length,
        belowSourceFigures: figuresWithComposeNote(selected, 'belowSource').length,
        anchorExcludedFigures: figuresWithComposeNote(selected, 'anchorExcluded').length,
        sourceAlignedFigures: figuresWithComposeNote(selected, 'sourceAligned').length,
        placedFigures: figuresWithComposeNote(selected, 'placed').length,
        artworkEditFigures: figuresWithArtworkEdits(selected).length,
        ringGateFailedFigures: selected.filter((r) => r.ringGateFailed).length,
      }),
      tmpRoot,
    };
  } catch (err) {
    // 🔴 THE ABANDONMENT MUST SAY WHAT WAS BOUGHT. A throw anywhere in the loop skips
    // `summarise()` entirely, so `main` prints one stderr line and the operator is left
    // without the one fact they need: which figures this run paid for. Every figure whose
    // sidecar was written is RECORDED and will be skipped rather than re-bought; the one
    // that was paid for and not recorded is the loss, and it is named as such.
    // ⚠️ THE RUN IS STILL ABANDONED, DELIBERATELY. Bucketing the throw and carrying on was
    // measured to spend once per remaining figure into the same fault (3 spawns / 0 sidecars
    // where this code spends 1), and `resolveArtwork` states the same stance for the same
    // reason: a fault in the book's own storage is one fault, not N figure outcomes.
    // ⚠️ The message is AUGMENTED rather than replaced, so the cause stays first and
    // `instanceof` survives for `main`'s exit code.
    if (err instanceof Error) {
      const spent = selected.filter((r) => r.spent);
      if (spent.length) {
        const rows = spent.map(
          (r) =>
            `${r.basename} (${
              r.sidecarWritten
                ? 'sidecar written — recorded, will be skipped'
                : 'SIDECAR NOT WRITTEN — this purchase is LOST'
            })`
        );
        err.message =
          `${err.message}\n  The run was ABANDONED here, so no report was printed. The MT was ` +
          `spawned for ${spent.length} figure(s) this run: ${rows.join('; ')}. Fix the fault ` +
          `above and re-run — nothing already recorded is bought twice.`;
      }
    }
    throw err;
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

/** One line per figure in a named list, wrapped so a 30-figure chapter stays readable. */
function nameList(label, names) {
  if (!names.length) return [];
  return [`  ${label} (${names.length}):`, ...names.map((n) => `    ${n}`)];
}

/**
 * The run report.
 *
 * 🔴 IT ASSERTS THE PARTITION AT RUNTIME AND REFUSES TO PRINT OVER A BROKEN ONE. A figure that
 * falls out of the tally is a figure nobody knows was missed, and a pretty report over a tally
 * that does not sum is exactly the false green this driver exists to avoid. `verdict()` also
 * reports the mismatch as a fatal reason, deliberately: if this check is ever "simplified"
 * away the run still fails.
 *
 * ⚠️ IT NAMES, IT DOES NOT ONLY COUNT — the unresolved figures, the R7 gap (translated figures
 * the review panel cannot show), and anything the pre-flight refused. A count tells an operator
 * that something is wrong; only a name tells them what to do next.
 */
export function summarise(result) {
  const summed = ALL_OUTCOMES.reduce((n, k) => n + (result.tally[k] || 0), 0);
  if (summed !== result.figures.length) {
    throw new Error(
      `partition broken: the outcome tally sums to ${summed} but ${result.figures.length} ` +
        `figure(s) were enumerated. Tally: ${JSON.stringify(result.tally)}`
    );
  }

  const lines = [];
  lines.push(
    result.mode === 'dry-run'
      ? `DRY RUN — nothing bought, nothing written under books/`
      : `LIVE RUN`
  );
  lines.push(
    `${result.book} ${result.chapterDir}: ${result.figures.length} figure(s) across ` +
      `${result.moduleIds.length} module(s)`
  );
  if (!result.structureDirExists) {
    lines.push(
      `  ⚠️ 02-structure/${result.chapterDir} is absent — reviewability is UNKNOWN, not zero. ` +
        `Re-extract the chapter before reading the gap below.`
    );
  }

  // 🔴 §C140 ㊴ — THIS LINE USED TO SAY "They are the ones a run WITHOUT --stale would buy", and
  // that was false for the textless figures it named (chemistry ch02: 26 named, 0 buyable). What
  // `--stale` leaves unselected now is only what no recompose can change. ⚠️ Those figures are
  // never prepared, so NOTHING here knows whether a plain run would buy any of them — the refusal
  // list further down covers only the figures this run selected. The line says exactly that, and
  // sends the operator to the run that does know. ("basename-keyed": a legacy `figureId` row is a
  // docx-import raster, never composer output, and is deliberately not a selector.)
  if (result.deselected > 0) {
    lines.push(
      `  --stale: ${result.deselected} figure(s) in this chapter have no sidecar and no ` +
        `basename-keyed image-mapping row and were not selected — no composed copy of ours is ` +
        `served for them, so no recompose changes what readers see. Not classified either: a ` +
        `plain --dry-run does that.`
    );
  }

  lines.push('');
  for (const outcome of ALL_OUTCOMES) {
    const n = result.tally[outcome];
    if (n > 0) lines.push(`  ${String(n).padStart(4)}  ${outcome}`);
  }
  lines.push(`  ${String(summed).padStart(4)}  = enumerated`);

  const by = (predicate) => result.figures.filter(predicate).map((f) => f.basename);
  lines.push('');
  lines.push(
    ...nameList(
      'unresolved — the artwork delivery has a hole here',
      by((f) => f.outcome === 'unresolved' && !f.artworkContest && !f.artworkRefusal)
    )
  );
  // 🔴 A REFUSAL IS NOT A HOLE, AND THE OPERATOR'S NEXT ACTION IS DIFFERENT. A hole is fixed in
  // the artwork delivery; a contest is fixed by giving each figure its own file — and until then
  // the run is CORRECT to translate neither. Kept out of the list above so a delivery count is
  // not quietly inflated by our own refusals.
  const contests = new Map();
  for (const f of result.figures) {
    if (f.artworkContest) contests.set(f.artworkContest.source, f.artworkContest.claimants);
  }
  for (const [source, claimants] of contests) {
    lines.push(
      `  ⚠️ REFUSED to guess: ${claimants.length} figures would share one artwork ` +
        `${JSON.stringify(source)} — ${claimants.join(', ')}`
    );
  }
  // §C140 ⑦ — refusals, named with the file and why. Kept out of the hole list for the same reason
  // contests are: the operator's next action is different.
  for (const f of result.figures.filter((x) => x.artworkRefusal)) {
    const r = f.artworkRefusal;
    if (r.refused === 'production-page') {
      for (const c of r.candidates) {
        lines.push(
          `  ⚠️ REFUSED — production page: ${f.basename}  ${c.path}  ${c.page[0]}×${c.page[1]} pt (${c.paper})`
        );
      }
    } else {
      lines.push(`  ⚠️ REFUSED — ${r.refused}: ${f.basename}: ${r.reason}`);
    }
  }
  for (const f of result.figures.filter((x) => x.stillMapped)) {
    lines.push(
      `  ⚠️ readers still see an earlier translated copy of ${f.basename}: ${f.stillMapped} — ` +
        `refusing does not retire it`
    );
  }
  // §C140 ⑦ — a live translated copy that is a whole paper-size SHEET, named whatever this run
  // decided about the figure. ⚠️ The wording must be true for a figure that was NOT refused (N2O5
  // resolved cleanly until §C140 ㊵ retired it): nothing here says "refusing".
  const sheets = result.figures.filter((f) => f.sheetCopy && f.sheetCopy.paper);
  if (sheets.length) {
    lines.push(
      `  ⚠️ live translated copies that are a whole paper-size sheet, not a figure ` +
        `(${sheets.length}) — this run does not retire them; a publication step does:`
    );
    for (const f of sheets) {
      const c = f.sheetCopy;
      lines.push(
        `    ${c.rel}  ${c.w}×${c.h} pt (${c.paper})  ` +
          `${c.mappingRow ? 'mapping row present' : 'no mapping row'}  ${f.basename}`
      );
    }
  }
  for (const f of result.figures.filter((x) => x.sheetCopy && x.sheetCopy.unreadable)) {
    lines.push(
      `  ⚠️ a translated copy of ${f.basename} exists but its viewBox could not be read — not ` +
        `checked for a paper-size sheet: ${f.sheetCopy.rel} (${f.sheetCopy.unreadable})`
    );
  }
  lines.push(
    ...nameList(
      'resolved, but the artwork page size could not be read — not checked for a production page',
      by((f) => f.pageUnknown)
    )
  );
  // 🔴 WHICH FIGURE GOT WHICH FILE. `summarise` printed neither `artwork` nor `resolvedVia`, so
  // a --dry-run — the one report an operator reads BEFORE spending — was silent about two
  // figures sharing a source. The de-hashed ones are where a lookup-only fallback can put the
  // wrong picture on the page, so they are the ones named with their file.
  const dehashed = result.figures.filter((f) => f.resolvedVia === 'de-hashed');
  if (dehashed.length) {
    lines.push(`  de-hashed to stripped-name artwork, LOOKUP ONLY (${dehashed.length}):`);
    for (const f of dehashed) lines.push(`    ${f.basename}  <-  ${f.artwork}`);
  }
  lines.push(
    ...nameList(
      'text we cannot read — see experiments/figure-text-translation/READ-LAYER-ACCEPTANCE.md',
      by((f) => f.outcome === 'unreadable-text')
    )
  );
  // R7 ([USER]): the gap between what the driver translates and what the panel can show is
  // REPORTED, never silent.
  //
  // 🔴 THE REASON CHANGED TWICE, AND THE SECOND WORDING WAS FALSE FOR MOST OF THE POPULATION.
  // It first read "no <figure> node", true while reviewability WAS the <figure> subset. §C139
  // tier 1 then made the panel read four constructs, and this line was rewritten to say the
  // figure was "absent from 02-structure entirely … until the chapter is re-extracted".
  // ▶ AN ADVERSARIAL REVIEW MEASURED THAT SENTENCE FALSE IN BOTH HALVES for most of what it
  // names: chemistry's residue is overwhelmingly images that DO have a `type:'media'` node in
  // 02-structure carrying a full alt segment and missing only `src` — 169 such nodes across 47
  // modules — because the extractor never writes one. Re-extracting with today's extractor
  // reproduces that byte for byte, so the prescribed remedy fixes NONE of them, while
  // re-extraction is expensive (§C82 keeps two vintages live and it invalidates committed MT).
  // ⚠️ A REPORT LINE IS AN OPERATOR'S DECISION INPUT. Naming the wrong remedy costs a paid
  // re-extraction that changes nothing — so this says only what is measured: the panel cannot
  // key it, and WHY is a question for the enumerator, not a conclusion to hand the reader.
  lines.push(
    ...nameList(
      'translated but NOT reviewable — 02-structure has no src-keyed node for it, so the ' +
        'review panel cannot show it (R7). Diagnose before remedying: see §C139',
      by((f) => f.outcome === 'translated' && !f.reviewable)
    )
  );
  // 🔴 ONLY THE FIGURES THIS RUN WOULD ACTUALLY PUBLISH. Measured on real chemistry ch04
  // before this line was narrowed: the work-list named 9 figures and ALL 9 were copies — an
  // entry nothing was ever going to mint, for a figure nothing was ever going to publish, so
  // the list was wrong for every row it printed.
  lines.push(
    ...nameList(
      'would need an image-mapping.json entry minted before publish',
      by((f) => f.outcome === 'translated' && f.mapping && f.mapping.status === 'mintable')
    )
  );
  // §C159 — the textless figures whose reader-facing copy this run replaces (live) or would
  // replace (dry). Named, because each is a reader-visible picture change that costs nothing
  // and so appears in no spend line.
  lines.push(
    ...(result.mode === 'live'
      ? nameList(
          'textless, recomposed from source artwork and published over the old copy (0 ISK)',
          by((f) => f.outcome === 'copied-textless' && f.published)
        )
      : nameList(
          'textless, would be recomposed from source artwork over its existing copy (0 ISK)',
          by(isRecomposableTextless)
        ))
  );
  // 🔴 AND THE ONES IT DECLINES, IN BOTH MODES. A textless figure with an embedded raster on a
  // mapped `.svg` row is refused (`isRecomposableTextless`: its text may be inside the bitmap),
  // and it would otherwise appear in no list at all — indistinguishable from a chapter that has
  // none. A later read-layer change that learns to see raster text turns exactly these into work.
  lines.push(
    ...nameList(
      'textless with an embedded raster, NOT recomposed (its text may be inside the image) — its existing copy keeps serving',
      by(
        (f) =>
          f.outcome === 'copied-textless' &&
          f.imageXObjects > 0 &&
          f.mapping &&
          f.mapping.status === 'mapped' &&
          path.extname(f.mapping.outputName || '') === '.svg'
      )
    )
  );
  // 🔴 THE COPIED FIGURES' OWN NUMBERS, BECAUSE THE ACCEPTANCE CRITERION IS ABOUT THEM AND A
  // BUCKET NAME CANNOT CARRY IT: "no figure lands in copied-* while carrying
  // formTextXObjects > 0 AND chars === 0" is a read-layer regression check, and reading it off
  // this report is what makes the criterion checkable rather than asserted. `classifyFigure`
  // routes exactly that pair to `unreadable-text`, so a line here showing `chars=0 formText>0`
  // means the classifier and this report have drifted.
  const copied = result.figures.filter((f) => f.outcome.startsWith('copied-'));
  if (copied.length) {
    lines.push(`  copied figures, with the counts the read layer produced (${copied.length}):`);
    for (const f of copied) {
      lines.push(
        `    ${f.outcome.padEnd(16)} chars=${f.chars} formText=${f.formTextXObjects} ` +
          `images=${f.imageXObjects} paint=${f.paintOps} ` +
          `held=${f.holds ? `${f.holds.verbatim}v/${f.holds.undecoded}u/${f.holds.missingFont}f` : '-'}` +
          `  ${f.basename}`
      );
    }
  }

  // 🔴 THE HOLDS THE READ LAYER COULD NOT RESOLVE, FOR EVERY OUTCOME — NOT ONLY `copied-*`.
  // The `held=` triple above is printed only inside the copied block, and the two holds that
  // mean something is BROKEN can occur in any bucket. Measured 2026-09-07 on
  // CNX_Chem_05_02_FoodLabel: 47 blocks / 28 sendable / 2 undecoded classifies `translated`
  // (correctly — `sendable > 0` is tested first), so neither the copied block nor the
  // `unreadable-text` NOTE could name it, and the composed SVG shipped two live `<text>`
  // elements reading `(cid:127) 5% or less` under VERDICT ok.
  // ⚠️ `missingFont` is REPORTED here and routed nowhere. It is a RESIDUE, not evidence — it
  // fires with a complete font table — so classifying on it would re-commit the plan's
  // `formTextXObjects > 0` error (216 of 216 false positives). A line is the honest shape.
  const unreadableHolds = result.figures.filter(
    (f) => f.holds && (f.holds.undecoded > 0 || f.holds.missingFont > 0)
  );
  if (unreadableHolds.length) {
    lines.push(
      `  blocks the read layer could not read (${unreadableHolds.length}) — never bought, ` +
        `so these labels ship in English:`
    );
    for (const f of unreadableHolds) {
      lines.push(
        `    ${f.outcome.padEnd(16)} ${f.holds.undecoded} undecodable, ` +
          `${f.holds.missingFont} missing-font of ${f.blocks} block(s)  ${f.basename}`
      );
    }
  }

  // §C140 ⑦ — glyphs the read layer repaired (figglyphs.GLYPH_REPAIRS), and those it held back.
  const fmt = (list, withTo) =>
    list.map((g) => `${g.count}× ${g.glyph}${withTo ? ` → ${g.to}` : ''}`).join(', ');
  const repairedGlyphs = result.figures.filter((f) => f.glyphs && f.glyphs.repaired.length);
  if (repairedGlyphs.length) {
    lines.push(
      `  glyphs repaired by the read layer — misread without a ToUnicode map (${repairedGlyphs.length}):`
    );
    for (const f of repairedGlyphs)
      lines.push(`    ${f.basename}  ${fmt(f.glyphs.repaired, true)}`);
  }
  const heldGlyphs = result.figures.filter(
    (f) => f.glyphs && (f.glyphs.unrepaired.length || f.glyphs.ambiguous.length)
  );
  if (heldGlyphs.length) {
    lines.push(
      `  glyphs NOT repaired — held back and not drawn; add a figglyphs entry only with a raster (${heldGlyphs.length}):`
    );
    for (const f of heldGlyphs) {
      lines.push(
        `    ${f.basename}  unrepaired ${fmt(f.glyphs.unrepaired, false) || '-'}  ` +
          `ambiguous ${fmt(f.glyphs.ambiguous, false) || '-'}`
      );
    }
  }

  // 🔴 `figure-prepare.py`'s WARNINGS, WHICH REACHED NOBODY. `rec.warnings` was written and
  // never read, and the child's stdout — where prepare prints the same facts as `!! …` lines
  // — is captured by `defaultSpawn` and used only on the failure path. The design's
  // Invariant 5 is "Warnings are surfaced, not swallowed"; this is where that happens.
  // ⚠️ EVERY WARNING, FOR EVERY OUTCOME, AND DELIBERATELY UNFILTERED. `unparsable content
  // stream …` — figure-prepare.py: "Silence there would mean a form whose English may still
  // be drawn, counted as clean" — lands on figures that classify `copied-*`, so keying this
  // on `translated` would silence it exactly where it matters.
  // ⚠️ THE VOLUME WAS MEASURED, NOT GUESSED: real efnafraedi-2e ch05, 24 figures → 35
  // warnings across 20 of them, of which **34 of 35 are `subset font …`**. That one benign
  // kind is 97% of the channel, and it is tempting to filter it here. Do not: the driver has
  // no severity information, `build_warnings` emits a flat list of strings, and a
  // benign-kinds enumeration maintained HERE would be a second copy of the producer's
  // vocabulary — drifting silently, in the direction that hides a warning. If a kind is ever
  // worth suppressing, suppress it in the PRODUCER, which knows what it means.
  const warned = result.figures.filter((f) => f.warnings && f.warnings.length);
  if (warned.length) {
    const total = warned.reduce((n, f) => n + f.warnings.length, 0);
    lines.push(
      `  figure-prepare.py warnings — ${total} across ${warned.length} figure(s), its own ` +
        `!! lines:`
    );
    for (const f of warned) lines.push(`    ${f.basename}: ${f.warnings.join('; ')}`);
  }

  // 🔴 §C140 ⑩ — THE RING GATE, NAMED BY FIGURE AND MASK ([USER] ruling Q4, 2026-09-15).
  // A refused candidate is the interesting line, not the healed one: it means the byte signature
  // still fires where nothing is visible, which is exactly what a later poppler change would turn
  // into a regression. Silence here would make that indistinguishable from a corpus with no
  // candidates at all — the repo's oldest failure shape.
  const ringed = result.figures.filter(
    (f) => (f.rings && f.rings.candidates) || (f.ringWarnings && f.ringWarnings.length)
  );
  if (ringed.length) {
    const healed = ringed.reduce((n, f) => n + ((f.rings && f.rings.approved.length) || 0), 0);
    const refused = ringed.reduce((n, f) => n + ((f.rings && f.rings.refused.length) || 0), 0);
    // §C140 ㊼ — a figure whose gate could not run is named here too, but a failed census never
    // learned whether it carries a candidate, so carriers are counted from the census and the
    // figures that could not be gated are counted apart (a figure can be both).
    const carriers = ringed.filter((f) => f.rings && f.rings.candidates).length;
    const unjudged = ringed.filter((f) => f.ringGateFailed).length;
    lines.push(
      `  soft-mask ring gate (§C140 ⑩) — ${carriers} figure(s) carry a ` +
        `candidate; ${healed} healed, ${refused} refused` +
        (unjudged ? `; ${unjudged} figure(s) could NOT be gated:` : ':')
    );
    for (const f of ringed) {
      if (f.rings && f.rings.approved.length) {
        lines.push(`    ${f.basename}: healed ${f.rings.approved.join(', ')}`);
      }
      for (const w of f.ringWarnings || []) lines.push(`    ${f.basename}: ${w}`);
    }
  }

  // 🔴 §C140 ② ③ ⑨ — THE COMPOSER'S NOTES, NAMED BY FIGURE AND BLOCK KEY. Each is a NOTE in the
  // verdict, never a failure, but a count gives an operator nothing to act on: the remedy for most
  // of them (a wrap point, a shorter word) is an editor's, in a panel keyed on the block key. Keys
  // are JSON-quoted because a block key carries `|` as its line separator and may carry commas.
  // ⚠️ `translated` figures only (`figuresWithComposeNote`), so each section names exactly the
  // figures its NOTE counts. An overflow may name no word (a line-count overhang) and a report
  // from an older composer carries no `axis`; neither is printed as `undefined`.
  const quoted = (s) => JSON.stringify(s);
  const pt = (n) => (Number.isFinite(n) ? n.toFixed(2) : String(n));
  const noteEntries = (list, format) =>
    figuresWithComposeNote(result.figures, list).flatMap((f) =>
      f.composeNotes[list].map((entry) => `${f.basename}: ${format(entry)}`)
    );
  lines.push(
    ...nameList(
      'formula formatting the composer could not place — drawn as plain text',
      noteEntries(
        'unformatted',
        (u) => `${quoted(u.key)} stretch ${quoted(u.stretch)} of ${quoted(u.token)} (${u.reason})`
      )
    )
  );
  lines.push(
    ...nameList(
      'labels drawn at the floor that overhang their space — an editor can shorten or re-break them',
      noteEntries('overflow', (o) => {
        // `block` is printed because twin labels share a key (flowchart's two `Molarity` cells)
        // and would otherwise print as two identical lines.
        const head = `${quoted(o.key)} block ${o.block} `;
        // A HEIGHT overhang's need is a glyph-box height, not a width: wrapping makes it worse.
        if (o.axis === 'height') {
          return `${head}glyph box needs ${pt(o.needPt)} pt, height budget ${pt(o.budgetPt)} pt (height)`;
        }
        const width =
          `${head}${o.word == null ? 'a line' : quoted(o.word)} needs ` +
          `${pt(o.needPt)} pt, budget ${pt(o.budgetPt)} pt${o.axis ? ` (${o.axis})` : ''}`;
        // A width entry whose glyph box also misses height names both (figlayout sets the pair).
        return o.heightNeedPt == null
          ? width
          : `${width}; glyph box needs ${pt(o.heightNeedPt)} pt, height budget ${pt(o.heightBudgetPt)} pt`;
      })
    )
  );
  lines.push(
    ...nameList(
      'English-kept numbers drawn with a decimal comma, by figure',
      figuresWithComposeNote(result.figures, 'localized').map(
        (f) => `${f.basename}: ${f.composeNotes.localized.map(quoted).join(', ')}`
      )
    )
  );
  lines.push(
    ...nameList(
      'container detection failed — these labels were laid out as open',
      noteEntries('containerErrors', (c) => `${quoted(c.key)} block ${c.block} — ${c.why}`)
    )
  );
  // §C140 ㊾ D5(a) — every label drawn from [USER]'s wording instead of the source's English, one
  // line per drawn occurrence (MattType draws `No` in three blocks). `figuresWithHeldValues`, not
  // `noteEntries`: a published textless recompose draws held labels too, and must be named here.
  // §C295 o18 (c) — each with its review status from the book's figure-label-status.json, read by
  // `heldLabelStatusOf`: provisional unless an entry recording the held value says confirmed.
  const { heldBlockValues = {}, labels: heldLabels = null } = result.heldStatus || {};
  const heldLines = figuresWithHeldValues(result.figures).flatMap((f) =>
    f.composeNotes.held.map((h) => {
      const s = heldLabelStatusOf(f.basename, h.key, heldBlockValues, heldLabels);
      const warn = s.note && heldLabels ? `  ⚠️ ${s.note}` : '';
      return `${f.basename}: ${quoted(h.key)} block ${h.block} — ${s.reviewStatus}${warn}`;
    })
  );
  lines.push(
    ...nameList("labels drawn from heldBlockValues ([USER]'s values), by figure", heldLines)
  );
  if (heldLines.length && !heldLabels) {
    lines.push(
      `  → no ${FIGURE_LABEL_STATUS_FILE} in this book, so each held label reads provisional`
    );
  }
  // §C295 blocker 9, Q3 (b) — the labels [USER] worded straight into sidecars: the lines
  // `figure-sidecar-rulings.js --check` prints, for this run's figures. Reported, never failed.
  const sl = result.sidecarLabelNotes;
  if (sl) {
    lines.push(
      ...nameList(`sidecar labels from ${FIGURE_LABEL_STATUS_FILE}, by figure`, [
        ...sl.superseded.map((line) => `superseded: ${line}`),
        ...sl.pending.map((line) => `pending: ${line}`),
      ])
    );
    if (sl.others > 0) {
      lines.push(
        `  → ${sl.others} other sidecar-label finding(s) for these figures: run node ` +
          `tools/figure-sidecar-rulings.js --book ${result.book} --check`
      );
    }
    if (sl.note) lines.push(`  → ${sl.note}`);
  }
  // §C140 '6' (G8) — the layout decisions no other list shows, one line per entry. An M1 shrink
  // names the size it shrank from (`step` does not change, G10); a rule this driver does not know
  // prints as its raw string, never as `undefined`.
  lines.push(
    ...nameList(
      "labels laid out on the source's own row breaks or rows, by figure",
      noteEntries('relaid', (e) => {
        const head = `${quoted(e.key)} block ${e.block} `;
        if (e.rule === 'source-breaks') {
          return (
            `${head}re-cut at the source's row breaks at ${pt(e.sizePt)} pt` +
            (e.shrunkFromPt == null ? '' : ` (shrunk from ${pt(e.shrunkFromPt)} pt)`)
          );
        }
        if (e.rule === 'source-rows')
          return `${head}on the source's own rows, lead ${pt(e.leadPt)} pt`;
        return `${head}${e.rule}`;
      })
    )
  );
  lines.push(
    ...nameList(
      'labels drawn below their source size (R-16), by figure',
      noteEntries(
        'belowSource',
        (e) =>
          `${quoted(e.key)} block ${e.block} drawn at ${pt(e.sizePt)} pt, source ${pt(e.sourcePt)} pt`
      )
    )
  );
  lines.push(
    ...nameList(
      "labels laid out without M1's source-anchored cuts (anchorExclusions), by figure",
      noteEntries(
        'anchorExcluded',
        (e) =>
          `${quoted(e.key)} block ${e.block} — ` +
          (e.changed ? 'M1 would have cut it differently' : 'M1 would have changed nothing')
      )
    )
  );
  // §C140 '6' R-5c2 — one line per label laid out in a source-aligned box.
  lines.push(
    ...nameList(
      "labels laid out in a box with the source's alignment (sourceAlignedBoxes), by figure",
      noteEntries('sourceAligned', (e) => `${quoted(e.key)} block ${e.block}`)
    )
  );
  // figure register ㉓ — one line per label labelPlacements drew.
  lines.push(
    ...nameList(
      "labels drawn where labelPlacements says ([USER]'s ruling), by figure",
      noteEntries(
        'placed',
        (e) => `${quoted(e.key)} block ${e.block} on ${e.lines} line(s) at ${pt(e.sizePt)} pt`
      )
    )
  );
  // §C140 '6' R-15a — `figuresWithArtworkEdits`, not `noteEntries`: a prepare fact, and a published
  // textless recompose is drawn on the edited artwork too. One line per OP, so the count is ops (every
  // section counts its lines); the verdict's NOTE counts figures.
  lines.push(
    ...nameList(
      "edits applied to the artwork by artworkEdits ([USER]'s edits), by figure",
      figuresWithArtworkEdits(result.figures).flatMap((f) =>
        f.artworkEdits.map((e) => `${f.basename}: ${e.op} on ${e.selected} object(s)`)
      )
    )
  );

  for (const rec of result.figures) {
    if (rec.outcome.startsWith('failed-')) {
      lines.push(`  ${rec.outcome}  ${rec.basename}: ${rec.reason}`);
    }
  }
  if (result.structureOnly.length) {
    lines.push(
      ...nameList(
        'in 02-structure but NOT in the CNXML — the extractor invented one',
        result.structureOnly
      )
    );
  }
  for (const w of result.enumerationWarnings) {
    lines.push(`  enumeration warning [${w.moduleId}] ${w.reason}: ${w.tag}`);
  }

  // §C140 ⑦ — WHAT A LIVE RUN WOULD BUY, IN BOTH MODES. `billable` is set only for a `translated`
  // figure with no sidecar (R8), counted by the translate leg's own de-duplication.
  // ⚠️ AN UNKNOWN BILLABLE SIZE IS NEVER SUMMED AS ZERO (`billableFrom`: "UNKNOWN, never zero").
  // The headline counts and adds only figures whose size is known, and says how many it could not.
  const unknownNote = (k) => (k > 0 ? ` (+${k} figure(s) whose billable size is UNKNOWN)` : '');
  const known = (f) => f.billable && f.billable.chars !== null;
  const billableList = (label, figs) => {
    const counted = figs.filter(known);
    const total = counted.reduce((n, f) => n + f.billable.chars, 0);
    return [
      '',
      `  ${label} ${counted.length} figure(s): ` +
        `${total} billable characters, est ${estimateIsk(total).toFixed(2)} ISK at list rate` +
        unknownNote(figs.length - counted.length),
      ...figs.map((f) =>
        f.billable.chars === null
          ? `    ${f.basename}  billable count UNKNOWN (${f.billable.error})`
          : `    ${f.basename}  ${f.billable.blocks} block(s), ${f.billable.chars} chars`
      ),
    ];
  };
  // ⚠️ A `--stale` refusal KEEPS `billable` (§C140 ㊴), so this list must exclude it by outcome or
  // it would name, as buyable, the very figures the run declined to buy.
  const buyable = result.figures.filter((f) => f.billable && f.outcome !== 'skipped-unbought');
  if (buyable.length) {
    lines.push(
      ...billableList(result.mode === 'dry-run' ? 'would buy' : 'buyable this run', buyable)
    );
  }
  // §C140 ㊴ — WHAT `--stale` DECLINED, AT ITS REAL SIZE. Read off the outcome the refusal set, so it
  // names exactly the SELECTED figures a run without `--stale` would send to the paid step. ⚠️ It
  // is not that run's whole bill: figures `--stale` did not select were never classified (see the
  // not-selected line), which is why the headline says what this run refused and claims no more.
  const refused = result.figures.filter((f) => f.outcome === 'skipped-unbought');
  if (refused.length) {
    lines.push(...billableList('--stale refused to buy', refused));
  }

  // 🔴 THE SPEND, AS A COUNT OVER THE RECORDS. `spent` is set at the paid spawn and nowhere
  // else, so this line cannot report a purchase that did not happen or hide one that did. It is
  // printed on a LIVE run only; a dry run's equivalent is the would-buy list above.
  // ⚠️ Its N is EVERY spent figure — never only the ones whose size is known, which would print
  // "1 figure(s)" for two purchases. Only the characters are limited to known sizes, so the line
  // says how many figures they cover. (The would-buy line's "+K" means figures IN ADDITION to its
  // N; this line's K is already inside N, hence its own wording.)
  if (result.mode === 'live') {
    const spent = result.figures.filter((f) => f.spent);
    const published = result.figures.filter((f) => f.published);
    lines.push('');
    const spentKnown = spent.filter(known);
    const spentChars = spentKnown.reduce((n, f) => n + f.billable.chars, 0);
    const spentUnknown = spent.length - spentKnown.length;
    lines.push(
      `  MT spawned for ${spent.length} figure(s), ${spentChars} billable characters` +
        (spentUnknown > 0
          ? ` (${spentKnown.length} counted; ${spentUnknown} figure(s) whose billable size is UNKNOWN)`
          : '') +
        ' — only a figure with NO sidecar is spendable'
    );
    lines.push(`  published ${published.length} figure(s) into ${result.bookDir}/media/`);
    lines.push(
      ...nameList(
        'bought this run',
        spent.map((f) => f.basename)
      )
    );
    const dropped = result.figures.filter((f) => f.droppedKeys.length);
    for (const f of dropped) {
      lines.push(
        `  ⚠️ ${f.basename}: the MT returned ${f.droppedKeys.length} empty value(s) ` +
          `(${f.droppedKeys.join(', ')}) — those labels ship in English`
      );
    }
    for (const f of result.figures.filter((g) => g.newlineKeys.length)) {
      lines.push(
        `  ⚠️ ${f.basename}: the MT returned ${f.newlineKeys.length} value(s) with a line break ` +
          `(${f.newlineKeys.join(', ')}) — each was minted with a space`
      );
    }
  }

  lines.push('');
  lines.push(result.verdict.ok ? 'VERDICT ok' : 'VERDICT needs a human');
  for (const reason of result.verdict.reasons) lines.push(`  ${reason}`);
  return lines.join('\n');
}

/**
 * @returns {Promise<number>} the exit code. 0 ok · 1 the run needs a human · 2 usage.
 */
export async function main(argv, deps = {}) {
  let args;
  try {
    args = parseCli(argv);
  } catch (err) {
    if (err instanceof CliError) {
      console.error(err.message);
      return 2;
    }
    throw err;
  }

  try {
    const result = await runFigures(args, deps);
    console.log(summarise(result));
    return result.verdict.ok ? 0 : 1;
  } catch (err) {
    console.error(`figure-run: ${err.message}`);
    return err instanceof CliError ? 2 : 1;
  }
}

/* c8 ignore start -- CLI wiring; the behaviour above is what the tests drive. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // 🔴 FAILURE DEFAULT, FIRST STATEMENT INSIDE THE GUARD. A promise that never settles holds no
  // handle, so Node's event loop empties and the process exits 0 having reached no verdict.
  // It sits inside the guard rather than at module scope because the test file IMPORTS this
  // module, and a top-level assignment would set vitest's own exit code to 1.
  process.exitCode = 1;
  // `process.exitCode`, never `process.exit()`: stdout to a pipe is asynchronous and an exit
  // after a write discards whatever is still queued, with the exit code still correct.
  process.exitCode = await main(process.argv.slice(2));
}
/* c8 ignore stop */
