"""Remove every exact repeat of a <text>...</text> element from a composed figure SVG, keeping the first.

usage: python3 -I dedup_text.py <in.svg> <out.svg>   (prints JSON: text elements before, removed, after)
A repeat is byte-identical element text, attributes included; nothing else in the file changes."""
import json, re, sys

src, dst = sys.argv[1], sys.argv[2]
data = open(src, encoding='utf-8').read()
seen, removed = set(), 0
def keep(m):
    global removed
    el = m.group(0)
    if el in seen:
        removed += 1
        return ''
    seen.add(el)
    return el
before = len(re.findall(r'<text\b', data))
out = re.sub(r'<text\b[^>]*>.*?</text>', keep, data, flags=re.S)
open(dst, 'w', encoding='utf-8').write(out)
print(json.dumps({'file': src.rsplit('/', 1)[-1], 'text_before': before, 'removed': removed,
                  'text_after': len(re.findall(r'<text\b', out))}))
