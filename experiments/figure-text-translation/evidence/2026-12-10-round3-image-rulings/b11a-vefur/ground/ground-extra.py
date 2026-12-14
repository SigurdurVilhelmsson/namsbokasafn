"""Two counts §5 quotes, from ground-measure.mjs's screenshots (kept off-repo; their names are in ground-measure.json).

(a) White artwork: in each light-theme control screenshot (ground forced transparent, the state before the commit),
    count the pixels whose three channels are all >= 253. The page, rgb(247, 244, 239), and an even table row,
    rgb(249, 249, 249), are never that bright, so a count above 0 is white the drawing paints itself.
(b) Ex100602's light pair: the largest difference between its built and control screenshots, as captured and after the
    best vertical shift of up to 2 pixels, with how many pixels differ by more than 20 and by more than 2.
Usage: python3 -I ground-extra.py <dir with ground-measure.json, ground.json and shots/>
"""
import json, os, sys
from PIL import Image, ImageChops

D = sys.argv[1]
meas = json.load(open(os.path.join(D, 'ground-measure.json')))
gj = json.load(open(os.path.join(D, 'ground.json')))
the62 = {r['src'] for r in gj if r['theme'] == 'dark' and r['changed'] > 0 and r['maxdelta'] >= 200}
print(f'the 62 (dark theme: changed > 0, largest change >= 200 levels): {len(the62)}')

def white(path):
    im = Image.open(path).convert('RGB')
    b = im.tobytes()
    return sum(1 for i in range(0, len(b), 3) if min(b[i], b[i + 1], b[i + 2]) >= 253), im.width * im.height

print('\n(a) pure white (all channels >= 253) in the light control screenshots')
light = [r for r in meas if r['theme'] == 'light']
counts = []
for r in light:
    n, px = white(os.path.join(D, 'shots', r['ctrl']))
    counts.append((n, px, r['src'], r['arm'], r['src'] in the62))
in62 = [c for c in counts if c[4] and c[0] > 0]
print(f'  light control screenshots: {len(counts)}; of the 62 with any pure white: {len(in62)}')
for n, px, src, arm, _ in sorted(in62, reverse=True):
    print(f'    {src} ({arm}): {n} of {px} pixels')
others = [c for c in counts if not c[4] and c[0] > 0]
print(f'  outside the 62 with any pure white: {len(others)} of {len(counts) - len([c for c in counts if c[4]])}')

print("\n(b) Ex100602's light pair")
r = next(x for x in light if 'Ex100602' in x['src'])
A = Image.open(os.path.join(D, 'shots', r['built'])).convert('RGB')
B = Image.open(os.path.join(D, 'shots', r['ctrl'])).convert('RGB')
print(f"  built {A.size}, control {B.size}, clip {r['clip']}")
def compare(dy):
    h = min(A.height, B.height) - abs(dy)
    a = A.crop((0, max(0, dy), A.width, max(0, dy) + h))
    b = B.crop((0, max(0, -dy), B.width, max(0, -dy) + h))
    d = ImageChops.difference(a, b).tobytes()
    diff = [max(d[i], d[i + 1], d[i + 2]) for i in range(0, len(d), 3)]
    return max(diff), sum(d > 20 for d in diff), sum(d > 2 for d in diff), sum(d == max(diff) for d in diff), len(diff)
for dy in (-2, -1, 0, 1, 2):
    mx, gt20, gt2, atmax, n = compare(dy)
    print(f'  shift {dy:+d} px: largest difference {mx} levels ({atmax} pixels at it); > 20: {gt20}; > 2: {gt2}; of {n}')
