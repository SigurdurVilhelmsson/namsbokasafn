# Run 20261214T111117Z-3c7986d4 — chapter 17's subscript re-request, try 1

Eleven segments of 17.2, 17.3 and 17.4, requested again on [USER]'s word of 2026-12-14, to carry out their answers
to decisions 2 and 3 of 2026-12-13 (`test-results/chemistry-sync-decisions-2026-12-13/rulings.json`, on #1001's
branch): the electrode subscripts become *katóða*/*anóða* (from *bakskaut*/*forskaut*/*skaut*), and the subscript in
E-cell and its relatives becomes *cell* (from *ker*). Sent with `run-trial.mjs --segment … --sub-substitutions
subscript-substitutions-2026-12-14.json`, interactive, 2026-12-14 11:11:17Z, as §C292's
[design](../../../../docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md) lays out. Promoted from
the records directory with `promote.mjs` (the key was passed, so its leak guard was armed). The comparison built from
it is in [`results/20261214T111117Z-3c7986d4/`](../../results/20261214T111117Z-3c7986d4/report.md).

**Why the allowance.** The marker check refuses any change inside a subscript, and the rulings change subscripts.
`subscript-substitutions-2026-12-14.json` admits, in these 11 segments only, the ruled substitutions *bakskaut →
katóða*, *forskaut → anóða*, *skaut → katóða* and *ker → cell*, and only as a whole: an answer that makes some of a
segment's ruled substitutions and not the others is refused.

**The targets.** Before the run [USER] approved one target text per segment (answers recorded 2026-12-14 11:02Z):
Fable's answer for that segment in the chapter's run of 2026-11-24 ([`20261124T164235Z-deca4a7f`](../20261124T164235Z-deca4a7f/)),
with its subscripts set as ruled. [USER] also ruled that the ruled words are fixed now and that an answer whose other
wording differs is read by [USER] before it lands, and that an answer missing a ruled word is never offered.

**What this run answered.** One cause covers every miss: Fable kept *ker* in the cell subscript in 9 of the 10
segments that carry it, while it set every electrode subscript as ruled.

| Segment | Outcome |
| --- | --- |
| `m68822:glossary-term:fs-idm153779040-term` | equals its target |
| `m68824:para:fs-idp47526144` | ruled words right; differs from its target in one word (*sink(II)jónarinnar*, the released wording, where the target has *sink(II)jóna*) |
| `m68823:para:fs-idm172543920`, `…fs-idm225182656`, `…fs-idm223903632`, `m68824:para:fs-idp18466656` | refused by the marker check: electrodes set as ruled, *ker* kept, so the substitution was partial. Each is admitted once only *ker* is set to *cell* (checked on `markerProblem`, 2026-12-14). The report lists only the electrode change because *ker* did not move |
| `m68823:para:fs-idm173091280`, `…fs-idp43740416`, `m68824:para:fs-idp72968608`, `…fs-idp34686320` | edited, but *ker* kept: never offered |
| `m68824:entry:auto-80` | unchanged |

By section: 17.2 1 of 1 usable, 17.3 0 of 5, 17.4 1 of 5. **Nothing from this run is promoted.** [USER] holds 17.2's
term and 17.4's paragraph until 17.3 and 17.4 come back whole (2026-12-14), because a unit takes its text from one
segment run only and a later try re-sends the whole section; any layer entry also waits for [USER]'s production count.

**The rows sent.** For 17.3 and 17.4 the `cell`, `cell potential`, `cathode` and `anode` rows this run sent are
byte-identical to those the 2026-11-24 run sent for the same units, although the ruling sets differ by sha256. With
the same rows, 17.4 wrote *cell* in November and kept *ker* here. The `cell → ker` row's sense reads "… a cell in cell
notation or cell potential", and nothing in the request carried decision 3.

|                       |                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Model                 | `claude-fable-5-2`, effort `high`, `max_tokens` 64000, interactive                                      |
| Prompt                | `prompt-v1.md`, sha256 `095c966d99dacfb39eb929a6e35efdf275cffa2ddbdbf58016af89b4172128f9`               |
| Ruling set            | `ruling-set-2026-12-05.json`, sha256 `668c17890976150a6851663bda50be8fdd21a49b41ad5339ddfbf3225d26c1ad` |
| Subscript allowance   | `subscript-substitutions-2026-12-14.json`, sha256 `a73b35a68272b09776385f8b13cc06e5480dfab2afd2b1c362423f8f013ea302` |
| Harness commit        | `9fae7012c59169a2578f2a3b0047bbf71ce02832`, clean                                                       |
| Run cap               | USD 150 (`CAP_USD` raised to 150 for chapter 17's re-request on its branch only; to return to 100)      |
| Requests              | 3 planned, 3 sent, 3 succeeded; no refusal, truncation or error                                         |
| Tokens                | input 30,517; output 11,398, of which thinking 8,576                                                    |
| Segments              | 6 edited, 4 refused by the marker check, 1 unchanged                                                    |

## Cost

USD 0.700056 (`run-end.json`), 88 ISK at **126 ISK per USD**, the rate the project lead set for the trial's record on
2026-11-24 (`runs/20261123T215036Z-63b1603d/README.md`); convert from the USD figure for another rate.

## Files

`run.json` (the run record) · `requests.jsonl` / `responses.jsonl` (what was sent and received) ·
`fable-editor.json` (the run's input plan, with the allowance it used) · `run-end.json` (counts and cost) ·
`ledger.jsonl` (this run's lines of the cap ledger).
