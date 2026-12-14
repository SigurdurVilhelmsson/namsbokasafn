"""Lost/gained decomposition of a classify.py result: which terms were consistent in one vintage
and not the other, by class, and which chapters moved. Reads the result's own thresholds.

Usage: python3 experiments/terminology-consistency/decompose.py <classified.json>
"""
import json, sys
from collections import Counter
d = json.load(open(sys.argv[1], encoding='utf-8'))
MIN_N, RULED = d['thresholds']['MIN_N'], d['thresholds']['RULED']
lost, gained = Counter(), Counter(); worse, better, same = [], [], []
for c in d['chapters']:
    o, n = c['consistent']['old'][0], c['consistent']['new'][0]
    (worse if n < o else better if n > o else same).append(c['chapter'])
    for t in c['terms']:
        if t['old']['prose'] < MIN_N or t['new']['prose'] < MIN_N: continue
        co = t['old']['own'] / t['old']['prose'] >= RULED; cn = t['new']['own'] / t['new']['prose'] >= RULED
        if co and not cn: lost[t['class']] += 1
        if cn and not co: gained[t['class']] += 1
fmt = lambda c: ', '.join(f'{v} {k}' for k, v in c.most_common())
print(f'lost {sum(lost.values())}: {fmt(lost)}'); print(f'gained {sum(gained.values())}: {fmt(gained)}')
print(f'worse {len(worse)}: {" ".join(worse)}'); print(f'better {len(better)}: {" ".join(better)}'); print(f'unchanged {len(same)}: {" ".join(same)}')
