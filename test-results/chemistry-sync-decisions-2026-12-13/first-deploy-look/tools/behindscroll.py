"""Maths that showed whole on live's code and now sits partly behind a sideways scroll.
The cut detector (cutContent.ts) counts only what no scroll reaches, so it cannot see this class.
From the sweep's records: a maths box keyed '#X>mjx-container:i' whose element '#X' (the nearest
ancestor with an id, recorded in the same load) is a scroll box in the second build. Hidden = the
maths box's right edge past #X's right edge; whole on live = its right edge inside the column on
the first build, and inside #X's too where #X already clipped or scrolled there. Only loads that
succeeded in both builds count.
A FLOOR: maths that showed on live in the band between the column's edge and the outer clip's edge
counts as not whole there, so it is never counted here. 'examined_by_book' is, per book, every maths
box whose element is a scroll box in the second build: the denominator for a zero.
usage: python3 -I behindscroll.py <records.jsonl,...> <out.json>"""
import collections
import json
import sys

TOL = 1.0
good = lambda r: not r.get('error') and r.get('status') == 200 and bool(r.get('els'))
recs = collections.defaultdict(dict)
for path in sys.argv[1].split(','):
    for line in open(path, encoding='utf-8'):
        r = json.loads(line)
        slot = recs[(r['url'], r['setting'])]
        if r['build'] not in slot or good(r) or not good(slot[r['build']]):
            slot[r['build']] = r
newly, pairs = [], 0
examined = collections.Counter()
for (url, setting), p in sorted(recs.items()):
    b, a = p.get('before'), p.get('after')
    if not (b and a and good(b) and good(a)):
        continue
    pairs += 1
    colr_b = b['column'][0] + b['column'][1]
    for k, x in a['els'].items():
        if x[4]['t'] != 'mjx-container' or '>' not in k:
            continue
        box = a['els'].get(k.split('>')[0])
        if not box or box[4].get('ox') not in ('auto', 'scroll'):
            continue
        examined[url.split('/')[1]] += 1
        over = x[0] + x[2] - (box[0] + box[2])
        if over <= TOL:
            continue
        xb, boxb = b['els'].get(k), b['els'].get(k.split('>')[0])
        if not xb:
            continue
        # whole on live: inside the column, and inside its box too where that box already clipped or scrolled
        clips_b = bool(boxb) and boxb[4].get('ox') in ('auto', 'scroll', 'hidden', 'clip')
        whole_b = xb[0] + xb[2] <= colr_b + TOL and (not clips_b or xb[0] + xb[2] <= boxb[0] + boxb[2] + TOL)
        if whole_b:
            kind = 'appendix' if '/vidauki/' in url else 'chapter-end' if any(w in url for w in ('exercises', 'summary', 'key-', 'svarlykill')) else 'module'
            newly.append({'url': url, 'setting': setting, 'key': k, 'box': box[4]['t'], 'page_kind': kind, 'hidden_px': round(over, 1), 'width_before': xb[2], 'width_after': x[2]})
by = collections.Counter((n['setting'], n['url'].split('/')[1]) for n in newly)
kind = collections.Counter(f"{n['box']} on {n['page_kind']} pages" for n in newly)
out = {'pairs': pairs, 'newly_behind_scroll': len(newly), 'pages': len({(n['url'], n['setting']) for n in newly}),
       'by_setting_book': {f'{s}|{bk}': v for (s, bk), v in sorted(by.items())}, 'by_page_kind': dict(kind),
       'hidden_px': sorted(n['hidden_px'] for n in newly), 'examined_by_book': dict(examined),
       'distinct_boxes': len({(n['url'], n['key']) for n in newly}), 'distinct_pages': len({n['url'] for n in newly}), 'items': newly}
json.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print({k: v for k, v in out.items() if k not in ('items', 'hidden_px')})
h = out['hidden_px']
print('hidden px: n', len(h), 'min', h[:1], 'median', h[len(h) // 2:len(h) // 2 + 1], 'max', h[-1:], '<=5px', sum(1 for v in h if v <= 5))
