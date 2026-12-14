"""#474 on live's own content: which drawings open in the figure viewer, per book and viewport.
Reads viewer.mjs's census of three builds (before = vefur main = live's code; after = #471's head,
holding #470; first = after with #474 merged, the first deploy's tree). Whether an image opens is
the build's own click rule applied to the sizes the browser reported in that build: the old rule
(drawn more than 100 px wide and high) for before and after, #474's opensInViewer for first. The
taps (TAPS run) are what confirms a rule by clicking.
usage: python3 -I viewersum.py <outdir> <summary.json> [<taps.json>]"""
import collections
import json
import random
import sys

d, dst = sys.argv[1], sys.argv[2]
taps_out = sys.argv[3] if len(sys.argv) > 3 else None
old = lambda i: i['w'] > 100 and i['h'] > 100
new = lambda i: (i['w'] > 100 and i['h'] > 35) or (i['nw'] > 100 and i['w'] < i['nw'] - 1)
RULE = {'before': old, 'after': old, 'first': new}


def load(build):
    recs = {}
    for line in open(f'{d}/viewer-{build}.jsonl', encoding='utf-8'):
        r = json.loads(line)
        k = (r['url'], r['setting'])
        if 'imgs' in r and not r.get('error'):
            recs[k] = r
        elif k not in recs:
            recs[k] = r
    return recs


B = {b: load(b) for b in RULE}
keys = sorted(set().union(*B.values()))
out = {'pages_expected': len(keys), 'not_covered': [], 'per': {}, 'newly_open': [], 'stops_open': [], 'old_rule_moved_by_470_471': [],
       'in_link_newly_open': [], 'cursor_mismatch_first': [], 'stays_shut_first': collections.Counter(), 'unloaded': []}
for k in keys:
    rs = {b: B[b].get(k) for b in RULE}
    if any(r is None or r.get('error') or 'imgs' not in r for r in rs.values()):
        out['not_covered'].append([*k, {b: (r or {}).get('error', 'missing')[:80] if (r is None or r.get('error') or 'imgs' not in r) else 'ok' for b, r in rs.items()}])
        continue
    url, setting = k
    book = url.split('/')[1]
    per = out['per'].setdefault(f'{book}|{setting}', collections.Counter())
    per['pages'] += 1
    idx = {b: {i['key']: i for i in rs[b]['imgs']} for b in RULE}
    for key, f in idx['first'].items():
        bf, af = idx['before'].get(key), idx['after'].get(key)
        per['images'] += 1
        if f['nw'] == 0:
            out['unloaded'].append([url, setting, key, f['src']])
            per['unloaded_first'] += 1
        if not f['visible']:
            per['hidden'] += 1
            continue
        ob, oa, of = (bf is not None and old(bf)), (af is not None and old(af)), new(f)
        per['open_before'] += ob
        per['open_after'] += oa
        per['open_first'] += of
        per['zoom_cursor_before'] += bool(bf and bf['cursor'] == 'zoom-in')
        per['zoom_cursor_first'] += f['cursor'] == 'zoom-in'
        if (f['cursor'] == 'zoom-in') != of:
            out['cursor_mismatch_first'].append([url, setting, key, f['src'], f['w'], f['h'], f['nw'], f['cursor']])
        if ob != oa:
            out['old_rule_moved_by_470_471'].append([url, setting, key, f['src'], bf and [bf['w'], bf['h']], af and [af['w'], af['h']]])
        if of and not ob:
            why = 'drawn 36-100 px high' if f['w'] > 100 and f['h'] > 35 else 'drawn smaller than its own picture'
            per['newly_open'] += 1
            per['newly_open: ' + why] += 1
            row = {'url': url, 'setting': setting, 'key': key, 'src': f['src'], 'w': f['w'], 'h': f['h'], 'nw': f['nw'], 'nh': f['nh'], 'why': why, 'inLink': f['inLink']}
            out['newly_open'].append(row)
            if f['inLink']:
                out['in_link_newly_open'].append(row)
        if ob and not of:
            out['stops_open'].append([url, setting, key, f['src'], bf['w'], bf['h'], f['w'], f['h'], f['nw']])
        if not of:
            band = 'drawn <=100 px wide' if f['w'] <= 100 else 'drawn <=35 px high'
            out['stays_shut_first'][f'{book}|{setting}|{band}'] += 1

out['per'] = {k: dict(v) for k, v in sorted(out['per'].items())}
out['stays_shut_first'] = dict(out['stays_shut_first'])
json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pages', len(keys), 'not covered', len(out['not_covered']), out['not_covered'][:3])
for k, v in out['per'].items():
    print(k, v)
print('newly open', len(out['newly_open']), '| in a link', len(out['in_link_newly_open']), '| stops opening', len(out['stops_open']),
      '| old rule moved by #470/#471', len(out['old_rule_moved_by_470_471']), '| cursor mismatch in first', len(out['cursor_mismatch_first']), '| unloaded', len(out['unloaded']))
print('stays shut in first', out['stays_shut_first'])

if taps_out:
    # a tap sample per book: newly opening (both reasons), staying shut, opening before (control), in a link
    rnd = random.Random(474)
    taps = []
    first_imgs = collections.defaultdict(list)
    for k in keys:
        r = B['first'].get(k)
        if r and 'imgs' in r and not r.get('error'):
            for i in r['imgs']:
                if i['visible'] and i['nw'] > 0:
                    first_imgs[(r['book'], k[1])].append((k[0], i))
    for (book, setting), items in sorted(first_imgs.items()):
        def pick(pred, n, cls):
            pool = [(u, i) for u, i in items if pred(i)]
            for u, i in rnd.sample(pool, min(n, len(pool))):
                taps.append({'url': u, 'setting': setting, 'key': i['key'], 'class': cls, 'src': i['src'], 'w': i['w'], 'h': i['h'], 'nw': i['nw']})
        pick(lambda i: new(i) and not old(i) and i['w'] > 100 and i['h'] > 35, 3, 'newly open: 36-100 px high')
        pick(lambda i: new(i) and not old(i) and not (i['w'] > 100 and i['h'] > 35), 3, 'newly open: drawn smaller than own picture')
        pick(lambda i: not new(i), 3, 'stays shut')
        pick(lambda i: old(i), 2, 'opened before too (control)')
        pick(lambda i: i['inLink'], 2, 'in a link')
    json.dump(taps, open(taps_out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('taps', len(taps), collections.Counter(t['class'] for t in taps))
