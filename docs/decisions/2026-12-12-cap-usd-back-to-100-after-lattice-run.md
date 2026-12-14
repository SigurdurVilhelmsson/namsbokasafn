# Decision: the paid-AI ceiling CAP_USD returns from USD 150 to USD 100 after the one-segment re-request of chapter 7's key-terms entry for lattice energy

- **Date:** 2026-12-12
- **Status:** Superseded by `docs/decisions/2026-12-14-cap-usd-raised-to-150-for-ch17-rerequest.md` (`CAP_USD` raised to USD 150 again for chapter 17's re-request, on that run's branch only)
- **Context owners:** [USER] (ruled in chat on 2026-12-12 that the raise was for this run only and returns to USD 100
  afterwards); [CODE] measured the run and the ledger below
- **Supersedes:** `docs/decisions/2026-12-12-cap-usd-raised-to-150-for-lattice-rerequest.md`
- **Related:**
  - `tools/ai-review/config.js` (`CAP_USD`, the enforceable value) and `tools/__tests__/ai-review-config.test.js`,
    which pins it;
  - `tools/ai-review/ledger.js` (`reserve`, which applies the ceiling);
  - `docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md` (the design the re-request followed);
  - the active register, which owns what happens next.

> **FROZEN EVIDENCE — banner-dated 2026-12-12.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

`CAP_USD` was raised from USD 100 to USD 150 earlier the same day, on this branch only, for one re-request of at most
three tries. That record committed the branch to a return as soon as the tries ended. Have they ended, and does the
ceiling return?

## Decision

`CAP_USD` returns to USD 100, in its own commit on the run's branch (`feat/chem-release-rulings-2026-12-10`), before
the branch is pushed. The branch therefore leaves `CAP_USD` where `main` has it.

## Reasoning

### The run the raise existed for has ended

- One try was made and it was enough: run `20261212T073524Z-d76202fc`, one request, `complete`, USD 0.14156 from its
  `run-end.json`. Its answer equals the one text that can land, `grindarorka (Δ[[i:H]][[sub:grindar]])`, compared as
  a whole value. The second and third tries are not used.
- The trial's ledger, read with `summarizeLedger` after the run: 93 lines, USD 135.634072 settled, nothing open. The
  three new lines are the request's reserve, settle and release, and the first 90 are unchanged.

### No further run on this branch needs the room

What follows (promotion of the run's records, the comparison report and, if [USER] releases it, the re-cut and the
layer change) makes no paid call. A later paid run on this ledger would again need a ceiling above what it now holds,
and would be a new decision.

## Consequences

- The branch carries the raise and this return as two commits, so its net change to `CAP_USD` is none.
- The trial's ledger stays above USD 100, so any further paid use of it is refused until someone rules again.
- Nothing else is foreclosed.

## Alternatives considered

1. **Keep USD 150 until the branch merges.** Rejected: nothing on the branch needs it, and a merged raise would put
   USD 150 on `main` for every ledger.
