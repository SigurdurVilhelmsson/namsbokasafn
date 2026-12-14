# Cut rows out of the B11 sheets (row bounds = the separator rules found by rows.py), stack them, trim the white
# right margin, and save one picture per review-page item.
import sys
from PIL import Image
F = sys.argv[1]
OUT = sys.argv[2]
S1, S2, S3 = (Image.open(f'{F}/b11-sheet-{i}.png').convert('RGB') for i in (1, 2, 3))
def rows(im, y0, y1):
    return im.crop((0, y0, im.size[0], y1))
def stack(parts, name):
    w = max(p.size[0] for p in parts)
    h = sum(p.size[1] for p in parts)
    out = Image.new('RGB', (w, h), 'white')
    y = 0
    for p in parts:
        out.paste(p, (0, y)); y += p.size[1]
    # trim white right margin: last column holding any non-white pixel, + 12 px
    g = out.convert('L'); px = g.load(); W, H = g.size
    last = 0
    for x in range(W - 1, -1, -1):
        if any(px[x, yy] < 245 for yy in range(0, H, 2)):
            last = x; break
    out = out.crop((0, 0, min(W, last + 12), H + 4))
    out.save(f'{OUT}/{name}', optimize=True)
    print(name, out.size)
stack([rows(S3, 695, 973)], 'b8-ammonderiv.png')
stack([rows(S3, 1348, 1891)], 'b11-cause2.png')
stack([rows(S1, 8, 1439), rows(S2, 8, 700)], 'b11-cause3.png')
stack([rows(S3, 8, 695), rows(S2, 1128, 1490)], 'b11-relayouts.png')
