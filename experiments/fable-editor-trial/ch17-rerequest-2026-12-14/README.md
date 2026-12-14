# Chapter 17's subscript re-request, 2026-12-14: targets, [USER]'s answers, and the checks

Evidence for chapter 17's Fable re-request of 2026-12-14 (decisions 2 and 3 of 2026-12-13: the electrode subscripts
become *katóða*/*anóða*, and the E-cell subscript becomes *cell*). The three runs it covers each have their own README:
try 1, [`20261214T111117Z-3c7986d4`](../runs/20261214T111117Z-3c7986d4/README.md) (11 segments); 17.4's try 2,
[`20261214T113732Z-02df9169`](../runs/20261214T113732Z-02df9169/README.md); 17.3's try 2,
[`20261214T114255Z-192f83b4`](../runs/20261214T114255Z-192f83b4/README.md).

| File | What it is |
| --- | --- |
| `targets.json` | The approved target per segment, 11 in all: Fable's answer for that segment in the chapter's run of 2026-11-24 (`20261124T164235Z-deca4a7f`), with its subscripts set as ruled. Each entry also carries the English, the text sent, the released text and November's answer |
| `page-answers-2026-12-14T1102Z.json` | [USER]'s answers on the review page that showed those targets (read 2026-12-14 11:02Z): every target approved; `expect` = `after` (the ruled words are fixed now, and an answer whose other wording differs is read by [USER] before it lands); `request` = `asis` (try 1 sent as it stood) |
| `accept-17-4-….json`, `accept-17-3-….json` | [USER]'s acceptance, 2026-12-14, of 17.4's and 17.3's answers as Fable wrote them, each text with its sha256: the texts a layer entry's `expect` must equal |
| `checks/check-<run>.json` | Each run's answers sorted against the targets by `check-answers.mjs` |
| `check-answers.mjs` | The sorter: `equals-target`, `reword` (every ruled subscript right, other wording differs), `misses-ruling` (a ruled subscript wrong, or a *bakskaut*/*forskaut* word anywhere, marker bodies included), `refused` (the marker check refused it), `not-changed`. It compares the whole sorted list of `sub` markers with the target's, so a kept *ker*, an English *cathode*, or an extra or missing subscript all fail. Controls when written: all 11 targets as answers → 11 `equals-target`; the 2026-11-24 run → 9 `refused`, 2 `misses-ruling` |
| `show-answers.py` | Prints a check file with a word-level diff of each answer against its target |
| `diff-requests.py` | Compares a request body from `run-trial.mjs --show-request` field by field with the body an earlier run sent for the same unit. It showed that try 2's requests differed from try 1's only in the `cell` row's gloss |

Outcome: 17.2 whole from try 1, 17.4 whole from its try 2, 17.3 whole from its try 2, every ruled subscript right.
USD 1.321048 in all. Nothing is promoted until [USER]'s production count; status lives in the register.
