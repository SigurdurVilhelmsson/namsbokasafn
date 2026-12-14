"""Pick screenshot targets from compare.py's summary: per kind of change (element tag x what moved)
and per book, the largest example and one typical example, at the settings where they occur; plus
the answer-key column and the dark theme. Writes a shots.json for shots.mjs and a sidecar with each
pick's numbers. usage: python3 -I pick.py <summary.json> <shots.json>"""
import collections
import json
import re
import sys

s = json.load(open(sys.argv[1], encoding='utf-8'))
SWEEP = sys.argv[3].split(',') if len(sys.argv) > 3 else []
TOL = 0.6


def kind(c):
    moved = []
    if abs(c['dl']) > TOL:
        moved.append('left')
    if abs(c['dw']) > TOL:
        moved.append('width')
    if abs(c['dh']) > TOL:
        moved.append('height')
    return c['tag'] + ':' + '+'.join(moved)


groups = collections.defaultdict(list)
for c in s['changed_boxes']:
    book = c['url'].split('/')[1]
    groups[(kind(c), book)].append(c)

shots, meta = [], []
seen = set()


def add(c, why):
    sid = re.sub(r'[^a-z0-9]+', '-', f"{c['url'].split('/')[1][:4]}-{c['url'].split('/')[-2][:22]}-{c['setting']}-{c['tag']}-{len(shots)}".lower())
    k = (c['url'], c['setting'], c['key'])
    if k in seen:
        return
    seen.add(k)
    h = int(min(900, max(260, max(c['before'][3], c['after'][3]) + 160)))
    shots.append({'id': sid, 'url': c['url'], 'setting': c['setting'], 'key': c['key'], 'h': h})
    meta.append({'id': sid, 'why': why, **{x: c[x] for x in ('url', 'setting', 'key', 'tag', 'dl', 'dw', 'dh', 'before', 'after', 'pi', 'ox', 'src')}})


for (k, book), cs in sorted(groups.items()):
    size = lambda c: abs(c['dl']) + abs(c['dw']) + abs(c['dh'])
    cs = sorted(cs, key=size)
    # prefer the phone and the desktop default for the typical one, any setting for the largest
    add(cs[-1], f'{k} in {book}: largest of {len(cs)}')
    typical = [c for c in cs if c['setting'] in ('390', '1280')] or cs
    add(typical[len(typical) // 2], f'{k} in {book}: typical of {len(cs)}')

# the answer key's column (one reading area instead of two), top of the page
for url, setting, cb, ca, rb, ra in s.get('column_changed', [])[:0]:
    pass
ak = {}
for row in s.get('column_changed', []):
    url, setting = row[0], row[1]
    book = url.split('/')[1]
    if setting in ('390', '1280') and (book, setting) not in ak:
        ak[(book, setting)] = url
for (book, setting), url in sorted(ak.items()):
    sid = f'{book[:4]}-answer-key-{setting}'
    shots.append({'id': sid, 'url': url, 'setting': setting, 'key': None, 'y': 0, 'h': 900})
    meta.append({'id': sid, 'why': f'answer key column in {book} at {setting}', 'url': url, 'setting': setting})

# targeted: a cut that disappears on each paused book (the largest changed box of that tag on that page), and the
# dark theme's drawings inside paragraphs, which no card reaches in either build
TARGETS = [('/edlisfraedi-2e/kafli/04/4-7-frekari-notkun-a-logmalum-newtons-um-hreyfingu/', '390', 'mjx-container', 'physics display maths cut at 390 on live'),
           ('/edlisfraedi-2e/kafli/04/4-5-thverkraftur-spenna-og-onnur-daemi-um-krafta/', '390', 'mjx-container', 'physics display maths cut at 390 on live'),
           ('/orverufraedi/kafli/01/1-3-tegundir-orvera/', '390', 'p', 'microbiology reference with a long address cut at 390 on live'),
           ('/orverufraedi/kafli/05/5-2-snikjusveppir/', '390', 'p', 'microbiology long word cut at 390 on live'),
           ('/efnafraedi-2e/kafli/04/4-2-flokkun-efnahvarfa/', '390', 'mjx-container', 'chemistry maths cut at 390 on live')]
for url, setting, tag, why in TARGETS:
    cs = [c for c in s['changed_boxes'] if c['url'] == url and c['setting'] == setting and c['tag'] == tag]
    if cs:
        add(max(cs, key=lambda c: abs(c['dl']) + abs(c['dw']) + abs(c['dh'])), why)
    else:
        # the cut maths keeps its box and its paragraph becomes a scroll box, so find it by its overflow on live
        rec = {}
        for path in SWEEP:
            for line in open(path, encoding='utf-8'):
                if f'"url":"{url}"' in line and f'"setting":"{setting}"' in line:
                    r = json.loads(line)
                    if r.get('els'):
                        rec[r['build']] = r
        b0 = rec.get('before')
        if not b0:
            print('no record for', url, setting)
            continue
        colr = b0['column'][0] + b0['column'][1]
        over = [(x[0] + x[2] - colr, k, x) for k, x in b0['els'].items() if x[4]['t'] == tag and x[0] + x[2] > colr + 1]
        if not over:
            print('nothing past the column for', url, setting, tag)
            continue
        px, k, x = max(over)
        sid = re.sub(r'[^a-z0-9]+', '-', f"{url.split('/')[1][:4]}-{url.split('/')[-2][:22]}-{setting}-{tag}-cut-{len(shots)}".lower())
        shots.append({'id': sid, 'url': url, 'setting': setting, 'key': k, 'h': int(min(700, max(300, x[3] + 200)))})
        meta.append({'id': sid, 'why': f'{why}: {px:.0f} px past the column on live', 'url': url, 'setting': setting, 'key': k, 'tag': tag})
for sid, url, key in [('chem-dark-inpara-q3b', '/efnafraedi-2e/kafli/02/2-exercises/', '#fs-idm177730944>img:1'),
                      ('chem-dark-inpara-q4', '/efnafraedi-2e/kafli/02/2-exercises/', '#fs-idm171785904>img:0')]:
    shots.append({'id': sid, 'url': url, 'setting': '390-dark', 'key': key, 'h': 520})
    meta.append({'id': sid, 'why': 'dark theme: a drawing inside a paragraph, outside .media-inline, has no white card in either build', 'url': url, 'setting': '390-dark', 'key': key})
json.dump(shots, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump(meta, open(sys.argv[2].replace('.json', '.meta.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(shots), 'shots;', collections.Counter(m['why'].split(' in ')[0] for m in meta).most_common())
