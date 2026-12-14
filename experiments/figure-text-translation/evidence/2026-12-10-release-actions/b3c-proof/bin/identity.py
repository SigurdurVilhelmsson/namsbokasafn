"""identity.py <before.svg> <after.svg> [<out.json>]

Effect proof, item 2: everything but the grown <image> elements and the transforms of the <use> elements that
draw them is byte-identical between `before` (the committed/inert copy) and `after` (the maskSupersample copy).

Independent of masksupersample.py: own quote-aware tag scan, own normaliser. Blanks ONLY the images whose
tag differs and ONLY the transform attribute of the one <use> drawing each of them, then compares the two
normalised byte strings. Also reports the element counts and colour sets a reader would care about, read
separately from each file (a second, coarser instrument), and checks the unchanged images byte for byte.
"""
import json
import re
import sys

TAG = lambda name: re.compile(rb'<' + name + rb'(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*>')  # noqa: E731
IMG, USE = TAG(rb'image'), TAG(rb'use')


def attr(tag, name):
    m = re.search(rb'\s' + re.escape(name) + rb'="([^"]*)"', tag)
    return None if m is None else m.group(1)


def images(data):
    return [(attr(m.group(0), b'id'), m) for m in IMG.finditer(data)]


def normalise(data, grown):
    out, pos = [], 0
    spans = []
    for iid, m in images(data):
        if iid in grown:
            spans.append((m.start(), m.end(), b'<image id="' + iid + b'"/>'))
    for m in USE.finditer(data):
        href = attr(m.group(0), b'xlink:href')
        if href and href[1:] in grown:
            t = re.search(rb'\stransform="[^"]*"', m.group(0))
            if t:
                spans.append((m.start() + t.start(), m.start() + t.end(), b''))
    for s, e, rep in sorted(spans):
        assert s >= pos, 'overlapping spans'
        out.append(data[pos:s])
        out.append(rep)
        pos = e
    out.append(data[pos:])
    return b''.join(out)


def census(data):
    count = lambda pat: len(re.findall(pat, data))  # noqa: E731
    colours = sorted({v.decode() for v in re.findall(rb'\s(?:fill|stroke|stop-color|flood-color)="([^"]*)"', data)})
    texts = [t.decode() for t in re.findall(rb'<text\b[^>]*>(.*?)</text>', data, re.S)]
    return {'bytes': len(data), 'text': count(rb'<text\b'), 'tspan': count(rb'<tspan\b'), 'path': count(rb'<path\b'),
            'clipPath': count(rb'<clipPath\b'), 'mask': count(rb'<mask\b'), 'use': count(rb'<use\b'),
            'image': count(rb'<image\b'), 'filter': count(rb'<filter\b'), 'style': count(rb'<style\b'),
            'colours': colours, 'textContentSha': __import__('hashlib').sha256('\x1f'.join(texts).encode()).hexdigest()[:16]}


def main():
    a, b = open(sys.argv[1], 'rb').read(), open(sys.argv[2], 'rb').read()
    ia, ib = images(a), images(b)
    assert [i for i, _ in ia] == [i for i, _ in ib], 'image id sequences differ'
    grown = {i for (i, ma), (_, mb) in zip(ia, ib) if ma.group(0) != mb.group(0)}
    unchanged = [i for (i, ma), (_, mb) in zip(ia, ib) if ma.group(0) == mb.group(0)]
    na, nb = normalise(a, grown), normalise(b, grown)
    ca, cb = census(a), census(b)
    same_keys = [k for k in ca if k != 'bytes' and ca[k] == cb[k]]
    diff_keys = [k for k in ca if k != 'bytes' and ca[k] != cb[k]]
    res = {'before': sys.argv[1], 'after': sys.argv[2], 'images': len(ia), 'grown': len(grown),
           'unchangedImagesByteIdentical': len(unchanged),
           'normalisedByteIdentical': na == nb, 'normalisedBytes': [len(na), len(nb)],
           'census': {'before': {k: (len(v) if k == 'colours' else v) for k, v in ca.items()},
                      'after': {k: (len(v) if k == 'colours' else v) for k, v in cb.items()},
                      'identical': same_keys, 'differ': diff_keys}}
    if na != nb:
        i = next(k for k in range(min(len(na), len(nb))) if na[k] != nb[k])
        res['firstNormalisedDifference'] = {'offset': i, 'before': na[i - 80:i + 80].decode('utf-8', 'replace'),
                                            'after': nb[i - 80:i + 80].decode('utf-8', 'replace')}
    if len(sys.argv) > 3:
        json.dump(res, open(sys.argv[3], 'w'), indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'census'}))
    print('  census identical:', same_keys)
    print('  census differ   :', diff_keys, {k: (ca[k], cb[k]) for k in diff_keys if k != 'colours'})


main()
