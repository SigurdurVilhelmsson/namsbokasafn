# Decision: the chemistry release meets 1.8's quality-check leg and its term condition, at `d2b20edd3`

- **Date:** 2026-12-14
- **Status:** Superseded by `docs/decisions/2026-12-14-chemistry-release-qc-group5-confirmed.md` ([USER] confirmed on 2026-12-14 that the 13 December answers carry to `d2b20edd3`, and ruled that the equation audit's scope changes nothing)
- **Context owners:** [USER] (ruled decisions 23 to 27 on 2026-12-13, on a private review page); [CODE] ran the checks at `d2b20edd3` on [USER]'s word of 2026-12-14 and found nothing the 13 December answers did not cover
- **Supersedes:** none
- **Related:**
  - `docs/decisions/2026-11-08-chemistry-sync-path-answers.md` (answer 2: which checks count, and what "pass" means);
  - `test-results/chemistry-sync-decisions-2026-12-13/` (the 29 answers, as read on 2026-12-13);
  - `test-results/chemistry-release-qc-2026-12-14/` (the checks at `d2b20edd3`, with the helper scripts);
  - `experiments/terminology-consistency/` on PR #985 (the term count, its results at `d2b20edd3`);
  - the campaign register, `docs/plans/2026-07-21-post-item17-followup-campaign.md` (its ⏭ 2026-12-13 entry for the rulings and its ⏭ 2026-12-14 entry for group 5).

> **FROZEN EVIDENCE — banner-dated 2026-12-14.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

Before chemistry's Fable text reaches readers, item 1.8 asks that the free quality checks pass and that terms be at least as consistent as on live. Answer 2 of 2026-11-08 counts five checks that read the prepared pages: the render-fidelity check, `audit-render-output`, `audit-equation-notation`, the §C82 battery's output tier and the marker census. "Pass" there means every counted check exits 0, with any remaining finding judged and recorded. Two of the five cannot meet that as written for this book: `audit-render-output` exits 1 on 22 of 23 chapters, and the battery's output tier runs none of its checks from its own command. Does the release meet the leg, and on which commit?

## Decision

Yes, at `d2b20edd3`. [USER] ruled on 2026-12-13 (decisions 23 to 27, each as recommended):

- **23, the term condition:** met.
- **24, Q4:** §C206's new render-fidelity baseline, taken from the rebuilt book on 6 December, is accepted.
- **25, the page audit:** its 391 issues are accepted as one group, with nothing to mend before the sync.
- **26, the fifth check:** a run of the output tier made with a helper script that calls each check directly is accepted in place of its own command.
- **27, the evidence:** the check results are kept in the repository, and #985 is brought up to date for [USER] to merge.

Those answers rested on runs at `d966748d0`. The release then opened again for chapter 17's run and chapter 10's picture. On 2026-12-14 every check was run again at `d2b20edd3` and gave the same results. So the answers apply to that commit.

## Reasoning

### The checks at `d2b20edd3` give what [USER] ruled on

Measured on 2026-12-14 (`test-results/chemistry-release-qc-2026-12-14/`):

- **Render fidelity:** 0 findings, 23 of 23 chapters checked. Its control finds a picture removed in memory.
- **Equation notation:** 0 issues.
- **Marker census:** no raw `[[` in 251 pages. Its control finds a planted one.
- **The page audit:** the same 391 issues, its 23 outputs byte-identical to 13 December's.
- **The fifth check:** 149 modules, every one rebuilt equal to its committed file; R1 to R3 pass on all; all 745 result rows equal to 13 December's by value.
- **The term count:** 542 of 607 taught terms consistent in the release against 401 on live, as on 13 December, with the same four terms lost. Against the run at `d966748d0`, six chapter 17 terms change by value, each towards the ruled word, and none changes class. The second count is 62.6% → 89.1%.

The 13 December answers said that anything new goes to [USER]. Nothing new was found.

### Why the two checks that cannot "exit 0" are accepted as run

- **The page audit** looks only at a section's own page, while the book puts exercises, answers and key terms on pages of their own. Nearly every issue says something is "missing" that stands on another page of the same chapter. Live gives 388 issues of the same kinds, and every one of 1,073 in-page links on the release found its target (13 December, at `d966748d0`).
- **The fifth check's** own command skips its parts because the step that builds each check's context was never built. Building it, with tests, would count against the editor freeze. The helper calls the same check functions the battery would.

### Which commit

The sync is taken from a checkout of the deployed commit. Every check above reads the tree, so a later change to chemistry's pages, pictures or text would need them again.

## Consequences

- 1.8's quality-check leg and its term condition count as met **for `d2b20edd3`**. A change to chemistry's prepared pages, its Fable layer or its English before the sync asks for these checks again on the new commit. The earlier answers cover only what the new run repeats.
- The page audit cannot pass for this book as laid out. A later run is judged against this accepted set **by value**, not by its exit code; an issue outside the set goes to [USER].
- The output tier's context step remains unbuilt. Until it exists, its run depends on `test-results/chemistry-release-qc-2026-12-14/scripts/fifth-check.mjs`, which also needs the untracked schema files of `experiments/cnxml-validation-gate/external/`. Building it is open work, owned by the register.
- The term counts say whether a word is used consistently or as ruled, not whether it is the right word. Chemistry's wording rulings stay provisional (CLAUDE.md), and the editors' review in January may change them.

## Alternatives considered

1. **Build the output tier's missing step first, with tests** (offered as decision 26's other option): rejected by [USER]. It would count against the editor freeze, and the run it would make is the run the helper made.
2. **Go through the 391 audit issues one by one** (decision 25's other option): rejected by [USER]. Hours of work at no cost, and no page was likely to change.
3. **Show the 39 baseline differences first** (decision 24's other option): not chosen. Each difference is a change [USER] ordered or a place where the old page was wrong.
4. **Keep the evidence off-repo:** rejected (decision 27). It is the evidence for this release and for the later paper.
