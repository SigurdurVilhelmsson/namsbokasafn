# Decision: [USER] confirms that the 13 December answers on group 5 carry to `d2b20edd3`, and that the equation audit's scope changes nothing

- **Date:** 2026-12-14
- **Status:** Accepted
- **Context owners:** [USER] (answered in chat on 2026-12-14: "my 13 Dec answers carry to d2b20edd3, and the equation audit's scope changes nothing"); [CODE] ran the checks at `d2b20edd3` and found the scope
- **Supersedes:** `docs/decisions/2026-12-14-chemistry-release-qc-group5.md`
- **Related:**
  - `docs/decisions/2026-11-08-chemistry-sync-path-answers.md` (answer 2: which checks count, and what "pass" means);
  - `test-results/chemistry-sync-decisions-2026-12-13/` (the 29 answers of 2026-12-13, as read that day);
  - `test-results/chemistry-release-qc-2026-12-14/` (the checks at `d2b20edd3`, their controls and the helper scripts);
  - `experiments/terminology-consistency/` on PR #985 (the term count at `d2b20edd3`);
  - the campaign register, `docs/plans/2026-07-21-post-item17-followup-campaign.md` (its ⏭ 2026-12-13 entry for the rulings and its ⏭ 2026-12-14 entries for group 5).

> **FROZEN EVIDENCE — banner-dated 2026-12-14.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

The record this one supersedes was written while group 5's checks were being run again at `d2b20edd3`, before two things were settled:

- **Whether the 13 December answers carry to `d2b20edd3`.** [USER] answered decisions 23 to 27 on 2026-12-13, at `d966748d0`, and said that anything new found at the commit that ships goes to [USER]. The run at `d2b20edd3` found nothing new about the release. Reading that as carrying the answers over was Claude's reading, not [USER]'s ruling. The superseded record was nonetheless marked Accepted.
- **What the equation audit reads.** `tools/audit-equation-notation.js` is one of the five counted checks of the 2026-11-08 answer 2. Its header says it also scans the rendered pages, and the superseded record says the five checks read the prepared pages. Measured on 2026-12-14, it does not read the pages. It reads the source MathML in `books/efnafraedi-2e/02-structure/` (121 equation files) and runs it through `localizeNumbersInMathML`, the number conversion `cnxml-render.js` applies. It checks that every value survives and that a second pass changes nothing. It read the same files on 13 December.

## Decision

[USER] ruled on 2026-12-14:

1. **The 13 December answers carry to `d2b20edd3`.** Item 1.8's quality-check leg and its term condition count as met at the commit the release ships.
2. **The equation audit's scope changes nothing.** It counts as one of the five checks for what it reads: the release's own source equations through the conversion the published equations go through.

## Reasoning

### The run at `d2b20edd3` repeats what [USER] ruled on

Measured on 2026-12-14 (`test-results/chemistry-release-qc-2026-12-14/`, each check with a control that fires):

- **Render fidelity:** 0 findings in 23 chapters.
- **Equation audit:** 0 issues in 5,644 equations.
- **Marker census:** no raw `[[` in 251 pages.
- **Page audit:** the same 391 issues, its output byte-identical to 13 December's.
- **The fifth check:** 149 modules, every one rebuilt equal to its committed file; all 745 result rows equal 13 December's.
- **The term count:** 542 of 607 taught terms consistent, against 401 on live, with the same four lost. Six chapter 17 terms move, each towards the ruled word.
- **Decision 25's comparison with live, measured again:** 388 page-audit issues of the same kinds on live; every one of the release's 1,073 in-page links finds its target.

### The reasons for accepting two checks as run are unchanged

The superseded record gives them: the page audit looks only at a section's own page while the book puts exercises, answers and key terms on pages of their own; the fifth check's own command skips its parts because a step was never built. Neither reason depended on the two points above.

### The equation audit's scope

[USER] ruled that it changes nothing. On record: the audit never read the pages, on 13 December or since, so the 13 December answer covered the same instrument. The page-reading checks are the fidelity check, the marker census and the page audit.

## Consequences

- 1.8's quality-check leg and its term condition count as met **for `d2b20edd3`**. A change to chemistry's prepared pages, its Fable layer or its English before the sync asks for the checks again on the new commit, as the superseded record said.
- The page audit is judged against the accepted set **by value**, not by its exit code; an issue outside that set goes to [USER]. Unchanged.
- The output tier's run still depends on `test-results/chemistry-release-qc-2026-12-14/scripts/fifth-check.mjs` and the untracked schema files of `experiments/cnxml-validation-gate/external/`. Unchanged.
- The equation audit's header is corrected to say what it reads, in a separate change. Its status is the register's.
- The term counts say whether a word is used consistently or as ruled, not whether it is the right word. Chemistry's wording rulings stay provisional (CLAUDE.md).

## Alternatives considered

1. **Edit the earlier record:** rejected. Decision records are append-only; the earlier one gets only its `Status:` line changed.
2. **Give the equation audit a page-reading arm before the sync:** not chosen. [USER] ruled that the scope changes nothing.
3. **Run the checks again:** not needed. Nothing that the checks read has changed since `d2b20edd3`, which is still `main`.
