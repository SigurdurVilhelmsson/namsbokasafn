# Run 20261214T114255Z-192f83b4 — chapter 17's subscript re-request, try 2, 17.3 only

The five 17.3 segments of chapter 17's re-request
([try 1](../20261214T111117Z-3c7986d4/README.md) gives the purpose, the allowance and the approved targets), sent again
on [USER]'s word of 2026-12-14, after 17.4's try 2 ([`20261214T113732Z-02df9169`](../20261214T113732Z-02df9169/README.md))
showed the changed request working. The request is that run's: `ruling-set-2026-12-14.json`, whose `cell` gloss adds,
in [USER]'s wording, "write that subscript as cell in the Icelandic, [[sub:cell]], also where the machine translation
has [[sub:ker]] (avoid ker)". Checked before sending: this run's request body differs from the one try 1 sent for 17.3
in that gloss and nothing else. Sent with `run-trial.mjs --segment … --sub-substitutions
subscript-substitutions-2026-12-14.json`, interactive, 2026-12-14 11:42:55Z. Promoted from the records directory with
`promote.mjs` (the key was passed, so its leak guard was armed). The comparison built from it is in
[`results/20261214T114255Z-192f83b4/`](../../results/20261214T114255Z-192f83b4/report.md).

**What this run answered.** Every subscript as ruled, in all five paragraphs: *cell* in every cell subscript (the
chapter's run of 2026-11-24 and try 1 had kept *ker* in every 17.3 answer), *katóða*/*anóða* in the electrode ones. All
five differ from their approved targets in unruled wording, because Fable reworded freely around the subscripts.
[USER] accepted all five as Fable wrote them (2026-12-14), so 17.3 is whole from this run: 5 of 5.

| Segment | Differs from its target in |
| --- | --- |
| `m68823:para:fs-idm173091280` | *eins* for *staks* (twice); "afoxara og oxara" without *í þessari röð* (respectively); "í samanburði við annað hálfker" for "… spennu annars hálfkers" |
| `m68823:para:fs-idm172543920` | *Líkt og* for *Eins og*; no comma after the term *staðalkerspenna, E°[[sub:cell]]*, where the English and the target have one |
| `m68823:para:fs-idm225182656` | the sentence on the table's order rebuilt; *innbyrðis* added; *sjálfgengni* for *sjálfgengi* |
| `m68823:para:fs-idm223903632` | "aftur styður það" for "á ný fæst stuðningur við"; *ekki sjálfgeng* for *ósjálfgeng* |
| `m68823:para:fs-idp43740416` | *sjálfgengni* for *sjálfgengi* (twice); *mismunurinn*, *hálfkersspennu*; the last sentence rebuilt |

None of those words is ruled: the rows sent were anode, cathode, cell, cell potential, electrode potential,
half-reaction, standard electrode potential and standard hydrogen electrode. Two go against the chapter's usage:
*sjálfgengni* occurs nowhere else in chapter 17, whose released text has *sjálfgengi* 13 times, and *ekki sjálfgeng*
departs from the *ósjálfgeng-* of the ruled phrase *nonspontaneous process → ósjálfgengt ferli*. With the missing comma
and *í þessari röð*, they are for the editors' list. **Nothing from this run is promoted yet**: any layer entry waits for
[USER]'s production count.

|                       |                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Model                 | `claude-fable-5-2`, effort `high`, `max_tokens` 64000, interactive                                      |
| Prompt                | `prompt-v1.md`, sha256 `095c966d99dacfb39eb929a6e35efdf275cffa2ddbdbf58016af89b4172128f9`               |
| Ruling set            | `ruling-set-2026-12-14.json`, sha256 `c7ff33940ab357fa9ef8ca15e4c54aefcd84f4812148851e9d094e790b1c106a` |
| Subscript allowance   | `subscript-substitutions-2026-12-14.json`, sha256 `a73b35a68272b09776385f8b13cc06e5480dfab2afd2b1c362423f8f013ea302` |
| Harness commit        | `ac4627066144d1e9bf7aeffb4ac49421b994d394`, clean                                                       |
| Run cap               | USD 150 (`CAP_USD` raised to 150 for chapter 17's re-request on its branch only; returned to 100 after this run) |
| Requests              | 1 planned, 1 sent, 1 succeeded; no refusal, truncation or error                                         |
| Tokens                | input 15,255; output 8,730, of which thinking 6,570                                                     |
| Segments              | 5 edited, none refused                                                                                  |

## Cost

USD 0.47124 (`run-end.json`), 59 ISK at **126 ISK per USD**, the rate the project lead set for the trial's record on
2026-11-24 (`runs/20261123T215036Z-63b1603d/README.md`); convert from the USD figure for another rate. Chapter 17's
re-request cost USD 1.321048 in all (166 ISK): try 1 USD 0.700056, 17.4's try 2 USD 0.149752, this run USD 0.47124.

## Files

`run.json` (the run record) · `requests.jsonl` / `responses.jsonl` (what was sent and received) ·
`fable-editor.json` (the run's input plan, with the allowance it used) · `run-end.json` (counts and cost) ·
`ledger.jsonl` (this run's lines of the cap ledger).
