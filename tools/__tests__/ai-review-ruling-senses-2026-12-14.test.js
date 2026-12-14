/**
 * The 2026-12-14 ruling set: cell's sense gloss gains one clause, that the subscript of the
 * cell-potential symbol is written cell, also where the machine translation has ker (avoid ker),
 * in [USER]'s wording of 2026-12-14. It carries [USER]'s answer to decision 3 of
 * 2026-12-13 (eindex → cell; test-results/chemistry-sync-decisions-2026-12-13/rulings.json, on
 * #1001's branch until it merges) into chapter 17's Fable re-request, at [USER]'s word of
 * 2026-12-14 after try 1 (run 20261214T111117Z-3c7986d4) kept ker in 9 of the 10 segments with
 * that subscript.
 *
 * Why the gloss, and not a row of its own: ruling matching reads only what a reader sees
 * (worklist.js matchesOccurrence → tokens.js visibleProse), which skips the inside of
 * `E[[sub:cell]]`. A row whose English is the subscript could never match, so it would never be
 * sent. The cell row reaches these requests through prose (cell reaction, half-cell), and the
 * trial sends its gloss with it (lib.mjs termOf). An `avoid: ker` on that row would contradict
 * its own target, and the compiler drops a competitor equal to the target.
 *
 * A sense lives in the exceptions file, so this set is compiled from a new exceptions file (the
 * 2026-11-02 file with cell's gloss changed) and the same base and four amendments files as
 * 2026-12-05. The 2026-12-05 set stays byte-pinned by its own test.
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  compileRulingSet,
  readInputs,
  serializeRulingSet,
} from '../ai-review/compile-ruling-set.js';
import { loadRulingSet } from '../ai-review/ruling-set.js';
import { segmentTerms } from '../../experiments/fable-editor-trial/lib.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = 'experiments/terminology-consistency/results';
const BASE_REL = `${DIR}/2026-10-11/ruling-set-after-stage1.json`;
const EXC02_REL = `${DIR}/2026-11-02/scope-exceptions-2026-11-02.json`;
const EXC14_REL = `${DIR}/2026-12-14/scope-exceptions-2026-12-14.json`;
const AMD_RELS = [
  `${DIR}/2026-10-29/amendments-2026-10-29.json`,
  `${DIR}/2026-10-30/amendments-2026-10-30.json`,
  `${DIR}/2026-11-01/amendments-2026-11-01.json`,
  `${DIR}/2026-12-05/amendments-2026-12-05.json`,
];
const SET05_REL = `${DIR}/2026-12-05/ruling-set-2026-12-05.json`;
const SET14_REL = `${DIR}/2026-12-14/ruling-set-2026-12-14.json`;
const ALLOWANCE_REL = 'experiments/fable-editor-trial/subscript-substitutions-2026-12-14.json';
const TRY1_README_REL = 'experiments/fable-editor-trial/runs/20261214T111117Z-3c7986d4/README.md';
const DECISION3_REL = 'test-results/chemistry-sync-decisions-2026-12-13/rulings.json';
const CLI = path.join(REPO, 'tools', 'ai-review', 'compile-ruling-set.js');

const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ruling = (set, enNorm) => set.rulings.find((r) => r.enNorm === enNorm);
const cellSense = (rel) => json(rel).senses.find((s) => s.enNorm === 'cell');
const set05 = () => json(SET05_REL);
const set14 = () => json(SET14_REL);
const compile14 = () => {
  const { base, exceptions, amendments } = readInputs(BASE_REL, EXC14_REL, AMD_RELS);
  return compileRulingSet(base, exceptions, amendments);
};

describe('the 2026-12-14 exceptions file', () => {
  it("is the 2026-11-02 file with one change: cell's gloss and its provenance", () => {
    const [a, b] = [json(EXC02_REL), json(EXC14_REL)];
    expect(b.exceptions).toEqual(a.exceptions);
    expect(b.senses.filter((s) => s.enNorm !== 'cell')).toEqual(
      a.senses.filter((s) => s.enNorm !== 'cell')
    );
    expect(b.senses.map((s) => s.enNorm)).toEqual(a.senses.map((s) => s.enNorm));
    const [ca, cb] = [cellSense(EXC02_REL), cellSense(EXC14_REL)];
    expect([cb.sense, cb.otherSenses, cb.status]).toEqual([ca.sense, ca.otherSenses, ca.status]);
    expect(b.about.startsWith(a.about)).toBe(true);
    expect(b.recordedAt).toBe('2026-12-14');
  });

  it('keeps the earlier gloss and adds one clause on the subscript: cell, avoid ker', () => {
    const [was, now] = [cellSense(EXC02_REL).gloss, cellSense(EXC14_REL).gloss];
    expect(now.startsWith(was)).toBe(true);
    const clause = now.slice(was.length);
    expect(clause).toContain('E[[sub:cell]]');
    expect(clause).toContain(
      'write that subscript as cell in the Icelandic, [[sub:cell]], also where the machine translation has [[sub:ker]] (avoid ker)'
    );
    expect(clause).toContain('avoid ker');
  });

  it('keeps the earlier source and glossBy, and adds where the clause comes from', () => {
    const [a, b] = [cellSense(EXC02_REL), cellSense(EXC14_REL)];
    expect(b.source.startsWith(a.source)).toBe(true);
    expect(b.glossBy.startsWith(a.glossBy)).toBe(true);
    for (const rel of [DECISION3_REL, ALLOWANCE_REL, TRY1_README_REL])
      expect(b.source).toContain(rel);
  });

  it('keeps the senses sorted by enNorm', () => {
    const names = json(EXC14_REL).senses.map((s) => s.enNorm);
    expect(names).toEqual([...names].sort());
  });
});

describe('the committed 2026-12-14 artifact', () => {
  it('re-compiling the committed inputs reproduces it byte for byte', () => {
    expect(serializeRulingSet(compile14())).toBe(read(SET14_REL));
  });

  it('loads through the loader', () => {
    expect(loadRulingSet(path.join(REPO, SET14_REL)).rulings.length).toBe(set14().rulings.length);
  });

  it('records its inputs by path and sha256: the new exceptions file, the same base and amendments', () => {
    const ref = (rel) => ({ path: rel, sha256: sha256(fs.readFileSync(path.join(REPO, rel))) });
    const c = set14();
    expect([c.base, c.exceptions, c.amendments]).toEqual([
      ref(BASE_REL),
      ref(EXC14_REL),
      AMD_RELS.map(ref),
    ]);
    expect([c.base, c.amendments]).toEqual([set05().base, set05().amendments]);
  });

  // Predicted before compiling: a gloss changes no headword, target, competitor, match or count.
  it('predicted delta against 2026-12-05: every count the same', () => {
    expect(set14().counts).toEqual(set05().counts);
  });

  it('changes no ruling but cell, and in cell nothing but the sense gloss', () => {
    const changed = set05()
      .rulings.filter((r) => JSON.stringify(r) !== JSON.stringify(ruling(set14(), r.enNorm)))
      .map((r) => r.enNorm);
    expect(changed).toEqual(['cell']);
    const strip = (r) => ({ ...r, sense: { ...r.sense, gloss: null } });
    expect(strip(ruling(set14(), 'cell'))).toEqual(strip(ruling(set05(), 'cell')));
    expect(ruling(set14(), 'cell').is).toBe('ker');
  });

  it('its sense note names the allowance and try 1, which exist here, and decision 3', () => {
    const note = set14().notes.find((n) => n.kind === 'sense' && n.enNorm === 'cell');
    for (const rel of [ALLOWANCE_REL, TRY1_README_REL]) {
      expect(note.source).toContain(rel);
      expect(fs.existsSync(path.join(REPO, rel))).toBe(true);
    }
    expect(note.source).toContain(DECISION3_REL);
  });
});

describe('what the Fable trial sends with it', () => {
  const rulingsOf = (rel) => loadRulingSet(path.join(REPO, rel)).rulings;
  const cellTerm = (rel, en) =>
    segmentTerms({ chapterDir: 'ch17', segments: [{ en }], rulings: rulingsOf(rel) }).find((t) =>
      t.en.includes('cell')
    );
  // 17.4's fs-idp47526144: the cell row matches through "overall cell reaction".
  const PROSE =
    'The positive value for cell potential indicates the overall cell reaction (see above) is spontaneous.';

  it('a segment with cell in its prose is sent the cell row with the new gloss; under 2026-12-05 the old one', () => {
    const [now, was] = [cellTerm(SET14_REL, PROSE), cellTerm(SET05_REL, PROSE)];
    expect([now.is, now.sense]).toEqual(['ker', cellSense(EXC14_REL).gloss]);
    expect([was.is, was.sense]).toEqual(['ker', cellSense(EXC02_REL).gloss]);
  });

  // The design premise: a subscript is not visible prose, so it matches no row of its own.
  it('control: a segment whose only cell is a subscript is sent no cell row, under either set', () => {
    const SUB_ONLY = '[[i:n]] = 6; [[i:Q]] = 1440; [[i:E]][[sub:cell]] = +1.97 V, spontaneous.';
    expect([cellTerm(SET14_REL, SUB_ONLY), cellTerm(SET05_REL, SUB_ONLY)]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe('CLI', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ruling-2026-12-14-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const compileTo = (exc, name) => {
    const out = path.join(tmp, name);
    const args = [CLI, '--base', BASE_REL, '--exceptions', exc];
    for (const a of AMD_RELS) args.push('--amendments', a);
    const r = spawnSync(process.execPath, [...args, '--out', out], { cwd: REPO, encoding: 'utf8' });
    return { r, text: r.status === 0 ? fs.readFileSync(out, 'utf8') : null };
  };

  it('writes the 2026-12-14 set from the new exceptions file, byte for byte', () => {
    const { r, text } = compileTo(EXC14_REL, 'ruling-set-2026-12-14.json');
    expect([r.status, r.stderr]).toEqual([0, '']);
    expect(text).toBe(read(SET14_REL));
  });

  it('control: the 2026-11-02 exceptions file with the same amendments gives the 2026-12-05 set', () => {
    const { r, text } = compileTo(EXC02_REL, 'ruling-set-2026-12-15.json');
    expect(r.status).toBe(0);
    expect(text).toBe(read(SET05_REL));
  });
});
