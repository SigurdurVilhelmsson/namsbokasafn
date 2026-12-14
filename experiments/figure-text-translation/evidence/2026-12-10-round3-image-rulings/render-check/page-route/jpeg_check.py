"""Independent JPEG header parse (no PIL): SOFn dimensions + every APP1 Exif orientation tag,
plus EXIF resolution/pixel-dimension tags, for every raster that prediction.json touches."""
import json
import os
import struct
import sys

WT = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/wt-release'
SRC_MEDIA = os.path.join(WT, 'books/efnafraedi-2e/01-source/media')

SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def parse_tiff(buf):
    """Return dict tag->value for IFD0 + ExifIFD of a TIFF blob (only SHORT/LONG/RATIONAL)."""
    out = {}
    if buf[:2] == b'II':
        e = '<'
    elif buf[:2] == b'MM':
        e = '>'
    else:
        return {'bad_tiff': True}

    def ifd(off, label):
        if off + 2 > len(buf):
            return
        n = struct.unpack(e + 'H', buf[off:off + 2])[0]
        for i in range(n):
            p = off + 2 + 12 * i
            if p + 12 > len(buf):
                return
            tag, typ, cnt = struct.unpack(e + 'HHI', buf[p:p + 8])
            val_raw = buf[p + 8:p + 12]
            v = None
            if typ == 3:
                v = struct.unpack(e + 'H', val_raw[:2])[0]
            elif typ == 4:
                v = struct.unpack(e + 'I', val_raw)[0]
            elif typ == 5:
                o = struct.unpack(e + 'I', val_raw)[0]
                if o + 8 <= len(buf):
                    a, b = struct.unpack(e + 'II', buf[o:o + 8])
                    v = (a, b)
            out[f'{label}:{tag:#06x}'] = v
            if tag == 0x8769 and label == 'ifd0':
                ifd(v, 'exif')

    ifd(struct.unpack(e + 'I', buf[4:8])[0], 'ifd0')
    return out


def parse(path):
    data = open(path, 'rb').read()
    assert data[:2] == b'\xff\xd8', 'not jpeg'
    i = 2
    dims = []
    exifs = []
    while i < len(data):
        if data[i] != 0xFF:
            i += 1
            continue
        m = data[i + 1]
        if m == 0xFF:
            i += 1
            continue
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            i += 2
            continue
        if m == 0xD9 or m == 0xDA:
            break
        ln = struct.unpack('>H', data[i + 2:i + 4])[0]
        seg = data[i + 4:i + 2 + ln]
        if m in SOF:
            h, w = struct.unpack('>HH', seg[1:5])
            dims.append((w, h))
        if m == 0xE1 and seg[:6] == b'Exif\x00\x00':
            exifs.append(parse_tiff(seg[6:]))
        i += 2 + ln
    return dims, exifs


pred = json.load(open(sys.argv[1]))
rows = []
for x in pred['results']:
    if not x['raster']:
        continue
    dims, exifs = parse(os.path.join(SRC_MEDIA, x['src_new']))
    orient = [e.get('ifd0:0x0112') for e in exifs]
    res = [{k: v for k, v in e.items() if k in ('ifd0:0x011a', 'ifd0:0x011b', 'ifd0:0x0128',
                                                'exif:0xa002', 'exif:0xa003')} for e in exifs]
    pil = x['natural']
    agree = (list(dims[0]) == pil['raw']) and (len(dims) == 1)
    o = orient[0] if orient else None
    agree_o = (o == pil['orientation'])
    rows.append({'src': x['src_new'], 'dims': dims, 'orient': orient, 'res': res,
                 'agree_dims': agree, 'agree_orient': agree_o})
print('rasters checked:', len(rows))
print('dims disagree:', [r for r in rows if not r['agree_dims']])
print('orientation disagree:', [r for r in rows if not r['agree_orient']])
print('any orientation 5-8:', [r for r in rows if any(o in (5, 6, 7, 8) for o in r['orient'])])
print('multiple Exif APP1:', [r['src'] for r in rows if len(r['orient']) > 1])
withres = [r for r in rows if any(r2 for r2 in r['res'])]
print('with EXIF resolution/pixel-dimension tags:', len(withres))
for r in withres:
    print('  ', r['src'], r['dims'], r['res'])
json.dump(rows, open(sys.argv[2], 'w'), indent=1)
