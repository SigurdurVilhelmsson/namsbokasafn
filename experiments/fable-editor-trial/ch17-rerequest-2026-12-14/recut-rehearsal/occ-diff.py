# Per-occurrence diff of the three units' segments files, HEAD vs working tree; checks each changed occurrence against expect.
import json, re, subprocess, sys, os
WT = sys.argv[1]
src = json.load(open(os.path.join(WT, 'experiments/fable-editor-trial/layer-sources.json')))['segments']
def occ(text):
    parts = re.split(r'(<!-- SEG:[^ ]+ -->)', text); out = []; seen = {}
    for i in range(1, len(parts), 2):
        sid = parts[i][9:-4]; n = seen.get(sid, 0); seen[sid] = n + 1
        out.append(((sid, n), parts[i + 1].strip('\n')))
    return out
for stem in ['m68822', 'm68823', 'm68824']:
    f = f'books/efnafraedi-2e/02-mt-fable/ch17/{stem}-segments.is.md'
    old = occ(subprocess.run(['git', '-C', WT, 'show', 'HEAD:' + f], capture_output=True, text=True).stdout)
    new = occ(open(os.path.join(WT, f), encoding='utf-8').read())
    assert [k for k, _ in old] == [k for k, _ in new], 'occurrence list changed'
    exp = src[f'ch17/{stem}']['expect']
    changed = [(k, o, n) for (k, o), (_, n) in zip(old, new) if o != n]
    print(stem, 'occurrences', len(new), 'changed', len(changed))
    for (sid, n), o, nw in changed:
        print('  ', sid.split(':')[-1], '#%d' % n, 'equals expect' if exp.get(sid) == nw else 'NOT expect')
    named = set(exp)
    for (sid, n), t in new:
        if sid in named and n > 0:
            print('   second copy', sid.split(':')[-1], '#%d' % n, 'equals expect:', exp[sid] == t, '| subs:', re.findall(r'\[\[sub:([^\]]+)\]\]', t))
    unch = [sid for sid in named if not any(k == (sid, 0) for k, _, _ in changed)]
    print('   named but unchanged first copy:', unch)
