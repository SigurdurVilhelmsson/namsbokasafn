"""Pair the sweep's before/after records (same page, same setting) and summarise what #470 and
#471 change on live's own content. usage: python3 -I compare.py <sweep.jsonl> <summary.json>

A box "changed" when its left edge, width or height moved by more than TOL px; a box that only
moved down or up (its top) is "moved" and is explained by a height change above it. Images get
their ground from `bg`. Cuts are keyed on (what, sample, side), not on the clipping element's
label, because #471 changes the answer key's wrappers."""
import collections
import json
import re
import sys

TOL = 0.6
src, dst = sys.argv[1], sys.argv[2]
recs = collections.defaultdict(dict)
good = lambda r: not r.get('error') and r.get('status') == 200 and bool(r.get('els'))
for path in src.split(','):
    for line in open(path, encoding='utf-8'):
        r = json.loads(line)
        slot = recs[(r['url'], r['setting'])]
        # a good record is never replaced by a failed one (several files may hold the same load)
        # a later file's good record wins (a re-run); a failed one never replaces a good one
        if r['build'] not in slot or good(r) or not good(slot[r['build']]):
            slot[r['build']] = r

WHITE = {'rgb(255, 255, 255)', 'rgba(255, 255, 255, 1)', '#fff', 'white'}
norm_err = lambda e: re.sub(r'127\.0\.0\.1:44\d\d', 'HOST', re.sub(r'/_app/immutable/[^ )]+', '/_app/X', e))
cutkey = lambda c: (c['what'], c['sample'][:60], c['side'])


def content(x):
    pl = pr = 0.0
    if x[4].get('pi'):
        pl, pr = (float(v.replace('px', '')) for v in x[4]['pi'].split())
    return (x[0] + pl, x[2] - pl - pr)

out = {'pairs': 0, 'unpaired': [], 'load_errors': [], 'per_setting': {}, 'per_book': {}, 'new_cuts': [], 'fixed_cuts_by_setting': {},
       'new_console': collections.Counter(), 'changed_boxes': [], 'changed_by_tag': collections.Counter(),
       'img_white_light': {'before': 0, 'after': 0, 'gained': collections.Counter()}, 'img_dark': {'before_card': 0, 'after_card': 0, 'total': 0},
       'reading_areas': collections.Counter(), 'height_changes': [], 'only_in_one': [], 'style_changes': collections.Counter(), 'room_only': collections.Counter(), 'column_page_boxes': collections.Counter()}

for (url, setting), pair in sorted(recs.items()):
    if set(pair) != {'before', 'after'}:
        out['unpaired'].append([url, setting, sorted(pair)])
        continue
    b, a = pair['before'], pair['after']
    book = b['book']
    bad = [(side, r) for side, r in (('before', b), ('after', a)) if not good(r)]
    if bad:
        # not covered: counted nowhere below, listed here
        for side, r in bad:
            out['load_errors'].append([side, url, setting, r.get('status'), (r.get('error') or '')[:160], len(r.get('els') or {})])
        continue
    out['pairs'] += 1
    ps = out['per_setting'].setdefault(setting, {'pages': 0, 'cuts_before': 0, 'cuts_after': 0, 'pages_cut_before': 0, 'pages_cut_after': 0,
                                                 'new_cuts': 0, 'fixed_cuts': 0, 'pages_with_changed_boxes': 0, 'changed_boxes': 0, 'moved_only': 0})
    pb = out['per_book'].setdefault(book, {}).setdefault(setting, {'pages': 0, 'cuts_before': 0, 'cuts_after': 0, 'new_cuts': 0,
                                                                    'pages_with_changed_boxes': 0, 'changed_boxes': 0})
    ps['pages'] += 1
    pb['pages'] += 1
    cb = collections.Counter(cutkey(c) for c in b.get('cuts') or [])
    ca = collections.Counter(cutkey(c) for c in a.get('cuts') or [])
    for d in (ps, pb):
        d['cuts_before'] += sum(cb.values())
        d['cuts_after'] += sum(ca.values())
    ps['pages_cut_before'] += bool(cb)
    ps['pages_cut_after'] += bool(ca)
    new = ca - cb
    fixed = cb - ca
    ps['new_cuts'] += sum(new.values())
    pb['new_cuts'] += sum(new.values())
    ps['fixed_cuts'] += sum(fixed.values())
    for k, n in new.items():
        full = next(c for c in a['cuts'] if cutkey(c) == k)
        out['new_cuts'].append({'url': url, 'setting': setting, 'n': n, **full})
    for e in collections.Counter(map(norm_err, a.get('errors') or [])) - collections.Counter(map(norm_err, b.get('errors') or [])):
        out['new_console'][e] += 1
    out['reading_areas'][f"{b.get('readingAreas')}->{a.get('readingAreas')}"] += 1
    if abs((a.get('height') or 0) - (b.get('height') or 0)) > 1:
        out['height_changes'].append([url, setting, b.get('height'), a.get('height')])
    eb, ea = b.get('els') or {}, a.get('els') or {}
    only = sorted(set(eb) ^ set(ea))
    if only:
        out['only_in_one'].append([url, setting, len(set(eb) - set(ea)), len(set(ea) - set(eb)), only[:6]])
    changed_here = 0
    column_changed = b.get('column') != a.get('column') or b.get('readingAreas') != a.get('readingAreas')
    if column_changed:
        out.setdefault('column_changed', []).append([url, setting, b.get('column'), a.get('column'), b.get('readingAreas'), a.get('readingAreas')])
    for k in set(eb) & set(ea):
        xb, xa = eb[k], ea[k]
        tag = xb[4]['t']
        # judge the text area: the box less its inline padding (the ring's room changes only the clip box)
        cb_, ca_ = content(xb), content(xa)
        dl, dw = round(ca_[0] - cb_[0], 1), round(ca_[1] - cb_[1], 1)
        dh, dt = round(xa[3] - xb[3], 1), round(xa[1] - xb[1], 1)
        if (abs(xa[0] - xb[0]) > TOL or abs(xa[2] - xb[2]) > TOL) and abs(dl) <= TOL and abs(dw) <= TOL:
            out['room_only'][f'{setting}|{book}|{tag}'] += 1
        for prop in ('pi', 'ox', 'bg', 'fg', 'pad'):
            if xb[4].get(prop) != xa[4].get(prop):
                out['style_changes'][f"{setting}|{book}|{tag}|{prop}: {xb[4].get(prop)} -> {xa[4].get(prop)}"] += 1
        if (abs(dl) > TOL or abs(dw) > TOL or abs(dh) > TOL) and column_changed:
            out['column_page_boxes'][f'{setting}|{book}'] += 1
        elif abs(dl) > TOL or abs(dw) > TOL or abs(dh) > TOL:
            changed_here += 1
            out['changed_by_tag'][f'{setting}|{book}|{tag}'] += 1
            out['changed_boxes'].append({'url': url, 'setting': setting, 'key': k, 'tag': tag, 'dl': dl, 'dw': dw, 'dh': dh,
                                         'before': xb[:4], 'after': xa[:4], 'pi': [xb[4].get('pi'), xa[4].get('pi')], 'ox': [xb[4].get('ox'), xa[4].get('ox')],
                                         'src': xb[4].get('src')})
        elif abs(dt) > TOL:
            ps['moved_only'] += 1
        if tag == 'img':
            if setting == '390-dark':
                out['img_dark']['total'] += 1
                out['img_dark']['before_card'] += xb[4].get('bg') in WHITE
                out['img_dark']['after_card'] += xa[4].get('bg') in WHITE
            else:
                out['img_white_light']['before'] += xb[4].get('bg') in WHITE
                out['img_white_light']['after'] += xa[4].get('bg') in WHITE
                if xa[4].get('bg') in WHITE and xb[4].get('bg') not in WHITE:
                    out['img_white_light']['gained'][f'{setting}|{book}'] += 1
    ps['changed_boxes'] += changed_here
    pb['changed_boxes'] += changed_here
    ps['pages_with_changed_boxes'] += bool(changed_here)
    pb['pages_with_changed_boxes'] += bool(changed_here)

for k in ('new_console', 'changed_by_tag', 'reading_areas', 'style_changes', 'room_only', 'column_page_boxes'):
    out[k] = dict(sorted(out[k].items(), key=lambda kv: -kv[1]))
out['img_white_light']['gained'] = dict(out['img_white_light']['gained'])
json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
out['expected_pairs'] = len(recs)
out['images_per_book'] = {}
for (url, setting), pair in recs.items():
    r = pair.get('after')
    if r and good(r):
        out['images_per_book'][r['book']] = out['images_per_book'].get(r['book'], 0) + sum(1 for x in r['els'].values() if x[4]['t'] == 'img')
print('pairs measured', out['pairs'], 'of', len(recs), '| unpaired', len(out['unpaired']), '| not covered (a side failed)', len(out['load_errors']))
print('images seen per book (after, all settings):', out['images_per_book'])
for s, d in out['per_setting'].items():
    print(f"{s:20} {d}")
print('new cuts', len(out['new_cuts']), '| new console', sum(out['new_console'].values()), '| boxes changed', len(out['changed_boxes']),
      '| height changes', len(out['height_changes']), '| only-in-one', len(out['only_in_one']))
print('reading areas', out['reading_areas'])
print('img white (light settings)', out['img_white_light'], '| dark', out['img_dark'])

json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
