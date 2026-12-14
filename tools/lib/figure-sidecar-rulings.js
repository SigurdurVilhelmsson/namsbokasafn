/**
 * figure-sidecar-rulings.js — which sidecar blocks hold a figure label [USER] ruled (§C295 blocker 9).
 *
 * [USER]'s answer to the sidecar-labels design, 2026-12-06: "Q1 (a), Q2 (a), Q3 (b), Q4 no, keep them
 * as the working layer". Nothing in a sidecar marks a ruling, so they are found from git history: a
 * block whose value differs from its sidecar's first add, last changed by a commit classified below.
 * Each becomes an entry under `sidecarLabels` in the book's figure-label-status.json (the reader and
 * the history-free check are in `figure-label-status.js`).
 *
 * The first add is the value the ruling replaced (`bought`). That holds because figure-run never
 * re-buys a figure that has a sidecar, and because every commit that ever changed one of chemistry's
 * ruled blocks is in RULING_COMMITS (measured 2026-12-06 over all 451 sidecars, the seven blocks
 * changed twice included). A block changed by any other commit is refused, unless its sidecar has a
 * `state`: then the change is the editors' layer, not a ruling, and it is listed instead.
 *
 * History is read without rename or copy following: chemistry's periodic-table sidecars are close
 * enough that `git log --follow` stitches one onto another and reads a sibling's first add as its own.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Every commit that wrote [USER]'s rulings into chemistry's sidecars, by full hash, with the origin of
 * the values it wrote (`SIDECAR_LABEL_ORIGINS` in figure-label-status.js). A new ruling made by
 * editing a sidecar is classified here, then recorded with `--write`.
 */
export const RULING_COMMITS = Object.freeze({
  // HetCats and Graphene: value-sheet rows D1-D4, authorised 2026-10-02.
  af04e63adfcfdf2ad3b1330123ca85fbcb27205d: 'value-sheet',
  // [USER]'s 2026-10-04 wording values for six figures.
  e52bde89a457e1f6676e5ce72c4943ab12e17064: 'review-answer',
  // ch05's ice pack gets chapter 11's ruling (INSTANT and SINGLE USE ONLY kept in English).
  '37681bf72d10a02b3af3964a98371597f796f3c9': 'carried',
  // §C140 '6' PR-B step 4: [USER]'s ruled values into six sidecars.
  a352061144e9e1cc93b16b81ef52b004325093f4: 'review-answer',
  // PR-B round 2, chunk 1: [USER]'s 2026-10-08 explicit wording answers.
  ea36477d69f82d3984d07d66659250618f3e7cd2: 'review-answer',
  // PR-B round 2, chunk 2: June's wording for six figures, with [USER]'s exceptions (ORIGIN_OVERRIDES).
  '215450bbc0d27629b09764ba80a287542eaff338': 'june-copies',
  // PR-B round 3: [USER]'s round-2 wording answers.
  '52df55194a1ecca5f60c57c2d1437e6417e844ac': 'review-answer',
  // §C140 ㉕: [USER] 2026-11-29, "go with your recommendations".
  '4e52722f06675b7e5531dac3815413a85a0001fb': 'recommendation-accepted',
  // Argon and copper aligned with potassium's ruling, on [USER]'s answer to the argon flag.
  b82685ccaf5e76b0fa60f296fc28ae9335caa002: 'carried',
  // [USER] 2026-12-12, the display-case rulings: every recommended wording accepted, and the line breaks
  // the placement rulings need.
  '2f6df4595f1bec16b196817af715bb5f2423ebca': 'recommendation-accepted',
  // The same rulings: a line break in the fuel cell's membrane label (its word is unchanged).
  bf542d78c29d39ce79d2b87f46eecfbecfc0ed5a: 'recommendation-accepted',
  // [USER] 2026-12-12, the five open faults ruled fix: a line break in three labels (no word is changed).
  dedd0dc82d9ea99cf4c9baea06a318ef89f8770b: 'recommendation-accepted',
  // [USER] 2026-12-13, sync decision 2 (the recommendation, "Mend both before the sync"): chapter 10's
  // table picture writes "etýlenglýkól" in one word, as the text does.
  ae5db627b90b1c873592b0f96c2d1cd198cb79d2: 'recommendation-accepted',
});

/**
 * Blocks whose origin differs from their commit's. 215450bbc wrote June's wording with [USER]'s
 * exceptions; its message names them, and these are those blocks (generated from the census, since
 * the keys carry `|`).
 *
 * An override gives a block its origin while its commit is the block's last change. It stays matched
 * once a later change (a reversal, an editor's) has moved past it, since its commit did change that
 * block, so a reversal stays green (§C295); one naming a block its commit never changed is refused.
 */
export const ORIGIN_OVERRIDES = Object.freeze({
  '215450bbc0d27629b09764ba80a287542eaff338': {
    CNX_Chem_07_06_molgeom: {
      'Electron pair|geometries:|0 lone pair': 'review-answer',
      '1 lone pair': 'review-answer',
      '2 lone pairs': 'review-answer',
      '3 lone pairs': 'review-answer',
      '4 lone pairs': 'review-answer',
      'Number of|electron|pairs': 'review-answer',
    },
    CNX_Chem_08_02_HybrdOrbit: {
      Hybridization: 'review-answer',
    },
    CNX_Chem_10_06_CrystalSys: {
      Tetragonal: 'review-answer',
      Rhombohedral: 'review-answer',
      Orthorhombic: 'review-answer',
      Triclinic: 'review-answer',
      Monoclinic: 'review-answer',
    },
  },
});

const own = (obj, key) => (obj && Object.hasOwn(obj, key) ? obj[key] : undefined);
const short = (sha) => String(sha).slice(0, 9);

/**
 * @typedef {{commit: string, blocks: Record<string,string>, state?: string}} SidecarRevision
 * @typedef {{value: string, reviewStatus: string, origin: string, commit: string, bought: string}} SidecarLabel
 */

/**
 * Derive a book's `sidecarLabels` from its sidecars' histories, merged with the entries already in
 * the file. A derived entry keeps an existing entry's reviewStatus only when it records the same
 * value, so a confirmation never passes to another wording. An existing entry is kept as it stands
 * when an editor's change has superseded it, or when it records the block's current value.
 *
 * That last case is how a reversal is made: the block and the entry's value change together, back to
 * provisional, in one commit, which keeps every check green. Until that commit is classified in
 * RULING_COMMITS the entry still names the ruling it reversed, so it is listed as pending; once it
 * is classified, `--write` names it as the entry's commit and origin (a reversal back to the bought
 * value included).
 * @param {Record<string, SidecarRevision[]>} histories  per figure basename, oldest first; the first
 *   is the sidecar's add, the last its current state
 * @param {{rulingCommits?: Record<string,string>, overrides?: object, existing?: Record<string, Record<string, SidecarLabel>>}} [opts]
 * @returns {{labels: Record<string, Record<string, SidecarLabel>>, refusals: string[], editorial: string[],
 *   pending: string[]}}  pending: entries recorded by hand whose last change the entry does not name
 */
export function deriveSidecarRulings(histories, opts = {}) {
  const { rulingCommits = RULING_COMMITS, overrides = ORIGIN_OVERRIDES, existing = {} } = opts;
  const labels = {};
  const refusals = [];
  const editorial = [];
  const pending = [];
  const usedOverrides = new Set();
  const put = (figure, key, entry) => {
    labels[figure] = labels[figure] || {};
    labels[figure][key] = entry;
  };

  for (const figure of Object.keys(histories).sort()) {
    const revisions = histories[figure];
    const first = revisions[0].blocks;
    const head = revisions[revisions.length - 1];
    const lastChange = {};
    const changedBy = new Map(); // block key -> the commits that changed it
    let prev = first;
    for (const r of revisions.slice(1)) {
      for (const key of Object.keys(r.blocks)) {
        if (r.blocks[key] !== own(prev, key)) {
          lastChange[key] = r.commit;
          if (!changedBy.has(key)) changedBy.set(key, new Set());
          changedBy.get(key).add(r.commit);
        }
      }
      prev = r.blocks;
    }
    // An override matches a block its commit changed at any point, not only last (§C295).
    for (const [key, commits] of changedBy) {
      for (const c of commits) {
        if (own(own(own(overrides, c), figure), key)) usedOverrides.add(`${c}\0${figure}\0${key}`);
      }
    }
    for (const [key, value] of Object.entries(head.blocks)) {
      const where = `${figure} "${key}"`;
      const ex = own(own(existing, figure), key);
      if (!Object.hasOwn(first, key)) {
        refusals.push(
          `${where}: the block is not in the sidecar's first add, so it has no bought value`
        );
        continue;
      }
      const bought = first[key];
      if (value === bought && !ex) continue;
      const commit = lastChange[key];
      const override = own(own(own(overrides, commit), figure), key);
      const origin = commit ? override || own(rulingCommits, commit) : undefined;
      const sameAsEntry = Boolean(ex) && ex.value === value;
      if (origin && (value !== bought || sameAsEntry)) {
        // A classified commit wrote the value: a ruling, or a reversal back to the bought value.
        const reviewStatus = sameAsEntry ? ex.reviewStatus : 'provisional';
        put(figure, key, { value, reviewStatus, origin, commit, bought });
      } else if (sameAsEntry) {
        // Recorded by hand with its block, such as a reversal: kept; its commit is named until classified.
        put(figure, key, ex);
        if (commit && commit !== ex.commit) {
          pending.push(
            `${where}: recorded by hand, and last changed by ${short(commit)}, which the entry does not ` +
              `name: classify ${short(commit)} in RULING_COMMITS and run --write`
          );
        }
      } else if (ex && head.state) {
        put(figure, key, ex); // superseded by the editors' layer; the drift check reports it
      } else if (ex && value === bought) {
        refusals.push(
          `${where}: the block is back to its bought value "${bought}", and the entry records ` +
            `"${ex.value}": restate or remove the entry`
        );
      } else if (head.state) {
        editorial.push(
          `${where}: "${value}", last changed by ${short(commit)} in a sidecar with state ` +
            `${head.state}: the editors' layer, not a ruling`
        );
      } else {
        refusals.push(
          `${where}: last changed by ${short(commit)}, a commit RULING_COMMITS does not classify ` +
            `(classify it with its origin, or record the entry by hand with its block)`
        );
      }
    }
  }

  for (const [figure, entries] of Object.entries(existing)) {
    const revisions = own(histories, figure);
    for (const key of Object.keys(entries)) {
      if (!revisions) {
        refusals.push(
          `${figure} "${key}": the file has an entry, and the book has no sidecar for ${figure}`
        );
      } else if (!Object.hasOwn(revisions[revisions.length - 1].blocks, key)) {
        refusals.push(
          `${figure} "${key}": the file has an entry, and the sidecar has no block for it`
        );
      }
    }
  }
  for (const [commit, figures] of Object.entries(overrides)) {
    for (const [figure, keys] of Object.entries(figures)) {
      for (const key of Object.keys(keys)) {
        if (!usedOverrides.has(`${commit}\0${figure}\0${key}`)) {
          refusals.push(
            `override for ${figure} "${key}" under ${short(commit)} matches no block that commit changed`
          );
        }
      }
    }
  }
  return {
    labels,
    refusals: refusals.sort(),
    editorial: editorial.sort(),
    pending: pending.sort(),
  };
}

const git = (repoRoot, args, input) =>
  execFileSync('git', args, { cwd: repoRoot, input, maxBuffer: 1 << 30 });

/**
 * True for a shallow clone, where every file's first commit is its current state and no ruling can
 * be read (CI clones one commit deep).
 * @param {string} repoRoot
 */
export function isShallowRepository(repoRoot) {
  return git(repoRoot, ['rev-parse', '--is-shallow-repository']).toString().trim() === 'true';
}

/**
 * Read `git cat-file --batch` output for the given `<commit>:<path>` specs.
 * @returns {(string|null)[]}  null for a path absent at that commit
 */
function readBlobs(repoRoot, specs) {
  if (specs.length === 0) return [];
  const buf = git(repoRoot, ['cat-file', '--batch'], `${specs.join('\n')}\n`);
  const blobs = [];
  let i = 0;
  for (let n = 0; n < specs.length; n += 1) {
    const nl = buf.indexOf(0x0a, i);
    const header = buf.subarray(i, nl).toString('utf8');
    i = nl + 1;
    if (header.endsWith(' missing')) {
      blobs.push(null);
      continue;
    }
    const size = Number(header.split(' ')[2]);
    blobs.push(buf.subarray(i, i + size).toString('utf8'));
    i += size + 1;
  }
  return blobs;
}

/**
 * Every tracked sidecar's committed history, oldest first. Reads committed history only: run it on
 * a tree whose sidecars are committed.
 * @param {string} repoRoot
 * @param {string} bookRel  the book folder relative to the repo, e.g. books/efnafraedi-2e
 * @returns {Record<string, SidecarRevision[]>}
 */
export function readSidecarHistories(repoRoot, bookRel) {
  const dir = path.posix.join(bookRel.split(path.sep).join('/'), 'figure-text');
  const tracked = new Set(
    git(repoRoot, ['ls-files', '-z', '--', dir])
      .toString('utf8')
      .split('\0')
      .filter((f) => f.endsWith('.is.json'))
  );
  const log = git(repoRoot, [
    'log',
    '--topo-order',
    '--reverse',
    '--no-renames',
    '--format=@%H',
    '--name-only',
    '--',
    dir,
  ]).toString('utf8');
  const commitsOf = new Map();
  let commit = null;
  for (const line of log.split('\n')) {
    if (line.startsWith('@')) commit = line.slice(1);
    else if (line && tracked.has(line)) {
      if (!commitsOf.has(line)) commitsOf.set(line, []);
      commitsOf.get(line).push(commit);
    }
  }
  const files = [...commitsOf.keys()].sort();
  const specs = files.flatMap((f) => commitsOf.get(f).map((c) => `${c}:${f}`));
  const blobs = readBlobs(repoRoot, specs);
  const histories = {};
  let at = 0;
  for (const file of files) {
    const basename = path.posix.basename(file, '.is.json');
    const revisions = [];
    for (const c of commitsOf.get(file)) {
      const text = blobs[at];
      at += 1;
      if (text === null) {
        throw new Error(
          `${file}: deleted at ${short(c)} and added again, so its first add is not the value a ruling replaced`
        );
      }
      const doc = JSON.parse(text);
      if (!doc || typeof doc.blocks !== 'object' || doc.blocks === null) {
        throw new Error(`${file} at ${short(c)}: no blocks object`);
      }
      revisions.push({ commit: c, blocks: doc.blocks, ...(doc.state ? { state: doc.state } : {}) });
    }
    histories[basename] = revisions;
  }
  return histories;
}
