"""B1c premise check: does openstax.org draw each untranslated scaled-down drawing at
0.6 x min(natural, box)?  Inputs: os-68.json (os-media.mjs output), the targets file,
and the book's 01-source/media dir (for the local original's pixel width)."""
import json, sys, struct, os, collections
d = json.load(open(sys.argv[1])); t = json.load(open(sys.argv[2])); MD = sys.argv[3]
out = sys.argv[4] if len(sys.argv) > 4 else None
def dims(p):
    b = open(p,'rb').read()
    if b[:8] == b'\x89PNG\r\n\x1a\n':
        return struct.unpack('>II', b[16:24])
    if b[:2] == b'\xff\xd8':
        i = 2; orient = 1; wh = None
        while i < len(b):
            if b[i] != 0xff: i += 1; continue
            m = b[i+1]
            if m in (0xd8, 0x01) or 0xd0 <= m <= 0xd7: i += 2; continue
            L = struct.unpack('>H', b[i+2:i+4])[0]
            if m == 0xe1 and b[i+4:i+10] == b'Exif\x00\x00':
                tiff = b[i+10:i+2+L]; E = '<' if tiff[:2] == b'II' else '>'
                off = struct.unpack(E+'I', tiff[4:8])[0]
                n = struct.unpack(E+'H', tiff[off:off+2])[0]
                for k in range(n):
                    e = tiff[off+2+12*k: off+14+12*k]
                    if struct.unpack(E+'H', e[:2])[0] == 0x0112: orient = struct.unpack(E+'H', e[8:10])[0]
            if m in (0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf):
                h, w = struct.unpack('>HH', b[i+5:i+9]); wh = (w, h); break
            i += 2 + L
        if wh and orient in (5,6,7,8): wh = (wh[1], wh[0])
        return wh
    if b[:6] in (b'GIF87a', b'GIF89a'):
        return struct.unpack('<HH', b[6:10])
    return None
rows = collections.defaultdict(dict)
for r in d: rows[(r['slug'], r['mediaId'])][r['vp']] = r
res = []
for x in t:
    k = (x['slug'], x['mediaId'])
    p = os.path.join(MD, x['file'])
    if not os.path.exists(p):  # the control is a translated copy: measure its original
        stem = x['file'].replace('_IS.svg', '')
        hits = [n for n in os.listdir(MD) if os.path.splitext(n)[0] == stem]
        p = os.path.join(MD, hits[0]) if len(hits) == 1 else None
    loc = dims(p) if p else None
    for vp in ('desktop', 'phone'):
        rr = rows.get(k, {}).get(vp); o = rr.get('os') if rr else None
        rec = {'vp': vp, 'slug': x['slug'], 'mediaId': x['mediaId'], 'file': x['file'], 'placement': x.get('placement', 'control'),
               'cnxmlClass': x.get('cnxmlClass', 'scaled-down'), 'localNatural': list(loc) if loc else None}
        if not isinstance(o, dict):
            rec['verdict'] = 'not-found'; rec['error'] = o; res.append(rec); continue
        f = 0.6 if x.get('cnxmlClass', 'scaled-down') == 'scaled-down' else 1
        pred = f * min(o['nw'], o['boxContentW'])
        rec.update({'w': o['w'], 'nw': o['nw'], 'box': o['boxContentW'], 'pred': round(pred, 2),
                    'boxCapped': o['nw'] > o['boxContentW'], 'nwMatchesLocal': bool(loc) and o['nw'] == loc[0]})
        rec['verdict'] = 'match' if abs(o['w'] - pred) <= 1.5 else 'MISMATCH'
        res.append(rec)
c = collections.Counter((r['vp'], r['verdict']) for r in res); print(dict(c))
print('nw != local:', [(r['vp'], r['file'], r['nw'], r['localNatural']) for r in res if r['verdict'] != 'not-found' and not r['nwMatchesLocal']])
for r in res:
    if r['verdict'] == 'MISMATCH': print('MISMATCH', r)
bp = collections.defaultdict(collections.Counter)
for r in res: bp[(r['placement'], r['vp'])][r['verdict'] + ('/capped' if r.get('boxCapped') else '')] += 1
for k in sorted(bp): print(f'{k[0]:14s} {k[1]:7s}', dict(bp[k]))
if out: json.dump(res, open(out, 'w'), indent=1)
