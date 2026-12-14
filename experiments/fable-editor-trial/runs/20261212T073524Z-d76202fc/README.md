# Run 20261212T073524Z-d76202fc — re-request of chapter 7's key-terms entry for lattice energy

One segment, `m68741:glossary-term:fs-idp29295648-term`, requested again on [USER]'s word of 2026-12-12, because the
Fable layer gives *kristalsgrindarorka* where the ruling is *grindarorka*
([record](../../../../docs/decisions/2026-10-29-glossary-ruling-conflicts-resolved.md)). Sent with
`run-trial.mjs --segment`, interactive, 2026-12-12 07:35:24Z, as §C292's
[design](../../../../docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md) lays out. Promoted from
the records directory with `promote.mjs` (the key was passed, so its leak guard was armed). The comparison built from
it is in [`results/20261212T073524Z-d76202fc/`](../../results/20261212T073524Z-d76202fc/report.md).

**Why a second request.** The chapter's own run, [`20261124T144108Z-16772057`](../20261124T144108Z-16772057/), carried
the same ruling, and Fable answered `grindarorka (Δ[[i:H]][[sub:grind]])`. The marker check refuses any change inside
a subscript (here *grindar* to *grind*), so the whole edit was refused and the machine translation stayed.

**What this run answered.** `grindarorka (Δ[[i:H]][[sub:grindar]])`, tagged `terminology`: the ruled word, with the
subscript as it was sent. The marker check passes it because every marker's fixed part is unchanged, the subscript's
text included; that check does not judge the words. Compared as a whole value, the answer also equals the marker form
of the text [USER] named, *grindarorka (ΔHgrindar)*. That is the only text the layer is to take: the unit's `segments`
entry in `layer-sources.json` must declare it as `expect`, and `tools/promote-fable-layer.js` refuses any other (design
§5.4). Up to three tries were allowed; this is the first, and the other two are not used. The subscript *grindar* still
differs from the chapter's other lattice-energy symbols, which have *grind*.

|                       |                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Model                 | `claude-fable-5-2`, effort `high`, `max_tokens` 64000, interactive                                      |
| Prompt                | `prompt-v1.md`, sha256 `095c966d99dacfb39eb929a6e35efdf275cffa2ddbdbf58016af89b4172128f9`               |
| Ruling set            | `ruling-set-2026-12-05.json`, sha256 `668c17890976150a6851663bda50be8fdd21a49b41ad5339ddfbf3225d26c1ad` |
| Harness commit        | `ec240a165671488e6a664ab8c0bd632a9fed99ab`, clean                                                       |
| Run cap               | USD 150 (`CAP_USD` raised to 150 for this run on its branch only; returned to 100 after it)             |
| Requests              | 1 planned, 1 sent, 1 succeeded; no refusal, truncation or error                                         |
| Tokens                | input 16,765; output 186, of which thinking 111                                                         |
| Segments Fable edited | 1 of 1                                                                                                  |

## Cost

USD 0.14156 (`run-end.json`), 18 ISK at **126 ISK per USD**, the rate the project lead set for the trial's record on
2026-11-24 (`runs/20261123T215036Z-63b1603d/README.md`); convert from the USD figure for another rate.

## Files

`run.json` (the run record) · `requests.jsonl` / `responses.jsonl` (what was sent and received) ·
`fable-editor.json` (the run's input plan) · `run-end.json` (counts and cost) · `ledger.jsonl` (this run's lines
of the cap ledger).
