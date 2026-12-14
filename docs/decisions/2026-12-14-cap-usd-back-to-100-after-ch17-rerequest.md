# Decision: the paid-AI ceiling CAP_USD returns from USD 150 to USD 100 after chapter 17's Fable re-request

- **Date:** 2026-12-14
- **Status:** Accepted
- **Context owners:** [USER] (ruled in chat on 2026-12-14 that the raise was for the chapter 17 run only and returns
  to USD 100 afterwards, then, after accepting 17.3's answers, asked for the return in its own commit with this
  superseding record); [CODE] measured the runs and the ledger below
- **Supersedes:** `docs/decisions/2026-12-14-cap-usd-raised-to-150-for-ch17-rerequest.md`
- **Related:**
  - `tools/ai-review/config.js` (`CAP_USD`, the enforceable value) and `tools/__tests__/ai-review-config.test.js`,
    which pins it;
  - `tools/ai-review/ledger.js` (`reserve`, which applies the ceiling; `summarizeLedger`, which measured the ledger);
  - `experiments/fable-editor-trial/ch17-rerequest-2026-12-14/README.md` and the three run READMEs it links;
  - the active register, which owns what happens next.

> **FROZEN EVIDENCE — banner-dated 2026-12-14.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

`CAP_USD` was raised from USD 100 to USD 150 earlier the same day, on the run's branch only, for chapter 17's
re-request of at most three tries per section. That record committed the branch to a return once the run was over.
Is it over, and does the ceiling return?

## Decision

`CAP_USD` returns to USD 100, in its own commit on the run's branch (`feat/ch17-subscript-rerequest`), before the
branch is pushed. The branch therefore leaves `CAP_USD` where `main` has it.

## Reasoning

### The run the raise existed for has ended

Three paid calls were made, and every section came back whole on its ruled subscripts, with every answer accepted by
[USER]:

- try 1, run `20261214T111117Z-3c7986d4`, 11 segments: USD 0.700056. 17.2's key term came back as approved; 17.3 and
  17.4 kept *ker* in the cell subscript.
- 17.4's try 2, run `20261214T113732Z-02df9169`, sent with `ruling-set-2026-12-14.json` (the `cell` gloss carrying
  decision 3): USD 0.149752. Whole.
- 17.3's try 2, run `20261214T114255Z-192f83b4`, the same request: USD 0.47124. Whole.

USD 1.321048 in all, each from the run's `run-end.json`. No section needs its third try.

### The ledger is closed

The trial's ledger, read with `summarizeLedger` after the last run: 108 lines, USD 136.95512 settled, nothing open.
That is USD 135.634072 before the runs plus the USD 1.321048 above, and the first 93 lines are byte for byte the
ledger as it stood before them.

### No further run on this branch needs the room

What follows (the layer entries once [USER]'s production count shows 0 rows, the re-cut of 17.2, 17.3 and 17.4, the
re-render) makes no paid call. A later paid run on this ledger would again need a ceiling above what it now holds,
and would be a new decision.

## Consequences

- The branch carries the raise and this return as two commits, so its net change to `CAP_USD` is none.
- The trial's ledger stays above USD 100, so any further paid use of it is refused until someone rules again.
- Nothing else is foreclosed.

## Alternatives considered

1. **Keep USD 150 until the layer entries land.** Rejected: they make no paid call, and a merged raise would put
   USD 150 on `main` for every ledger.
