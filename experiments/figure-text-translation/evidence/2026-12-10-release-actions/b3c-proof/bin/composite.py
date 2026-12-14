"""composite.py <renderDir> <a-name> <b-name> <out-prefix>

Side by side: render <a> (committed) beside render <b> (maskSupersample k=4), plus a detail row at 3x around the
window where the two differ most, and the difference statistics, written to <out-prefix>.png / .json.
"""
import json
import sys

from PIL import Image, ImageChops, ImageDraw

d, an, bn, outp = sys.argv[1:5]
A = Image.open(f'{d}/{an}.png').convert('RGB')
B = Image.open(f'{d}/{bn}.png').convert('RGB')
assert A.size == B.size, (A.size, B.size)
W, H = A.size
diff = ImageChops.difference(A, B)
px = diff.load()
mx = Image.new('L', A.size)
mp = mx.load()
for y in range(H):
    for x in range(W):
        r, g, b = px[x, y]
        mp[x, y] = max(r, g, b)
hist = mx.histogram()
over = lambda t: sum(hist[t + 1:])  # noqa: E731
bbox = mx.point(lambda v: 255 if v > 40 else 0).getbbox()

# The 240 x 160 window (device px) holding the most pixels that differ by > 8, on a 20 px grid.
mask40 = mx.point(lambda v: 1 if v > 8 else 0)
m40 = mask40.load()
cell = 20
gw, gh = W // cell + 1, H // cell + 1
grid = [[0] * gw for _ in range(gh)]
for y in range(H):
    for x in range(W):
        if m40[x, y]:
            grid[y // cell][x // cell] += 1
best, bxy = -1, (0, 0)
ww, wh = 240 // cell, 160 // cell
for gy in range(gh - wh):
    for gx in range(gw - ww):
        s = sum(sum(row[gx:gx + ww]) for row in grid[gy:gy + wh])
        if s > best:
            best, bxy = s, (gx * cell, gy * cell)
x0, y0 = bxy
crop = (x0, y0, x0 + 240, y0 + 160)
z = 3
ca = A.crop(crop).resize((240 * z, 160 * z), Image.NEAREST)
cb = B.crop(crop).resize((240 * z, 160 * z), Image.NEAREST)

pad, head = 16, 34
out = Image.new('RGB', (W * 2 + pad * 3, head + H + pad + head + 160 * z + pad), 'white')
dr = ImageDraw.Draw(out)
dr.text((pad, 10), f'{an}: committed books/efnafraedi-2e/media copy (masks at 1 px/pt)', fill='black')
dr.text((W + pad * 2, 10), f'{bn}: maskSupersample factor 4 (511 masks at 4 px/pt)', fill='black')
out.paste(A, (pad, head))
out.paste(B, (W + pad * 2, head))
for ox in (pad, W + pad * 2):
    dr.rectangle((ox + x0, head + y0, ox + x0 + 240, head + y0 + 160), outline='red', width=2)
ty = head + H + pad
dr.text((pad, ty + 10), f'detail x{z} (nearest), device px {crop}: committed', fill='black')
dr.text((W + pad * 2, ty + 10), f'detail x{z}: factor 4', fill='black')
out.paste(ca, (pad, ty + head))
out.paste(cb, (W + pad * 2, ty + head))
out.save(f'{outp}.png')
stats = {'a': f'{d}/{an}.png', 'b': f'{d}/{bn}.png', 'devicePx': [W, H], 'pixels': W * H,
         'differAny': over(0), 'differOver8': over(8), 'differOver40': over(40), 'bboxOver40': bbox,
         'detailWindow': crop, 'detailWindowOver8': best, 'maxDelta': max(i for i, v in enumerate(hist) if v)}
json.dump(stats, open(f'{outp}.json', 'w'), indent=1)
print(json.dumps(stats))
