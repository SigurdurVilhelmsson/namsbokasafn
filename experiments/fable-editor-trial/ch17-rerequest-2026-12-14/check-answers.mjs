// Classify a chapter 17 segment run's answers against [USER]'s targets (page answers 2026-12-14:
// expect = "after": ruled words fixed now; other wording is read by [USER] before it lands).
//
// usage: node check-answers.mjs <trialRoot> <runId> <targets.json> [out.json]
//   classes, per named segment:
//     equals-target    the layer text equals the approved target word for word: may land
//     reword           every ruled index and electrode word is right, other wording differs: [USER] reads it
//     misses-ruling    edited, but an index or electrode word is not as ruled: never offered
//     refused          the marker check refused the edit: never offered
//     not-changed      Fable left it out (or no usable answer): never offered
// The ruled part is checked on the WHOLE sub-marker signature (sorted list of every sub body), so a kept
// "ker", an English "cathode" or an extra or missing index all fail, plus no word containing bakskaut or
// forskaut anywhere in the text. Exit 0 always once a verdict is written; 1 if it could not run.
import fs from 'node:fs';
import path from 'node:path';
process.exitCode = 1;
const [trialRoot, runId, targetsPath, outPath] = process.argv.slice(2);
const WT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..');
const { markerSignature } = await import(path.join(WT, 'experiments/fable-editor-trial/lib.mjs'));
const targets = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));
const rows = fs
  .readFileSync(path.join(trialRoot, 'results', runId, 'segments.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse);
const subsOf = (t) => markerSignature(t).filter((x) => x.startsWith('sub:'));
const ELECTRODE_WORD = /\p{L}*(bakskaut|forskaut)\p{L}*/giu;
const out = [];
for (const t of targets) {
  const r = rows.find((x) => x.key === t.id);
  let cls, detail = '';
  if (!r) {
    cls = 'not-changed';
    detail = 'no row: not sent by this run';
  } else if (r.status === 'refused-markers') {
    cls = 'refused';
    detail = r.markerProblem;
  } else if (r.status !== 'edited') {
    cls = 'not-changed';
    detail = r.status;
  } else {
    const want = JSON.stringify(subsOf(t.target)), got = JSON.stringify(subsOf(r.fe));
    const words = r.fe.match(ELECTRODE_WORD) ?? []; // whole text, marker bodies included
    if (want !== got || words.length) {
      cls = 'misses-ruling';
      detail = `indexes ${got}${want !== got ? ` (want ${want})` : ''}${words.length ? `; words ${words.join(',')}` : ''}`;
    } else cls = r.fe === t.target ? 'equals-target' : 'reword';
  }
  out.push({ id: t.id, stem: t.stem, class: cls, detail, fe: r?.fe ?? null, proposed: r?.proposed ?? null, target: t.target });
}
const tally = out.reduce((a, o) => ((a[o.class] = (a[o.class] ?? 0) + 1), a), {});
for (const o of out) console.log(o.class.padEnd(14), o.id.padEnd(44), o.detail);
console.log('tally', JSON.stringify(tally));
const bySection = {};
for (const o of out) (bySection[o.stem] ??= []).push(o.class);
for (const [stem, cs] of Object.entries(bySection)) {
  const ok = cs.filter((c) => c === 'equals-target' || c === 'reword').length;
  console.log(`${stem}: ${ok} of ${cs.length} offerable`);
}
if (outPath) fs.writeFileSync(outPath, JSON.stringify({ runId, tally, rows: out }, null, 1));
process.exitCode = 0;
