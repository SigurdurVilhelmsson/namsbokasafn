# Extracted verbatim from the session transcript (2026-12-10): run as
#   python3 -I predict.py <b1b-span dir>
# with the heredoc below as its body. It wrote b1b-predicted.json.
import json, sys, re, struct, os
C = sys.argv[1]
REL = '/home/siggi/dev/repos/namsbokasafn-efni-release/books/efnafraedi-2e/'
rows = json.load(open(f'{C}/cnxml-inline-media.json'))
inv = {m['outputName']: m['originalImage'] for m in json.load(open(REL + 'media/image-mapping.json'))}
def jpeg_dims(p):
    b = open(p, 'rb').read(); i = 2; orient = None
    while i < len(b):
        if b[i] != 0xFF: i += 1; continue
        m = b[i+1]; 
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7: i += 2; continue
        L = struct.unpack('>H', b[i+2:i+4])[0]
        if m == 0xE1 and b[i+4:i+10] == b'Exif\x00\x00': orient = 'exif'
        if m in (0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF):
            h, w = struct.unpack('>HH', b[i+5:i+9]); return w, h, orient
        i += 2 + L
    return None
PX = {'': 1, 'px': 1, 'pt': 96/72, 'pc': 16, 'in': 96, 'cm': 96/2.54, 'mm': 96/25.4}
def svg_px(p):
    t = open(p, encoding='utf-8', errors='replace').read(6000)
    tag = re.search(r'<svg[\s>][^>]*>', t, re.S).group(0)
    def L(n):
        m = re.search(r'\s%s\s*=\s*"([^"]*)"' % n, tag); v = re.match(r'\s*([0-9]*\.?[0-9]+)\s*([a-z]*)\s*$', m.group(1), re.I)
        return float(v.group(1)) * PX[v.group(2).lower()]
    return round(L('width')), round(L('height'))
def jsround(x):  # Math.round: half up
    import math; return math.floor(x + 0.5)
pred = []; exif = 0
for r in rows:
    if not r['translated']: continue
    f = {'': 1, 'scaled-down': 0.6}.get(r['cls'])
    sw, sh = svg_px(REL + 'media/' + r['src'])
    if f is None:
        pred.append({**r, 'pred': [sw, sh], 'rule': 'print'}); continue
    d = jpeg_dims(REL + '01-source/media/' + inv[r['src']] + '.jpg')
    if d[2]: exif += 1
    W = jsround(d[0] * f); H = jsround(W * sh / sw)
    pred.append({**r, 'pred': [W, H], 'print': [sw, sh], 'natural': [d[0], d[1]], 'rule': f'x{f}'})
json.dump(pred, open(f'{C}/b1b-predicted.json', 'w'), indent=1)
import collections
print(len(pred), collections.Counter(p['rule'] for p in pred), 'with EXIF APP1:', exif)
ch = [p for p in pred if p['rule'] != 'print']
print('rule rows whose size changes:', sum(1 for p in ch if p['pred'] != p['print']), 'of', len(ch))
grow = [p['pred'][0] / p['print'][0] for p in ch]
print('width ratio new/print: min %.2f median %.2f max %.2f' % (min(grow), sorted(grow)[len(grow)//2], max(grow)))
