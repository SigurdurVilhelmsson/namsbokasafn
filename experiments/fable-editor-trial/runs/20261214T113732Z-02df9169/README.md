# Run 20261214T113732Z-02df9169 — chapter 17's subscript re-request, try 2, 17.4 only

The five 17.4 segments of chapter 17's re-request
([try 1](../20261214T111117Z-3c7986d4/README.md) gives the purpose, the allowance and the approved targets), sent again
on [USER]'s word of 2026-12-14 with one change to the request: the ruling set. 17.4 went first and alone, so that if the
change failed, 17.3 would still have both its remaining tries. Sent with `run-trial.mjs --segment …
--sub-substitutions subscript-substitutions-2026-12-14.json`, interactive, 2026-12-14 11:37:32Z. Promoted from the
records directory with `promote.mjs` (the key was passed, so its leak guard was armed). The comparison built from it is
in [`results/20261214T113732Z-02df9169/`](../../results/20261214T113732Z-02df9169/report.md).

**What changed from try 1.** Try 1 kept *ker* in the cell subscript in 9 of the 10 segments that carry it; in 17.4 it
kept it in all four. The request's `cell → ker` row said "… a cell in cell notation or cell potential", and nothing in
it carried decision 3 (eindex → cell). This run sends `ruling-set-2026-12-14.json`, whose `cell` gloss adds, in
[USER]'s wording: "Not the subscript of a cell-potential symbol, as in E[[sub:cell]] or E°[[sub:cell]]: write that
subscript as cell in the Icelandic, [[sub:cell]], also where the machine translation has [[sub:ker]] (avoid ker)". The
clause rides in the gloss because ruling matching reads only visible prose, which skips the inside of
`E[[sub:cell]]`, so a row of its own could never be sent. Checked before sending: this run's request body differs from
the one try 1 sent for 17.4 in that gloss and nothing else.

**What this run answered.** Every subscript as ruled: *cell* in all four cell subscripts, *katóða*/*anóða* in the
electrode ones.

| Segment | Outcome |
| --- | --- |
| `m68824:para:fs-idp18466656`, `m68824:entry:auto-80` | equal their approved targets |
| `m68824:para:fs-idp72968608` | ruled words right; *kersteikninguna* (the released word) where the target has *kertáknunina*, for "cell schematic", which no ruling covers |
| `m68824:para:fs-idp34686320` | ruled words right; *sjálfsprottið* (released) where the target has *sjálfgengt* |
| `m68824:para:fs-idp47526144` | ruled words right; *sjálfsprottið*/*sjálfsprotta* and *sink(II)jónarinnar* (released) where the target has *sjálfgengt*/*sjálfgenga* and *sink(II)jóna* |

[USER] accepted the three reworded answers as Fable wrote them (2026-12-14), so 17.4 is whole from this run: 5 of 5.
*Sjálfsprott-* is the minority form (chapter 17's released text: *sjálfgeng-* 81, *sjálfsprott-* 9) and no ruling
covers bare "spontaneous"; it is for the editors' list. **Nothing from this run is promoted yet**: 17.4 stays held until
17.3 comes back whole, and any layer entry waits for [USER]'s production count.

|                       |                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Model                 | `claude-fable-5-2`, effort `high`, `max_tokens` 64000, interactive                                      |
| Prompt                | `prompt-v1.md`, sha256 `095c966d99dacfb39eb929a6e35efdf275cffa2ddbdbf58016af89b4172128f9`               |
| Ruling set            | `ruling-set-2026-12-14.json`, sha256 `c7ff33940ab357fa9ef8ca15e4c54aefcd84f4812148851e9d094e790b1c106a` |
| Subscript allowance   | `subscript-substitutions-2026-12-14.json`, sha256 `a73b35a68272b09776385f8b13cc06e5480dfab2afd2b1c362423f8f013ea302` |
| Harness commit        | `05f40fdb5cc1c03b59c5f3e30fbbfe00a0f4caf3`, clean                                                       |
| Run cap               | USD 150 (`CAP_USD` raised to 150 for chapter 17's re-request on its branch only; to return to 100)      |
| Requests              | 1 planned, 1 sent, 1 succeeded; no refusal, truncation or error                                         |
| Tokens                | input 7,574; output 2,229, of which thinking 1,568                                                      |
| Segments              | 5 edited, none refused                                                                                  |

## Cost

USD 0.149752 (`run-end.json`), 19 ISK at **126 ISK per USD**, the rate the project lead set for the trial's record on
2026-11-24 (`runs/20261123T215036Z-63b1603d/README.md`); convert from the USD figure for another rate.

## Files

`run.json` (the run record) · `requests.jsonl` / `responses.jsonl` (what was sent and received) ·
`fable-editor.json` (the run's input plan, with the allowance it used) · `run-end.json` (counts and cost) ·
`ledger.jsonl` (this run's lines of the cap ledger).
