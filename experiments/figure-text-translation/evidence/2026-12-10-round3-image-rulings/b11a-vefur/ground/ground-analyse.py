"""Pairs from ground-measure.mjs: what the white ground changes, per theme and per arm.

changed     pixels whose colour differs by more than 2 in any channel between built and control
shows       built pixels within 3 of the ground behind the drawing (the page or box colour showing through)
shows_ctrl  the same count in the control, i.e. before commit 3
maxdelta    the largest channel difference between built and control (how visible the ground is)
"""
import json, re, sys, collections
from PIL import Image, ImageChops

d = json.load(open(sys.argv[1])); shots = sys.argv[2]

def rgb(s):
    m = re.match(r'rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)', s or '')
    return tuple(round(float(x)) for x in m.groups()[:3]) + (float(m.group(4)) if m.group(4) else 1.0,) if m else None

def measure(a, b, ground):
    A = Image.open(f'{shots}/{a}').convert('RGB'); B = Image.open(f'{shots}/{b}').convert('RGB')
    diff = ImageChops.difference(A, B)
    px = A.width * A.height
    changed = sum(1 for p in diff.getdata() if max(p) > 2)
    maxdelta = max(max(p) for p in diff.getdata()) if px else 0
    near = lambda im: sum(1 for p in im.getdata() if ground and all(abs(p[k] - ground[k]) <= 3 for k in range(3)))
    return dict(px=px, changed=changed, maxdelta=maxdelta, shows=near(A), shows_ctrl=near(B))

rows = []
for r in d:
    if 'built' not in r: continue
    g = rgb(r['ground'])
    # The page background composited: an rgba row tint over the dark page is measured from the control's pixels instead
    m = measure(r['built'], r['ctrl'], g[:3] if g and g[3] == 1.0 else None)
    row = dict(theme=r['theme'], page=r['page'].split('/')[-1][:24], src=r['src'], arm=r['arm'], ground=r['ground'], groundOn=r['groundOn'], **m)
    if 'hoverBuilt' in r:
        h = measure(r['hoverBuilt'], r['hoverCtrl'], None)
        row.update(hover_changed=h['changed'], hover_maxdelta=h['maxdelta'], hoverRowBg=r['hoverRowBg'])
    rows.append(row)

json.dump(rows, open(sys.argv[3], 'w'), indent=1)
for theme in ('dark', 'light'):
    print(f'== {theme}')
    for arm in ('span-p', 'bare-p', 'span-td', 'bare-td'):
        rs = [r for r in rows if r['theme'] == theme and r['arm'] == arm]
        if not rs: continue
        svg = [r for r in rs if r['src'].endswith('.svg')]
        touched = [r for r in rs if r['changed']]
        frac = sorted(round(r['changed'] / r['px'], 2) for r in touched)
        print(f"  {arm:7s} {len(rs):2d} drawings ({len(svg)} SVG): ground changes {len(touched)}; changed share of box {frac[:3]}..{frac[-3:] if frac else ''}; "
              f"maxdelta {sorted(collections.Counter(r['maxdelta'] for r in touched).items())[-3:]}; "
              f"show-through built {sum(r['shows'] for r in rs)} px vs control {sum(r['shows_ctrl'] for r in rs)} px")
    grounds = collections.Counter((r['ground'], r['groundOn'].split('.')[0]) for r in rows if r['theme'] == theme)
    print('  grounds behind:', dict(grounds))
hov = [r for r in rows if 'hover_changed' in r]
print('== light, table rows hovered:', len(hov), 'drawings; ground changes', sum(1 for r in hov if r['hover_changed']),
      '; maxdelta', sorted(collections.Counter(r['hover_maxdelta'] for r in hov if r['hover_changed']).items()), '; row bg', collections.Counter(r['hoverRowBg'] for r in hov))
