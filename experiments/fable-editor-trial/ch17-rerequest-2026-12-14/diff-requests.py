"""Diff a try 2 request body (--show-request) against the body try 1 actually sent for the same unit.
Strings holding JSON (the user content) are parsed and compared field by field.
usage: python3 -I diff-requests.py <try1 requests.jsonl> <unit e.g. m68823> <try2 request.json>"""
import json, sys

def load_try1(path, unit):
    for l in open(path, encoding='utf-8'):
        r = json.loads(l)
        key = r.get('customId') or r.get('key') or ''
        if f'/{unit}/' in key:
            return r.get('body') or r.get('params') or r
    raise SystemExit(f'no {unit} request in {path}')

def norm(o):
    if isinstance(o, str):
        t = o.strip()
        if t[:1] in '{[':
            try:
                return norm(json.loads(t))
            except ValueError:
                pass
        return o
    if isinstance(o, dict):
        return {k: norm(v) for k, v in o.items()}
    if isinstance(o, list):
        return [norm(v) for v in o]
    return o

def diff(a, b, path='$', out=None):
    out = [] if out is None else out
    if type(a) != type(b):
        out.append((path, a, b))
    elif isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                out.append((f'{path}.{k}', a.get(k, '<absent>'), b.get(k, '<absent>')))
            else:
                diff(a[k], b[k], f'{path}.{k}', out)
    elif isinstance(a, list):
        if len(a) != len(b):
            out.append((path + ' (length)', len(a), len(b)))
        for i, (x, y) in enumerate(zip(a, b)):
            diff(x, y, f'{path}[{i}]', out)
    elif a != b:
        out.append((path, a, b))
    return out

t1 = norm(load_try1(sys.argv[1], sys.argv[2]))
t2 = norm(json.load(open(sys.argv[3], encoding='utf-8')))
d = diff(t1, t2)
print(f'{sys.argv[2]}: {len(d)} difference(s) between try 1 as sent and try 2')
for p, x, y in d:
    print(' ', p)
    print('    try 1:', str(x)[:600])
    print('    try 2:', str(y)[:600])
