# Decision: the paid-AI ceiling CAP_USD rises from USD 100 to USD 150 for a one-segment Fable re-request (chapter 7's key-terms entry for lattice energy), on the run's branch only, and returns to USD 100 after the run

- **Date:** 2026-12-12
- **Status:** Superseded by `docs/decisions/2026-12-12-cap-usd-back-to-100-after-lattice-run.md` (`CAP_USD` back to USD 100 after the run)
- **Context owners:** [USER] (ruled in chat on 2026-12-12: raise it to USD 150 on this branch for this run only, then
  back to 100, and make up to three tries; Claude had recommended this route); [CODE] measured the ledger and the
  arithmetic below
- **Supersedes:** `docs/decisions/2026-12-07-cap-usd-back-to-100-after-c292-run.md`
- **Related:**
  - `tools/ai-review/config.js` (`CAP_USD`, the enforceable value) and `tools/__tests__/ai-review-config.test.js`,
    which pins it;
  - `tools/ai-review/ledger.js` (`reserve`, which applies the ceiling);
  - `experiments/fable-editor-trial/run-trial.mjs` (`--cap-usd`, which may not exceed `CAP_USD`);
  - `docs/superpowers/specs/2026-12-05-c292-fable-segment-rerequest-design.md` (the design a segment re-request
    follows, its limit of three tries included);
  - `docs/decisions/2026-12-07-cap-usd-raised-to-150-for-c292-rerequest.md` (the precedent: the same raise, for one
    run, on the run's branch);
  - `docs/decisions/2026-10-29-glossary-ruling-conflicts-resolved.md` (the ruling the re-request carries: lattice
    energy is *grindarorka*);
  - the active register, which owns what happens next.

> **FROZEN EVIDENCE — banner-dated 2026-12-12.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

[USER] ruled that the Fable layer's key-terms entry for lattice energy
(`m68741:glossary-term:fs-idp29295648-term`) be requested again, because it reads *kristalsgrindarorka* where the
ruling is *grindarorka*. The Fable layer changes only by a new recorded run, and the run goes through the Fable
editor trial's runner. That trial's ledger already holds more than `CAP_USD`, so `reserve` refuses any reservation.
The 2026-12-07 return record said that a later paid run on this ledger would be a new decision. How does this run
get room to spend?

## Decision

`CAP_USD` becomes USD 150 on the run's branch (`feat/chem-release-rulings-2026-12-10`) only, for this one re-request,
which uses `--cap-usd 150` and may be tried at most three times. It returns to USD 100 in its own commit on the same
branch as soon as the tries end, whether one lands or not, and the branch is pushed only after that commit. So no
pushed head of the branch, and no state of `main`, has `CAP_USD` at 150.

## Reasoning

### The ledger, measured 2026-12-12 (read-only)

- The trial's ledger: 90 lines, USD 135.492512 settled, nothing open, unchanged since §C292's runs of 2026-12-07.
- `reserve` compares committed spend plus the new reservation with the cap, and `run-trial.mjs` refuses a `--cap-usd`
  above `CAP_USD`.

### USD 150 is a ceiling, not new spend

- The runner's free dry run puts this one request at about 13,500 input tokens and a worst case of about USD 2.68.
  A request reserves its worst case before it is sent and settles its real cost afterwards.
- USD 150 less USD 135.49 leaves USD 14.51, which covers three worst cases. The expected cost is about USD 0.12 to
  0.20 a try, projected from §C292's five requests (USD 0.279048 in all).

### What the run can and cannot change

- The whole-book run of 2026-11-24 already carried this ruling. Fable answered *grindarorka* for the entry, and also
  changed the subscript from *grindar* to *grind*. The trial's marker check refuses any change inside a subscript,
  so the whole edit was refused and the machine translation stayed.
- So the subscript must stay *grindar*, and the ruling fixes the word. The layer takes only the text its entry
  declares (`expect`, design §5.4), so the one text a re-request can land is
  `grindarorka (Δ[[i:H]][[sub:grindar]])`, the marker form of the *grindarorka (ΔHgrindar)* [USER] named when ruling on
  the cap. The prompt may not change between a chapter's run and its re-request, so a try can be refused again for the
  same reason. That is why the tries are limited.

### One ledger history, and a raise that no pushed head carries

As on 2026-12-07, the raise keeps the trial's records and ledger as one history. While it stands it lifts the ceiling
of every ledger in this checkout, the book's AI-review ledger included, so it stands only for the minutes the run
takes, and only in this checkout.

## Consequences

- The branch carries two commits around the run: this raise, with the pinned test, and a return to USD 100, with a
  record that supersedes this one. The return lands even if every try fails.
- If no try lands, the run stops and is reported. A further try, or another route, is a new decision.
- Landing an answer changes a frozen study unit, so it is a re-cut. This record does not authorize that; [USER]
  holds it until the production count of openings and saved edits on the unit.
- Nothing is foreclosed. The return restores the state of the record this supersedes.

## Alternatives considered

1. **A new records directory, so a new, empty ledger.** No code change. Rejected for the reason given on 2026-12-07:
   it restarts a cap meant as a running total and splits the trial's history over two directories.
2. **Accept the answer of 2026-11-24 for this one entry.** No paid run, and the same letters readers see today
   (*grindarorka (ΔHgrind)*; the live page shows them as plain text, without the italic *H* or the subscript this
   answer would have). Not chosen now: it needs a one-entry exception to a check that protects formulas. It stays
   available if the tries fail.
3. **Leave the entry for the editors.** Not chosen: [USER] ruled for a new run.
