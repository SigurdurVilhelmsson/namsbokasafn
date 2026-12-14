# Decision: the paid-AI ceiling CAP_USD returns from USD 150 to USD 100 after §C292's five-segment re-request

- **Date:** 2026-12-07
- **Status:** Superseded by `docs/decisions/2026-12-12-cap-usd-raised-to-150-for-lattice-rerequest.md` (`CAP_USD` USD 150 for a one-segment re-request, on that run's branch only)
- **Context owners:** [USER] (ruled in chat on 2026-12-07 that the raise was for this run and returns to USD 100
  afterwards, option (a) of Q2 in the register's 2026-12-06 overnight ⏸ block); [CODE] measured the run and the
  ledger below
- **Supersedes:** `docs/decisions/2026-12-07-cap-usd-raised-to-150-for-c292-rerequest.md`
- **Related:**
  - `tools/ai-review/config.js` (`CAP_USD`, the enforceable value) and `tools/__tests__/ai-review-config.test.js`,
    which pins it;
  - `tools/ai-review/ledger.js` (`reserve`, which applies the ceiling);
  - `docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md` (§C292's design);
  - the active register's §C292, which owns what happens next.

> **FROZEN EVIDENCE — banner-dated 2026-12-07.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

`CAP_USD` was raised from USD 100 to USD 150 earlier the same day, on the run's branch only, for §C292's paid run.
That record committed the branch to a return as soon as the run ended. The run has ended. Does the ceiling return?

## Decision

`CAP_USD` returns to USD 100, in its own commit on the run's branch (`content/c292-rerequest-2026-12-07`), before
the branch is offered for merging. The branch therefore leaves `CAP_USD` where `main` has it, and `main` never
carried USD 150.

## Reasoning

### The run the raise existed for has ended

- Three runs, one per chapter, every one `complete`, measured from their `run-end.json` records:
  `20261207T193203Z-484ebd84` (ch11, one request, USD 0.013472), `20261207T193253Z-b5df64a2` (ch10, two requests,
  USD 0.206216) and `20261207T193259Z-1e0618f4` (ch18, two requests, USD 0.05936). Five requests, five usable
  answers, USD 0.279048 in all.
- The trial's ledger, read with `summarizeLedger` after the runs: 90 lines, USD 135.4925 settled, nothing open. Its
  15 new lines are one reserve, settle and release per request, and today's settles sum to the runs' total.

### No further run on this branch needs the room

The raise was for this run only. What follows in §C292's order (promotion, the comparison report, the re-cut and
`promote-fable-layer.js`) makes no paid call. A later paid run on the trial's ledger would again need a ceiling
above the USD 135.49 it now holds, and would be a new decision.

## Consequences

- The run's branch carries the raise and this return as two commits, so its net change to `CAP_USD` is none.
- The trial's ledger stays above USD 100, so any further paid use of it is refused until someone rules again. That
  is the ceiling working as intended, as after 2026-11-24.
- Nothing else is foreclosed.

## Alternatives considered

1. **Keep USD 150 on the branch until the branch merges.** Rejected: nothing on the branch needs it after the run,
   and a merged raise would put USD 150 on `main` for every ledger.
2. **Return it on `main` instead.** Not applicable: `main` never carried the raise.
