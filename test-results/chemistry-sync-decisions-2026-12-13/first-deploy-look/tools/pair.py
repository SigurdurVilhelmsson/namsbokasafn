"""Join each shot's before.png and after.png side by side, labelled, into <id>.pair.png.
usage: python3 -I pair.py <dir> [left label] [right label]"""
import pathlib
import sys

from PIL import Image, ImageDraw

d = pathlib.Path(sys.argv[1])
LEFT = sys.argv[2] if len(sys.argv) > 2 else 'BEFORE (vefur main = live)'
RIGHT = sys.argv[3] if len(sys.argv) > 3 else 'AFTER (#470 + #471)'
for before in sorted(d.glob('*.before.png')):
    sid = before.name[: -len('.before.png')]
    after = d / f'{sid}.after.png'
    if not after.exists():
        continue
    a, b = Image.open(before).convert('RGB'), Image.open(after).convert('RGB')
    gap, head = 16, 28
    w, h = a.width + b.width + gap, max(a.height, b.height) + head
    out = Image.new('RGB', (w, h), (120, 120, 120))
    out.paste(a, (0, head))
    out.paste(b, (a.width + gap, head))
    draw = ImageDraw.Draw(out)
    draw.text((6, 8), f'{LEFT} | {sid}', fill=(255, 255, 255))
    draw.text((a.width + gap + 6, 8), RIGHT, fill=(255, 255, 255))
    out.save(d / f'{sid}.pair.png')
    print('paired', sid)
