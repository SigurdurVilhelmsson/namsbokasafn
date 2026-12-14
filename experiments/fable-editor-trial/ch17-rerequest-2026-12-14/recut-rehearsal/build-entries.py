# Builds chapter 17's three `segments` entries for layer-sources.json from the runs' own answers.
# expect = each run's `fe` for the named segment; checked by sha256 against the acceptance records
# (17.3, 17.4) and, for 17.2, against its approved target. Usage: build-entries.py <worktree> <out.json> [--no-history] [--perturb]
import json, hashlib, sys, os
WT, OUT = sys.argv[1], sys.argv[2]
NO_HIST = '--no-history' in sys.argv; PERTURB = '--perturb' in sys.argv
T = os.path.join(WT, 'experiments/fable-editor-trial')
EV = os.path.join(T, 'ch17-rerequest-2026-12-14')
sha = lambda s: hashlib.sha256(s.encode('utf-8')).hexdigest()
targets = json.load(open(os.path.join(EV, 'targets.json')))
TRY1 = '20261214T111117Z-3c7986d4'
RUN = {'m68822': TRY1, 'm68823': '20261214T114255Z-192f83b4', 'm68824': '20261214T113732Z-02df9169'}
ACC = {'m68823': 'accept-17-3-20261214T114255Z-192f83b4.json', 'm68824': 'accept-17-4-20261214T113732Z-02df9169.json'}
def rows(run):
    return {r['segmentId']: r for r in map(json.loads, open(os.path.join(T, 'results', run, 'segments.jsonl')))}
entries, report = {}, []
for stem, run in RUN.items():
    ids = [t['id'] for t in targets if t['stem'] == stem]
    rr = rows(run)
    acc = {s['id']: s for s in json.load(open(os.path.join(EV, ACC[stem])))['segments']} if stem in ACC else {}
    expect = {}
    for i in ids:
        r = rr[i]
        assert r['status'] == 'edited' and r['markerProblem'] is None, (i, r['status'])
        fe = r['fe']
        if stem in ACC:
            a = acc.get(i)
            if a is not None:
                assert a['accepted'] and a['sha256'] == sha(fe) and a['text'] == fe, ('accept mismatch', i)
                how = 'accept ' + a['class']
            else:
                tgt = next(t['target'] for t in targets if t['id'] == i)
                assert fe == tgt, ('not in accept file and not equal to target', i); how = 'equals target'
        else:
            tgt = next(t['target'] for t in targets if t['id'] == i)
            assert fe == tgt, ('17.2 not equal to target', i); how = 'equals target'
        expect[i] = fe
        report.append((stem, i, how, sha(fe)[:12]))
    if PERTURB and stem == 'm68823':
        k = ids[0]; expect[k] = expect[k][:-1]
    e = {'run': run, 'segments': ids, 'expect': expect, 'reason': None}
    if stem != 'm68822' and not NO_HIST:
        e['history'] = [{'run': TRY1, 'segments': ids, 'reason': None}]
    e['reviewStatus'] = 'provisional'
    entries[f'ch17/{stem}'] = e
json.dump(entries, open(OUT, 'w'), ensure_ascii=False, indent=2)
for x in report: print(*x)
print('accept-file ids covered:', {s: sorted(set(a['id'] for a in json.load(open(os.path.join(EV, f)))['segments'])) == sorted(t['id'] for t in targets if t['stem'] == s) for s, f in ACC.items()})
