// Control: the committed sources with one expect cut by one character, and (second arm) with try 1 in m68822's history too.
import fs from 'node:fs';
import path from 'node:path';
const WT = process.argv[2];
const P = await import(path.join(WT, 'tools/promote-fable-layer.js'));
const base = JSON.parse(
  fs.readFileSync(path.join(WT, 'experiments/fable-editor-trial/layer-sources.json'), 'utf8')
);
const arm = (name, mutate) => {
  const s = structuredClone(base);
  mutate(s);
  try {
    const r = P.promoteFableLayer({ chapters: ['ch17'], dryRun: true, sources: s });
    console.log(name, '-> NO REFUSAL', r.replaced.length);
  } catch (e) {
    console.log(name, '-> refused:', e.message.slice(0, 300));
  }
};
arm('expect short by one char', (s) => {
  const e = s.segments['ch17/m68823'];
  const k = e.segments[0];
  e.expect[k] = e.expect[k].slice(0, -1);
});
arm('expect = the MT (ker) for m68824 auto-80', (s) => {
  s.segments['ch17/m68824'].expect['m68824:entry:auto-80'] = 'Δ[[i:G]] = −[[i:nFE]][[sub:ker]]';
});
arm('unchanged (positive control)', () => {});
