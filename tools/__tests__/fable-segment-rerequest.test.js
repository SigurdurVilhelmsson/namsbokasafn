/**
 * §C292's Fable segment re-request (design docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md):
 * the runner's `--segment` requests, built from the real chapter inputs. No test reaches the network,
 * and nothing is written under books/.
 *
 * The term rule is [USER]'s ruling of 2026-12-05 (design §5.1, option (i)): a segment request carries
 * every eligible ruling that matches a named occurrence, satisfied ones included, while a whole-unit
 * request keeps the work list's rule (a ruling only where the input breaks it, §C294). The
 * discriminating case is a title whose input already holds the ruled wording: the work list offers
 * nothing for it, so the re-request would reach Fable without the ruling it is meant to carry.
 *
 * No test here pins a ruled Icelandic value as current truth. [USER] ruled on 2026-12-05 that these
 * titles are provisional and must stay reversible
 * (docs/decisions/2026-12-05-chemistry-rulings-provisional-and-reversible.md), so the five segments
 * are keyed on their ENGLISH titles and each request must carry whatever the current set rules for
 * that title; the work-list control uses a ruling built to be satisfied; and one test shows that a
 * reversal, compiled as a retarget, reaches the request.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { validateRequestBody } from '../ai-review/harness.js';
import { loadRulingSet } from '../ai-review/ruling-set.js';
import {
  compileRulingSet,
  readInputs,
  serializeRulingSet,
} from '../ai-review/compile-ruling-set.js';
import {
  REPO_ROOT,
  MODEL,
  PROMPT_PATH,
  RULING_SET_PATH,
  DEFAULT_EFFORT,
  DEFAULT_MAX_TOKENS,
  TRIAL_RECORD,
  readPinnedInputs,
  buildRequests,
  unitSegments,
  markerSignature,
  parseSubscriptSubstitutions,
  loadSubscriptSubstitutions,
} from '../../experiments/fable-editor-trial/lib.mjs';
import { main, parseCli } from '../../experiments/fable-editor-trial/run-trial.mjs';
import { segmentRun } from './helpers/fable-segment-fixture.js';

/** Read the "then" English as the English now (fable-editor-trial.test.js's NO_HISTORY). */
const NO_HISTORY = {
  gitShow: (_commit, repoRel) => fs.readFileSync(path.join(REPO_ROOT, repoRel), 'utf8'),
};

/** §C292's five segments, by chapter, with the ENGLISH title each carries (the ruling's key). */
const LATTICE = 'Lattice Structures in Crystalline Solids';
const NOBLE = 'Occurrence, Preparation, and Properties of the Noble Gases';
const COLLOIDS = 'Solutions and Colloids';
const FIVE = {
  ch10: { 'm68773:title:auto-1': LATTICE, 'm68760:abstract-item:abstract-item-6': LATTICE },
  ch11: { 'chapter:title:ch11': COLLOIDS },
  ch18: { 'm68840:title:auto-1': NOBLE, 'm68828:abstract-item:abstract-item-12': NOBLE },
};

const tmpDirs = [];
const tmp = (name) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `fable-seg-${name}-`));
  tmpDirs.push(d);
  return d;
};
beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('network forbidden in tests');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

const prompt = () => fs.readFileSync(path.join(REPO_ROOT, PROMPT_PATH), 'utf8');
const rulingSet = () => loadRulingSet(RULING_SET_PATH);
const inputsCache = new Map();
const inputsOf = (ch) => {
  if (!inputsCache.has(ch)) inputsCache.set(ch, readPinnedInputs(ch, NO_HISTORY).inputs);
  return inputsCache.get(ch);
};
const build = (ch, extra) =>
  buildRequests({
    chapterDir: ch,
    inputs: inputsOf(ch),
    rulingSet: rulingSet(),
    prompt: prompt(),
    ...extra,
  });
const docOf = (req) => JSON.parse(req.body.messages[0].content);
/** The ruling a set holds for an English title, whatever Icelandic it currently rules. */
const rulingFor = (set, en) => set.rulings.find((r) => r.enNorm === en.toLowerCase());
/** Does the request carry the set's ruling for this English title, with its current target? */
const offers = (req, en, set = rulingSet()) => {
  const r = rulingFor(set, en);
  return docOf(req).terms.some((t) => t.en.includes(en) && t.is === r.is);
};
/** A copy of a loaded set whose ruling for `en` targets `is` instead (for a control). */
const withTarget = (set, en, is) => {
  const rulings = set.rulings.map((r) => (r.enNorm === en.toLowerCase() ? { ...r, is } : r));
  return { ...set, rulings, byId: new Map(rulings.map((r) => [r.id, r])) };
};
/** The text the trial sends for a segment occurrence (its input). */
const inputOf = (ch, stem, id) =>
  unitSegments(inputsOf(ch).find((u) => u.stem === stem)).find((s) => s.segmentId === id).is;
const booksStatus = () =>
  execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', 'books/'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });

describe('the ruling set the trial sends', () => {
  it('rules each of the three English titles (whatever Icelandic it currently rules)', () => {
    for (const en of [LATTICE, NOBLE, COLLOIDS]) {
      const r = rulingFor(rulingSet(), en);
      expect(r, `${RULING_SET_PATH} rules ${en}`).toBeDefined();
      expect([r.matchable, typeof r.is, r.is.length > 0]).toEqual([true, 'string', true]);
    }
  });
});

describe('buildRequests with segments', () => {
  it.each(Object.entries(FIVE))(
    '%s: one request per unit holding a named segment, keyed sNNN, carrying only those segments',
    (ch, named) => {
      const reqs = build(ch, { segments: Object.keys(named) });
      const stems = [...new Set(Object.keys(named).map((id) => id.split(':')[0]))];
      expect(reqs.map((r) => r.key).sort()).toEqual(
        stems.map((s) => `${ch}/${s === 'chapter' ? 'chapter-metadata' : s}/s001`).sort()
      );
      for (const r of reqs) {
        const sentIds = docOf(r).segments.map((s) => s.key.replace(/#\d+$/, ''));
        expect(sentIds.length).toBeGreaterThan(0);
        expect(sentIds.every((id) => id in named)).toBe(true);
        expect(docOf(r).segments.map((s) => s.key)).toEqual(r.keys);
        expect(
          validateRequestBody(r.body, {
            model: MODEL,
            effort: DEFAULT_EFFORT,
            maxTokens: DEFAULT_MAX_TOKENS,
          })
        ).toEqual([]);
      }
    }
  );

  it.each(Object.entries(FIVE))(
    '%s: every segment request carries its title ruling, satisfied or not (option (i))',
    (ch, named) => {
      const reqs = build(ch, { segments: Object.keys(named) });
      for (const [id, en] of Object.entries(named)) {
        const req = reqs.find((r) => docOf(r).segments.some((s) => s.key.startsWith(id)));
        expect(offers(req, en), `${id} offered the set's ruling for ${en}`).toBe(true);
      }
    }
  );

  // The control that makes the line above mean something, built so it holds whatever is ruled: a
  // ruling whose target IS the input's current text is satisfied, and the work list's rule (a
  // whole-unit request) offers nothing for it, while a segment request still carries it.
  it('control: a satisfied ruling reaches a segment request but not a whole-unit request', () => {
    const id = 'chapter:title:ch11';
    const satisfied = withTarget(rulingSet(), COLLOIDS, inputOf('ch11', 'chapter-metadata', id));
    const seg = build('ch11', { segments: [id], rulingSet: satisfied });
    const whole = build('ch11', { modules: ['chapter-metadata'], rulingSet: satisfied });
    expect(seg.some((r) => offers(r, COLLOIDS, satisfied))).toBe(true);
    expect(whole.some((r) => offers(r, COLLOIDS, satisfied))).toBe(false);
  });

  it('control: a departing ruling reaches both kinds of request', () => {
    const id = 'chapter:title:ch11';
    const departing = withTarget(rulingSet(), COLLOIDS, 'Eitthvað allt annað');
    const seg = build('ch11', { segments: [id], rulingSet: departing });
    const whole = build('ch11', { modules: ['chapter-metadata'], rulingSet: departing });
    expect(seg.some((r) => offers(r, COLLOIDS, departing))).toBe(true);
    expect(whole.some((r) => offers(r, COLLOIDS, departing))).toBe(true);
  });

  // A reversal is a new amendments file compiled into a new set (the decision record above); the
  // re-request must then carry the new wording and not the old. Compiled in memory: nothing written.
  it('a reversed title, compiled as a retarget, reaches the request in place of the old wording', () => {
    const DIR = 'experiments/terminology-consistency/results';
    const { base, exceptions, amendments } = readInputs(
      `${DIR}/2026-10-11/ruling-set-after-stage1.json`,
      `${DIR}/2026-11-02/scope-exceptions-2026-11-02.json`,
      [
        `${DIR}/2026-10-29/amendments-2026-10-29.json`,
        `${DIR}/2026-10-30/amendments-2026-10-30.json`,
        `${DIR}/2026-11-01/amendments-2026-11-01.json`,
        `${DIR}/2026-12-05/amendments-2026-12-05.json`,
      ]
    );
    const old = rulingFor(rulingSet(), COLLOIDS).is;
    const reversal = {
      about: 'test only: a reversed ch11 title',
      recordedAt: '2027-01-01', // later than every real input: one amendments file per date
      record: 'docs/decisions/2026-12-05-chemistry-rulings-provisional-and-reversible.md',
      amendments: [
        {
          op: 'retarget',
          enNorm: COLLOIDS.toLowerCase(),
          from: old,
          to: 'Lausnir og prófunarorð',
          decision: 'test only',
        },
      ],
    };
    const compiled = compileRulingSet(base, exceptions, [
      ...amendments,
      { path: 'test/reversal.json', text: Buffer.from(JSON.stringify(reversal)) },
    ]);
    const file = path.join(tmp('reversal'), 'ruling-set.json');
    fs.writeFileSync(file, serializeRulingSet(compiled));
    const reversed = loadRulingSet(file);
    const reqs = build('ch11', { segments: ['chapter:title:ch11'], rulingSet: reversed });
    const terms = reqs.flatMap((r) => docOf(r).terms).filter((t) => t.en.includes(COLLOIDS));
    // a lowercase test word: the compiler refuses a target with an inner capital as unmatchable
    expect(terms.map((t) => [t.is, t.avoid])).toEqual([['Lausnir og prófunarorð', [old]]]);
    expect(old).not.toBe('Lausnir og prófunarorð');
  });

  it("sends each unit's whole English as context, as a whole-unit request does", () => {
    const seg = build('ch10', { segments: ['m68773:title:auto-1'] });
    const whole = build('ch10', { modules: ['m68773'] });
    expect(docOf(seg[0]).englishContext).toBe(docOf(whole[0]).englishContext);
    expect([docOf(seg[0]).module, docOf(seg[0]).chapter]).toEqual(['m68773', 'ch10']);
  });

  // Keyed on the English forms AND the target: two rulings may share a target (diffract and
  // diffraction both carry one), so the target alone does not name a ruling.
  it('every term it sends is one the set rules, in the trial shape', () => {
    const key = (en, is) => JSON.stringify([en, is]);
    const ruled = new Set(rulingSet().rulings.map((r) => key(r.en, r.is)));
    let checked = 0;
    for (const r of build('ch10', { segments: Object.keys(FIVE.ch10) })) {
      for (const t of docOf(r).terms) {
        checked += 1;
        expect(ruled.has(key(t.en, t.is)), `${t.en} → ${t.is}`).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('refuses a segment id no unit of the chapter holds', () => {
    expect(() => build('ch10', { segments: ['m68773:title:auto-1', 'm00000:para:nope'] })).toThrow(
      /no such segment in ch10: m00000:para:nope/
    );
  });

  it('refuses segments beside modules', () => {
    expect(() => build('ch10', { segments: ['m68773:title:auto-1'], modules: ['m68773'] })).toThrow(
      /segments or modules, not both/
    );
  });
});

describe('the CLI', () => {
  it('takes --segment more than once', () => {
    expect(parseCli(['--segment', 'a', '--segment', 'b']).segments).toEqual(['a', 'b']);
    expect(parseCli([]).segments).toBe(null);
  });

  it('refuses --segment beside --module', () => {
    expect(() => parseCli(['--segment', 'a', '--module', 'm68773'])).toThrow(
      /--segment or --module, not both/
    );
  });

  it('prints the segment plan for free and sends nothing', async () => {
    const out = [];
    const code = await main(
      [
        '--chapter',
        'ch10',
        '--segment',
        'm68773:title:auto-1',
        '--segment',
        'm68760:abstract-item:abstract-item-6',
      ],
      { stdout: { write: (s) => out.push(s) }, inputOptions: NO_HISTORY }
    );
    const text = out.join('');
    expect(code, text).toBe(0);
    expect(text).toMatch(/ch10\/m68773\/s001 +1 segments/);
    expect(text).toMatch(/ch10\/m68760\/s001 +1 segments/);
    expect(text).toMatch(/2 requests, 2 segments/);
    expect(text).toMatch(/dry run: nothing sent/);
  });
});

/** A mock transport that answers every request with no edits (a usable, empty answer). */
function emptyTransport() {
  let version = null;
  return {
    anthropicVersion: () => version,
    sdk: () => ({ name: '@anthropic-ai/sdk', version: 'mock' }),
    async countTokens() {
      version = '2026-10-21';
      return { input_tokens: 1000 };
    },
    async send() {
      version = '2026-10-21';
      return {
        id: 'msg_mock',
        type: 'message',
        role: 'assistant',
        model: MODEL,
        content: [{ type: 'text', text: JSON.stringify({ edits: [] }) }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 10 },
      };
    },
  };
}

async function mockRun(args) {
  const records = tmp('records');
  const out = [];
  const git = (a) => {
    if (a[0] === 'ls-files') return 'tracked\0';
    if (a[0] === 'status') return '';
    throw new Error(`unexpected git ${a.join(' ')}`);
  };
  const code = await main([...args, '--records', records, '--yes'], {
    stdout: { write: (s) => out.push(s) },
    git,
    inputOptions: NO_HISTORY,
    transport: emptyTransport(),
    harness: {
      harnessCommit: () => 'c'.repeat(40),
      harnessDirty: () => false,
      sleep: async () => {},
    },
  });
  const text = out.join('');
  const runDir = /^records: (\S+)$/m.exec(text)?.[1];
  const trial = runDir
    ? JSON.parse(fs.readFileSync(path.join(runDir, TRIAL_RECORD), 'utf8'))
    : null;
  return { code, text, trial };
}

describe('the trial record names what a run selected and its term rule', () => {
  it('a segment run records its segments and the all-matching rule', async () => {
    const before = booksStatus();
    const { code, text, trial } = await mockRun([
      '--chapter',
      'ch11',
      '--segment',
      'chapter:title:ch11',
    ]);
    expect(code, text).toBe(0);
    expect([trial.segments, trial.termsRule, trial.modules]).toEqual([
      ['chapter:title:ch11'],
      'all-matching',
      null,
    ]);
    expect(trial.requests.map((r) => r.key)).toEqual(['ch11/chapter-metadata/s001']);
    expect(booksStatus()).toBe(before);
  });

  it('control: a whole-unit run records the work-list rule and no segments', async () => {
    const { code, text, trial } = await mockRun([
      '--chapter',
      'ch11',
      '--module',
      'chapter-metadata',
    ]);
    expect(code, text).toBe(0);
    expect([trial.segments, trial.termsRule, trial.modules]).toEqual([
      null,
      'work-list',
      ['chapter-metadata'],
    ]);
  });
});

// A subscript allowance: a dated file naming exact subscript substitutions for the listed segments of
// one re-request (chapter 17's, of decisions 2 and 3). The validator is tested on made-up values; the
// dated file is a frozen artifact, so the tests below read its values from it and never restate one.
const CH17_SUBS = 'experiments/fable-editor-trial/subscript-substitutions-2026-12-14.json';
/** The input with every subscript the allowance names substituted, as the allowance's own values. */
const substituted = (input, subs) =>
  input.replace(/\[\[sub:([^[\]]*)\]\]/g, (m, body) =>
    Object.hasOwn(subs, body) ? `[[sub:${subs[body]}]]` : m
  );

describe('a subscript allowance', () => {
  const good = {
    schema: 'fable-subscript-substitutions/1',
    record: 'r',
    substitutions: { foo: 'bar' },
    segments: ['m1:para:a'],
  };
  it('parses a well-formed one', () => {
    expect(parseSubscriptSubstitutions(good)).toEqual({
      record: 'r',
      substitutions: { foo: 'bar' },
      segments: ['m1:para:a'],
    });
  });
  it('refuses a malformed one', () => {
    for (const [bad, re] of [
      [{ ...good, schema: 'x' }, /schema/],
      [{ ...good, record: '' }, /record/],
      [{ ...good, substitutions: {} }, /substitutions/],
      [{ ...good, substitutions: { foo: '' } }, /empty/],
      [{ ...good, substitutions: { foo: 'foo' } }, /itself/],
      [{ ...good, substitutions: { foo: 'bar', bar: 'baz' } }, /chain/],
      [{ ...good, substitutions: { 'f]o': 'bar' } }, /character/],
      [{ ...good, substitutions: { foo: 'b|r' } }, /character/],
      [{ ...good, segments: [] }, /segments/],
      [{ ...good, segments: ['a', 'a'] }, /twice/],
    ]) {
      expect(() => parseSubscriptSubstitutions(bad), JSON.stringify(bad)).toThrow(re);
    }
  });
  it('the dated chapter 17 file loads, and each segment it lists carries a subscript it names', () => {
    const subs = loadSubscriptSubstitutions(CH17_SUBS);
    expect(subs.path).toBe(CH17_SUBS);
    expect(subs.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const id of subs.segments) {
      const input = inputOf('ch17', id.split(':')[0], id);
      const named = markerSignature(input).filter(
        (x) => x.startsWith('sub:') && Object.hasOwn(subs.substitutions, x.slice(4))
      );
      expect(named.length, id).toBeGreaterThan(0);
    }
  });
});

describe('the CLI with --sub-substitutions', () => {
  it('refuses it without --segment', () => {
    expect(() => parseCli(['--sub-substitutions', CH17_SUBS])).toThrow(/--segment/);
    expect(() => parseCli(['--module', 'm68824', '--sub-substitutions', CH17_SUBS])).toThrow(
      /--segment/
    );
  });
  it('refuses a named segment the allowance does not list', async () => {
    await expect(
      main(
        [
          '--chapter',
          'ch17',
          '--segment',
          'm68824:para:fs-idp101579952',
          '--sub-substitutions',
          CH17_SUBS,
        ],
        { stdout: { write() {} }, inputOptions: NO_HISTORY }
      )
    ).rejects.toThrow(/does not list/);
  });
  it('a run records the allowance it used; control: a run without one records none', async () => {
    const id = 'm68824:entry:auto-80';
    const a = await mockRun([
      '--chapter',
      'ch17',
      '--segment',
      id,
      '--sub-substitutions',
      CH17_SUBS,
    ]);
    expect(a.code, a.text).toBe(0);
    expect(a.trial.subscriptSubstitutions).toEqual(loadSubscriptSubstitutions(CH17_SUBS));
    const b = await mockRun(['--chapter', 'ch17', '--segment', id]);
    expect(b.code, b.text).toBe(0);
    expect(b.trial.subscriptSubstitutions).toBe(null);
  });
});

describe('a re-request carrying an allowance, through the runner, promote and report', () => {
  it('admits the substitution it names; control: the same answer without it is refused', async () => {
    const subs = loadSubscriptSubstitutions(CH17_SUBS);
    const id = 'm68824:entry:auto-80';
    const input = inputOf('ch17', 'm68824', id);
    const answer = substituted(input, subs.substitutions);
    expect(answer).not.toBe(input); // the answer really changes a subscript
    const root = tmp('root');
    const rowsOf = (runId) =>
      fs
        .readFileSync(path.join(root, 'results', runId, 'segments.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
    const run = (extraArgs) =>
      segmentRun({
        trialRoot: root,
        chapter: 'ch17',
        segments: [id],
        edits: { [id]: answer },
        recordsDir: tmp('records'),
        inputOptions: NO_HISTORY,
        extraArgs,
      });
    const before = booksStatus();
    const withIt = await run(['--sub-substitutions', CH17_SUBS]);
    const without = await run([]);
    expect(rowsOf(withIt).map((r) => [r.status, r.fe])).toEqual([['edited', answer]]);
    expect(rowsOf(without).map((r) => [r.status, r.fe])).toEqual([['refused-markers', input]]);
    expect(booksStatus()).toBe(before);
  }, 60_000);
});
