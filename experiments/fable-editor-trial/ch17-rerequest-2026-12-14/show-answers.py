"""Print a chapter 17 check file for [USER]: per answer, its class, and for anything not equal to its
target a word-level diff of Fable's text against the approved target ([-target-] {+answer+}).
usage: python3 -I show-answers.py <check-<run>.json>"""
import difflib
import json
import sys

d = json.load(open(sys.argv[1], encoding="utf-8"))
print("run", d["runId"], "tally", d["tally"])
for r in d["rows"]:
    print(f"\n== {r['class']:14} {r['id']}" + (f"   ({r['detail']})" if r["detail"] else ""))
    if r["class"] == "equals-target" or not r["fe"]:
        continue
    shown = r["fe"] if r["class"] != "refused" else (r["proposed"] or "")
    if r["class"] == "refused":
        print("   (Fable proposed; the layer kept the served text)")
    a, b = r["target"].split(), shown.split()
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            seg = a[i1:i2]
            out.append(" ".join(seg) if len(seg) <= 8 else " ".join(seg[:3]) + " … " + " ".join(seg[-3:]))
        else:
            if i2 > i1:
                out.append("[-" + " ".join(a[i1:i2]) + "-]")
            if j2 > j1:
                out.append("{+" + " ".join(b[j1:j2]) + "+}")
    print("   " + " ".join(out))
