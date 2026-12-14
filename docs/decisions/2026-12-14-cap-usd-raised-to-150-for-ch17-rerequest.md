# Decision: the paid-AI ceiling CAP_USD rises from USD 100 to USD 150 for chapter 17's 11-segment Fable re-request (decisions 2 and 3), on the run's branch only, and returns to USD 100 after the run

- **Date:** 2026-12-14
- **Status:** Superseded by `docs/decisions/2026-12-14-cap-usd-back-to-100-after-ch17-rerequest.md` (`CAP_USD` returned to USD 100 after the run)
- **Context owners:** [USER] (ruled in chat on 2026-12-14: "raise CAP_USD to 150 on the run's branch for the
  chapter 17 run only, and back to 100 afterwards"; then chose route (a) and asked to see the targets before any paid
  call); [CODE] measured the ledger and the arithmetic below
- **Supersedes:** `docs/decisions/2026-12-12-cap-usd-back-to-100-after-lattice-run.md`
- **Related:**
  - `tools/ai-review/config.js` (`CAP_USD`, the enforceable value) and `tools/__tests__/ai-review-config.test.js`,
    which pins it;
  - `tools/ai-review/ledger.js` (`reserve`, which applies the ceiling);
  - `experiments/fable-editor-trial/run-trial.mjs` (`--cap-usd`, which may not exceed `CAP_USD`;
    `--sub-substitutions`, the subscript allowance this run uses);
  - `experiments/fable-editor-trial/subscript-substitutions-2026-12-14.json` (the allowance: which subscripts the run
    may change, in which 11 segments);
  - `docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md` (the design a segment re-request
    follows, `expect` and its limit of three tries included);
  - `docs/decisions/2026-12-12-cap-usd-raised-to-150-for-lattice-rerequest.md` (the precedent: the same raise, for
    one run, on the run's branch);
  - `docs/decisions/2026-12-05-chemistry-rulings-provisional-and-reversible.md` (why the allowance is a dated file);
  - the active register, whose 2026-12-14 entry records the rulings and owns what happens next.

> **FROZEN EVIDENCE — banner-dated 2026-12-14.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

[USER] ruled on 2026-12-13 (decisions 2 and 3 of the sync rulings) that chapter 17's electrode subscripts become
*katóða* and *anóða* and its cell index stays *cell*, by a Fable run. On 2026-12-14 a count on the rendered pages
placed the change in 11 segments of three units, and [USER] added a fifteenth place (*E*°<sub>skaut</sub> in 17.3).
The Fable layer changes only by a new recorded run, and that run goes through the Fable editor trial's runner, whose
ledger already holds more than `CAP_USD`. How does this run get room to spend?

## Decision

`CAP_USD` becomes USD 150 on the run's branch (`feat/ch17-subscript-rerequest`) only, for this one re-request, which
uses `--cap-usd 150`. It returns to USD 100 in its own commit on the same branch as soon as the tries end, whether one
lands or not. The branch is pushed only after that commit. So no pushed head of the branch, and no state of `main`,
has `CAP_USD` at 150.

## Reasoning

### The ledger, measured 2026-12-14 (read-only)

- The trial's ledger, read with `summarizeLedger`: 93 lines, USD 135.634072 settled, nothing open. It has not changed
  since chapter 7's lattice-energy run of 2026-12-12.
- `reserve` compares committed spend plus the new reservation with the cap, and `run-trial.mjs` refuses a `--cap-usd`
  above `CAP_USD`. At USD 100 the first reservation is refused.

### USD 150 is a ceiling, not new spend

- The runner's free dry run sends three requests, one per unit, holding the 11 segments. Its rough worst case, if
  every answer used all of `max_tokens` (64,000), is about USD 7.90 for all three. A request reserves its worst case
  before it is sent and settles its real cost afterwards, one request at a time.
- USD 150 less USD 135.63 leaves USD 14.37. That covers one try's worst case, and each try settles before the next
  is sent.
- The expected cost is about USD 0.3 to 0.5 a try: the dry run estimates about 24,800 input tokens, at USD 8 per
  million, and an answer of a few thousand output tokens, at USD 40 per million. Chapter 7's one-segment run cost
  USD 0.14156.

### Why the run needs more than money

The trial's marker check froze every subscript body, so a re-request would have been refused just as November's run
was. Its chapter run (`20261124T164235Z-deca4a7f`) refused 9 of the 11 segments, 4 of them with exactly the ruled
subscripts proposed. [USER] chose route (a) on 2026-12-14: a narrow, test-first change that admits only the ruled
substitutions in these segments, in a dated file the run's trial record carries. That change is on the same branch,
in its own commit, before this one.

### One ledger history, and a raise that no pushed head carries

As on 2026-12-07 and 2026-12-12, the raise keeps the trial's records and ledger as one history. While it stands it
lifts the ceiling of every ledger in this checkout, the book's AI-review ledger included, so it stands only while the
run takes place, and only in this checkout.

## Consequences

- The branch carries two commits around the run: this raise, with the pinned test, and a return to USD 100, with a
  record that supersedes this one. The return lands even if every try fails.
- No paid call is made until [USER] has seen the targets: the text each of the 11 segments is to take, which the
  layer's `expect` gate (design §5.4) then holds the answer to.
- If no try lands, the run stops and is reported. A further try, or another route, is a new decision.
- Landing an answer changes three frozen study units (`m68822`, `m68823`, `m68824`), so it is a re-cut. [USER] ruled it
  on 2026-12-14, once [USER]'s production count shows 0 rows; this record does not authorize it.
- Nothing is foreclosed. The return restores the state of the record this supersedes.

## Alternatives considered

1. **A new records directory, so a new, empty ledger.** No code change. Rejected for the reason given on 2026-12-07:
   it restarts a cap meant as a running total and splits the trial's history over two directories.
2. **Accept November's proposals for the four segments whose subscripts are already as ruled.** No paid run for
   those four. Not chosen: it leaves seven segments unfixed, and [USER] chose a run for all eleven.
3. **Leave the segments for the editors** (route (b)). Not chosen: [USER] chose route (a).
