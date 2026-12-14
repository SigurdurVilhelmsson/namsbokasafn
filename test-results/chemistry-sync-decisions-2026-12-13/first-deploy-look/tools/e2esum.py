"""Compare two Playwright JSON reports by test NAME (file > describe > title), not by count.
usage: python3 -I e2esum.py <before.json> <first.json> <summary.json>"""
import collections
import json
import sys


def tests(path):
    rep = json.load(open(path, encoding='utf-8'))
    out = {}

    def walk(suite, trail):
        name = suite.get('title') or ''
        t2 = trail + ([name] if name and not name.endswith('.ts') else [])
        for spec in suite.get('specs', []):
            for t in spec.get('tests', []):
                res = t.get('results') or [{}]
                status = t.get('status')  # expected | unexpected | flaky | skipped
                key = ' > '.join([spec.get('file', ''), *t2, spec['title']])
                err = ''
                for r in res:
                    if r.get('error'):
                        err = (r['error'].get('message') or '')[:300]
                out[key] = {'status': status, 'result': res[-1].get('status'), 'error': err}
        for s in suite.get('suites', []):
            walk(s, t2)

    for s in rep.get('suites', []):
        walk(s, [])
    return out, rep.get('stats', {})


B, bs = tests(sys.argv[1])
F, fs = tests(sys.argv[2])
cls = lambda m: collections.Counter(v['status'] for v in m.values())
bad = lambda v: v['status'] in ('unexpected', 'flaky')
out = {
    'before': {'counts': dict(cls(B)), 'stats': bs},
    'first': {'counts': dict(cls(F)), 'stats': fs},
    'fail_in_first_only': sorted(k for k in F if bad(F[k]) and k in B and not bad(B[k])),
    'fail_in_before_only': sorted(k for k in B if bad(B[k]) and k in F and not bad(F[k])),
    'fail_in_both': sorted(k for k in F if bad(F[k]) and k in B and bad(B[k])),
    'only_in_first': {k: F[k]['status'] for k in sorted(set(F) - set(B))},
    'only_in_before': {k: B[k]['status'] for k in sorted(set(B) - set(F))},
    'skipped_first': sorted(k for k in F if F[k]['status'] == 'skipped'),
    'skipped_before': sorted(k for k in B if B[k]['status'] == 'skipped'),
    'errors': {k: {'before': B.get(k, {}).get('error', ''), 'first': F.get(k, {}).get('error', '')} for k in sorted(set(B) | set(F)) if bad(B.get(k, {'status': ''})) or bad(F.get(k, {'status': ''}))},
}
json.dump(out, open(sys.argv[3], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('before', out['before']['counts'], '| first', out['first']['counts'])
for k in ('fail_in_first_only', 'fail_in_before_only', 'fail_in_both'):
    print(k, len(out[k]))
    for x in out[k]:
        print('   ', x)
print('only in first:', collections.Counter(out['only_in_first'].values()))
for k, v in out['only_in_first'].items():
    if v != 'expected':
        print('   ', v, k)
print('only in before:', out['only_in_before'])
print('skipped before', len(out['skipped_before']), '| skipped first', len(out['skipped_first']))
for x in sorted(set(out['skipped_first']) ^ set(out['skipped_before'])):
    print('   skip differs:', x)
