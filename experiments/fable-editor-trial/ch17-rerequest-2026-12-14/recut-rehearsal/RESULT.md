# Rehearsal result (2026-12-14, free, throwaway worktree wt/ detached at 4fb7a63e5)

Entries built by ins/build-entries.py from the runs' own `fe`; all 11 match the acceptance records by sha256 (17.2 equals its target).

1. promote dry run ch17: replace 9, unchanged 18, no refusal. HOLDS.
2. Controls: expect short by one char -> refused naming m68823 fs-idm173091280; expect = MT (ker) for auto-80 -> refused; unchanged -> passes. HOLDS.
3. Occurrence diff: the 11 first copies change, each equals expect; m68824's second copies of fs-idp34686320 (ker) and fs-idp18466656 (ker, bakskaut, forskaut) unchanged (stale). HOLDS. Stale copies reach neither page nor editor: segmentParser.js "First copy wins" (G1.12), cnxml-inject parseSegmentsMap first-wins; census after shows no ker/bakskaut/forskaut.
   history: try 1 listed used:false with its reason in m68823/m68824; promote accepts it.
4. study-freeze check after promote: FAIL, input changed on exactly ch17/m68822, m68823, m68824. HOLDS.
5. Manifest 2026-12-14 vs 2026-12-12: 22,591 occurrences, same order, 11 lines differ, is_sha256 only; units: only the three, fableSha256 + fableTagsSha256. Check PASS 170/170. HOLDS.
6. inject 8/8 COMPLETE; changed: 3 cnxml, 17.3, 17.4, key-equations (auto-80 ker->cell only), key-terms, glossary.json, index.json, and the SUMMARY page (not listed in the prediction; fs-idp43740416 is a summary para, expected from the census's 'one on the summary page'). residue report: +1 warn-only "mostly English" on m68824 fs-idp18466656, ratio 0.71 (the ruled index cell is the English word). translation-errors.json: timestamps only.
7. Census after: cell 14, katóða 6, anóða 6; sub entries identical to the mock rehearsal; 0 words with bakskaut/forskaut. HOLDS.
8. Changed ids: the 11 (auto-80 has no id: checked by diff) plus their ancestors, term-00001/2 inside them, page-data on key-terms; each equals its accepted text (xref resolved, English gloss allowed). HOLDS.
