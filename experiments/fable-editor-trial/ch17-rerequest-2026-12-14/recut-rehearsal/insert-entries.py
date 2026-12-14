# Inserts chapter 17's entries (from build-entries.py) into <worktree>'s layer-sources.json, keys kept in order.
import json, sys, os
WT, ENTRIES = sys.argv[1], sys.argv[2]
F = os.path.join(WT, 'experiments/fable-editor-trial/layer-sources.json')
d = json.load(open(F)); e = json.load(open(ENTRIES))
RULES = "[USER]'s sync rulings of 2026-12-13 (decisions 2 and 3; test-results/chemistry-sync-decisions-2026-12-13/)"
CUT = "Re-cut on [USER]'s word, after their count on production of 2026-12-14 (0 rows for m68822, m68823 and m68824)"
REASON = {
  'm68822': "Chapter 17's subscript re-request (route a): the key-terms entry for cell potential writes the index of E as cell, as the equations do, by " + RULES + ". Try 1 of 2026-12-14; its answer equals the approved target. " + CUT,
  'm68823': "Chapter 17's subscript re-request (route a): 17.3 writes the indexes of E as cell, katóða and anóða, as the equations do, by " + RULES + ", with the ruling set of 2026-12-14 (cell's gloss keeps the index cell). Try 2 of 2026-12-14; [USER] accepted its five answers as Fable wrote them. " + CUT,
  'm68824': "Chapter 17's subscript re-request (route a): 17.4 writes the indexes of E as cell, katóða and anóða, as the equations do, by " + RULES + ", with the ruling set of 2026-12-14 (cell's gloss keeps the index cell). Try 2 of 2026-12-14; [USER] accepted its five answers as Fable wrote them. " + CUT,
}
HIST = "Try 1 of 2026-12-14, not used: under the earlier ruling set every answer of this unit with the cell index kept ker (refused by the marker check, or missing the ruling), so the unit was re-requested whole as try 2"
for k, v in e.items():
    stem = k.split('/')[1]
    v['reason'] = REASON[stem]
    for h in v.get('history', []): h['reason'] = HIST
    assert k not in d['segments'], k
    d['segments'][k] = v
d['segments'] = dict(sorted(d['segments'].items()))
open(F, 'w').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print(list(d['segments']))
