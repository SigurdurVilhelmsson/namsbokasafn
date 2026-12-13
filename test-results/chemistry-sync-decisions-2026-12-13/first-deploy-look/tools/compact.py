"""A committable digest of compare.py's summary (which lists every changed box and runs to megabytes):
the counts, the not-covered pairs, and every changed box grouped by page kind, element, whether it
became a scroll box and what moved, with the cause each group was traced to and two examples.
usage: python3 -I compact.py <sweep-summary.json> <sweep-records.jsonl,...> <out.json>"""
import collections
import json
import re
import sys

s = json.load(open(sys.argv[1], encoding='utf-8'))
END = re.compile(r'(exercises|summary|key-terms|key-equations|ap-test-prep|conceptual-questions|problems|review|critical-thinking|visual-connection|multiple-choice)')
kind = lambda u: 'chapter-end' if END.search(u.rstrip('/').split('/')[-1]) else 'module'
TOL = 0.6

# the cause of each group, as traced (commit messages, and computed-style probes of one example each)
CAUSE = {
    ('chapter-end', 'p', '-', 'height'): '464da2c: chapter-end pages take the chosen face (Literata, OpenDyslexic), lines re-wrap',
    ('chapter-end', 'li', '-', 'height'): '464da2c: chapter-end pages take the chosen face, lines re-wrap',
    ('chapter-end', 'table', '-', 'height'): '464da2c: the chosen face, and table text follows the text size',
    ('chapter-end', 'figcaption', '-', 'height'): '464da2c: the chosen face, and caption text follows the text size',
    ('chapter-end', 'mjx-container', '-', 'left/width'): '464da2c: the chosen face moves maths in re-wrapped lines; from 1280 px a display equation in a scroll box stays in the column',
    ('chapter-end', 'p', 'scroll box', 'height'): '464da2c and e589fb7: a paragraph holding maths becomes a scroll box with 6 px room each side',
    ('chapter-end', 'table', 'scroll box', 'height'): 'e589fb7: chapter-end tables scroll',
    ('chapter-end', 'table', 'scroll box', 'left/width'): 'e589fb7: chapter-end tables scroll',
    ('chapter-end', 'figcaption', 'scroll box', 'height'): '464da2c: a caption holding maths becomes a scroll box',
    ('chapter-end', 'img', '-', 'left/width'): 'f2c2d22: dark theme, the white card (8 px padding) on drawings between paragraphs',
    ('module', 'mjx-container', '-', 'left/width'): '464da2c: caption and table text follows the text size (maths in captions grows at xlarge); from 1280 px a display equation in a scroll box stays in the column',
    ('module', 'figcaption', '-', 'height'): '464da2c: caption text follows the text size (only at xlarge)',
    ('module', 'aside', '-', 'height'): 'follows from its children (captions, tables, maths boxes)',
    ('module', 'img', '-', 'left/width'): 'f2c2d22 (dark card, 8 px padding) and f713710 (translated SVG figures fill the column)',
    ('module', 'table', '-', 'height'): '464da2c: table text follows the text size (at xlarge)',
    ('module', 'caption', '-', 'left/width'): '464da2c: table caption text follows the text size',
    ('module', 'caption', '-', 'height'): '464da2c: table caption text follows the text size',
    ('module', 'li', '-', 'left/width'): '07ccee5 (A2): the 5 lists inside examples, 6 px narrower',
    ('module', 'li', '-', 'height'): '464da2c: the reading area breaks long words; 07ccee5: the narrower lists re-wrap',
    ('module', 'p', '-', 'height'): '464da2c: the reading area breaks long words (a long address in a reference wraps)',
    ('module', 'figcaption', 'scroll box', 'height'): '464da2c: a caption holding maths becomes a scroll box',
    ('module', 'figcaption', 'scroll box', 'left/width'): '07ccee5 (A2): the 3 captions inside examples, 12 px narrower',
    ('module', 'h4', '-', 'height'): '464da2c: the reading area breaks long words (a heading word breaks mid-word, no hyphen)',
    ('module', 'h1', '-', 'height'): '464da2c: the reading area breaks long words (a title word breaks mid-word, no hyphen)',
}

groups = collections.defaultdict(lambda: {'n': 0, 'settings': collections.Counter(), 'books': collections.Counter(), 'examples': []})
for c in s['changed_boxes']:
    sb = 'scroll box' if c['ox'][1] == 'auto' and c['ox'][0] != 'auto' else '-'
    moved = 'left/width' if abs(c['dl']) > TOL or abs(c['dw']) > TOL else 'height'
    g = groups[(kind(c['url']), c['tag'], sb, moved)]
    g['n'] += 1
    g['settings'][c['setting']] += 1
    g['books'][c['url'].split('/')[1]] += 1
    if len(g['examples']) < 2 or c['setting'] in ('390', '1280') and len(g['examples']) < 3:
        g['examples'].append({k: c[k] for k in ('url', 'setting', 'key', 'dl', 'dw', 'dh')})
rows = []
for k, g in sorted(groups.items(), key=lambda kv: -kv[1]['n']):
    rows.append({'page': k[0], 'element': k[1], 'became': k[2], 'moved': k[3], 'n': g['n'], 'cause': CAUSE.get(k, 'UNTRACED'),
                 'settings': dict(g['settings']), 'books': dict(g['books']), 'examples': g['examples'][:3]})

# the dark-theme images without the white card, from the records
WHITE = 'rgb(255, 255, 255)'
recs = collections.defaultdict(dict)
good = lambda r: not r.get('error') and r.get('status') == 200 and bool(r.get('els'))
for path in sys.argv[2].split(','):
    for line in open(path, encoding='utf-8'):
        r = json.loads(line)
        if r['setting'] != '390-dark':
            continue
        slot = recs[r['url']]
        if r['build'] not in slot or good(r) or not good(slot[r['build']]):
            slot[r['build']] = r
nocard = []
for url, p in sorted(recs.items()):
    if 'after' in p and good(p['after']):
        for k, x in p['after']['els'].items():
            if x[4]['t'] == 'img' and x[4].get('bg') != WHITE:
                nocard.append({'url': url, 'key': k, 'src': x[4].get('src')})

out = {
    'pairs_measured': s['pairs'], 'pairs_expected': s['expected_pairs'], 'not_covered': s['load_errors'],
    'per_setting': s['per_setting'], 'per_book': s['per_book'], 'new_cuts': s['new_cuts'], 'new_console': s['new_console'],
    'reading_areas': s['reading_areas'], 'img_white_light': s['img_white_light'], 'img_dark': s['img_dark'],
    'dark_no_card_after': nocard, 'height_changes': len(s['height_changes']), 'changed_boxes': len(s['changed_boxes']),
    'moved_only_boxes': {k: v['moved_only'] for k, v in s['per_setting'].items()},
    'changed_box_groups': rows, 'answer_key_pages_boxes': s['column_page_boxes'], 'images_per_book': s['images_per_book'],
}
json.dump(out, open(sys.argv[3], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('groups', len(rows), 'untraced', [(r['page'], r['element'], r['became'], r['moved'], r['n']) for r in rows if r['cause'] == 'UNTRACED'])
print('dark without card', len(nocard))
