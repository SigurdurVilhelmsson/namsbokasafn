"""Census of every <media> outside a <figure> in efnafraedi-2e 03-translated/mt-preview.

Read-only. Parses CNXML with xml.dom.minidom (never a regex for tag boundaries),
reads raster headers by hand (PNG IHDR, JPEG SOFn + EXIF orientation, GIF LSD).
Writes its JSON result to the path given as argv[2].
"""
import json
import os
import struct
import sys
from xml.dom import minidom

BOOK = sys.argv[1]
OUT = sys.argv[2]
TREE = os.path.join(BOOK, '03-translated', 'mt-preview')
SRC_MEDIA = os.path.join(BOOK, '01-source', 'media')
MAPPING = os.path.join(BOOK, 'media', 'image-mapping.json')

RASTER_EXT = ('.jpg', '.jpeg', '.png', '.gif')


def local(node):
    name = node.localName or node.nodeName
    return name.split(':')[-1]


def has_figure_ancestor(node):
    p = node.parentNode
    chain = []
    while p is not None and p.nodeType == p.ELEMENT_NODE:
        chain.append(local(p))
        if local(p) == 'figure':
            return True, chain
        p = p.parentNode
    return False, chain


def attr(el, name):
    return el.getAttribute(name) if el.hasAttribute(name) else None


# ---------------------------------------------------------------- raster headers

def png_size(b):
    if b[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('not PNG')
    if b[12:16] != b'IHDR':
        raise ValueError('no IHDR first')
    w, h = struct.unpack('>II', b[16:24])
    # note any eXIf / orientation-bearing chunk, for the record
    chunks = []
    i = 8
    while i + 8 <= len(b):
        ln = struct.unpack('>I', b[i:i + 4])[0]
        typ = b[i + 4:i + 8]
        chunks.append(typ.decode('latin1'))
        i += 12 + ln
        if typ == b'IEND':
            break
    return w, h, {'chunks': sorted(set(chunks))}


def gif_size(b):
    if b[:6] not in (b'GIF87a', b'GIF89a'):
        raise ValueError('not GIF')
    w, h = struct.unpack('<HH', b[6:10])
    return w, h, {}


def exif_orientation(app1):
    # app1 = payload after the length field, starting with b'Exif\0\0'
    if app1[:6] != b'Exif\x00\x00':
        return None
    t = app1[6:]
    if t[:2] == b'II':
        e = '<'
    elif t[:2] == b'MM':
        e = '>'
    else:
        return None
    if struct.unpack(e + 'H', t[2:4])[0] != 42:
        return None
    off = struct.unpack(e + 'I', t[4:8])[0]
    n = struct.unpack(e + 'H', t[off:off + 2])[0]
    for k in range(n):
        ent = t[off + 2 + 12 * k: off + 2 + 12 * (k + 1)]
        tag, typ, cnt = struct.unpack(e + 'HHI', ent[:8])
        if tag == 0x0112:
            # SHORT, value left-justified in the 4-byte field
            return struct.unpack(e + 'H', ent[8:10])[0]
    return None


def jpeg_size(b):
    if b[:2] != b'\xff\xd8':
        raise ValueError('not JPEG')
    i = 2
    orient = None
    exif_segments = 0
    sof = None
    while i < len(b):
        if b[i] != 0xFF:
            raise ValueError('marker sync lost at %d' % i)
        while b[i] == 0xFF:
            i += 1
        m = b[i]
        i += 1
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            continue
        if m == 0xD9 or m == 0xDA:
            break
        ln = struct.unpack('>H', b[i:i + 2])[0]
        seg = b[i + 2:i + ln]
        if m == 0xE1 and seg[:6] == b'Exif\x00\x00':
            exif_segments += 1
            if orient is None:
                orient = exif_orientation(seg)
        if (0xC0 <= m <= 0xCF) and m not in (0xC4, 0xC8, 0xCC) and sof is None:
            h, w = struct.unpack('>HH', seg[1:5])
            sof = (w, h, hex(m))
        i += ln
    if sof is None:
        raise ValueError('no SOF')
    w, h, mk = sof
    info = {'sof': mk, 'exif_orientation': orient, 'exif_segments': exif_segments}
    if orient in (5, 6, 7, 8):
        w, h = h, w
        info['swapped'] = True
    return w, h, info


def natural_size(path):
    with open(path, 'rb') as f:
        b = f.read()
    if b[:8] == b'\x89PNG\r\n\x1a\n':
        return ('png',) + png_size(b)
    if b[:6] in (b'GIF87a', b'GIF89a'):
        return ('gif',) + gif_size(b)
    if b[:2] == b'\xff\xd8':
        return ('jpeg',) + jpeg_size(b)
    raise ValueError('unknown format, magic %r' % b[:8])


def js_round(x):
    # Math.round: floor(x + 0.5) (half toward +infinity); all inputs here are positive
    import math
    return math.floor(x + 0.5)


# ---------------------------------------------------------------- main

mapping = json.load(open(MAPPING, encoding='utf-8'))
output_names = {row['outputName'] for row in mapping if 'outputName' in row}
original_names = {row.get('originalImage') for row in mapping}

rows = []
parse_errors = []
modules = []
for chdir in sorted(os.listdir(TREE)):
    d = os.path.join(TREE, chdir)
    if not os.path.isdir(d):
        continue
    for fn in sorted(os.listdir(d)):
        if not fn.endswith('.cnxml'):
            continue
        path = os.path.join(d, fn)
        modules.append((chdir, fn))
        try:
            dom = minidom.parse(path)
        except Exception as ex:  # noqa: BLE001
            parse_errors.append({'file': path, 'error': repr(ex)})
            continue
        all_media = [el for el in dom.getElementsByTagName('*') if local(el) == 'media']
        for el in all_media:
            in_fig, chain = has_figure_ancestor(el)
            kids = [c for c in el.childNodes if c.nodeType == c.ELEMENT_NODE]
            images = []
            for c in kids:
                if local(c) == 'image':
                    images.append({a: c.getAttribute(a) for a in c.attributes.keys()})
            nested_images = [n for n in el.getElementsByTagName('*') if local(n) == 'image']
            rows.append({
                'chapterDir': chdir,
                'module': fn[:-len('.cnxml')],
                'mediaId': attr(el, 'id'),
                'class_raw': attr(el, 'class'),
                'inFigure': in_fig,
                'ancestors': chain,
                'children': [local(c) for c in kids],
                'images': images,
                'nestedImageCount': len(nested_images),
                'mediaAttrs': sorted(el.attributes.keys()),
            })

# classify
for r in rows:
    r['srcs'] = [im.get('src') for im in r['images']]
    r['basenames'] = [os.path.basename(s) if s else None for s in r['srcs']]

result = {
    'modules_scanned': len(modules),
    'parse_errors': parse_errors,
    'output_names': len(output_names),
    'rows': rows,
}

# natural sizes for every raster basename referenced outside figures (any class), for the record
sizes = {}
for r in rows:
    if r['inFigure']:
        continue
    for bn in r['basenames']:
        if not bn or bn in sizes:
            continue
        if not bn.lower().endswith(RASTER_EXT):
            continue
        p = os.path.join(SRC_MEDIA, bn)
        if not os.path.exists(p):
            sizes[bn] = {'missing': True}
            continue
        try:
            fmt, w, h, info = natural_size(p)
            sizes[bn] = {'format': fmt, 'w': w, 'h': h, 'info': info}
        except Exception as ex:  # noqa: BLE001
            sizes[bn] = {'error': repr(ex)}
result['sizes'] = sizes

json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('modules', len(modules), 'media', len(rows), 'outside', sum(1 for r in rows if not r['inFigure']),
      'parse_errors', len(parse_errors))
print('DONE')
