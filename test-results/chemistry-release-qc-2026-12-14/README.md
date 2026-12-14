# Group 5's checks at `d2b20edd3`, the commit the chemistry release ships (2026-12-14)

> **FROZEN EVIDENCE.** What these checks gave on 2026-12-14, run read-only at `d2b20edd3`. Status and what follows → the campaign register (`docs/plans/2026-07-21-post-item17-followup-campaign.md`), its ⏭ 2026-12-14 entry for group 5. The rulings these results serve → `docs/decisions/2026-12-14-chemistry-release-qc-group5.md`.

On 2026-12-13 [USER] ruled on group 5 of the decisions before the chemistry sync (23 to 27, `test-results/chemistry-sync-decisions-2026-12-13/`). Those answers rested on runs at `d966748d0`. The release then opened again for chapter 17's run and chapter 10's picture, so the register asked for the checks again at the commit that ships (its ⏭ 2026-12-13 entry for the rulings, "What the rulings change"). That commit is `d2b20edd3`, `main` after the release batch of 2026-12-14, deployed to the editing server the same day.

**Result:** every check gives what it gave on 13 December. The only movement is in chapter 17's terms, each towards the ruled word. Nothing new about the release goes to [USER]. One thing is new about an instrument: the equation audit does not read the pages (below). The register's ⏭ 2026-12-14 entry for group 5 asks [USER] about it, and to confirm that the 13 December answers carry to `d2b20edd3`.

## What ran, and where

Everything ran in a throwaway git worktree at `d2b20edd3` with no local change before or after (`git status --porcelain` empty). Its `node_modules` and `server/node_modules` were links to another checkout whose root and server `package.json` and `package-lock.json` are the same as `d2b20edd3`'s. The release checkout the sync is taken from was not touched.

| Check (answer 2 of `docs/decisions/2026-11-08-chemistry-sync-path-answers.md`) | Command, from the checkout | Result | Output |
|---|---|---|---|
| Render fidelity against §C206's baseline | `node tools/cnxml-render-fidelity-check.js --book efnafraedi-2e` | exit 0; 23 of 23 chapters clean, none skipped; 0 findings | `out/fidelity.txt` |
| Its control | `node scripts/fidelity-control.mjs <checkout>`: one `<img>` removed from a ch15 page in memory | 0 findings as is; 2 with the picture removed (a cross-stage drop and an `img` shape drift) | `out/fidelity-control.txt` |
| Equation notation | `node tools/audit-equation-notation.js` | exit 0; 0 issues in 5,644 equations; all 826 with a US-format number convert and convert idempotently | `out/equation-notation.txt` |
| Its control | the same tool on a throwaway book holding one planted equation with mixed US/IS numbers (`out/equation-notation-control-book/`), run with that book's parent as the working directory | exit 1; it names the planted equation | `out/equation-notation-control.txt` |
| Marker census | `grep -a -rl --include='*.html' -F '[[' books/efnafraedi-2e/05-publication/mt-preview` | 0 of 251 pages hold a raw `[[`. Control: the same command on a folder holding a copy of `14-0-introduction.html` with one marker planted finds it | `out/marker-census.txt` |
| Page audit | `node tools/audit-render-output.js --book efnafraedi-2e --chapter <c> --track mt-preview --json`, for 0 to 21 and `appendices` | exit 0 on ch00 and 1 on the rest, as on 12 December; 391 issues; all 23 outputs byte-identical to 13 December's | `out/audit-render-output/` |
| The same audit on live, for comparison (decision 25) | `python3 -I scripts/audit-replica.py <book dir> <live copy> <out dir>`: a replica of the audit's two main checks, run on the release and on a copy of the live pages | the release 388 issues, live 388 of the same kinds (140 id errors, 222 count warnings, 26 count errors); control: on the release the replica gives exactly the tool's 388, issue for issue; `repl.json` byte-identical to 13 December's | `out/audit-replica.txt`, `out/repl.json` |
| Every in-page link finds its target (decision 25) | `python3 -I scripts/link-targets.py <book root> efnafraedi-2e <out json>` | the release: 1,073 links that point to a place on a page (977 on the same page, 95 to another chapter page, 1 to an appendix), every one finds its target; live: 1,072, every one finds its target; control: a planted page with one broken link exits 1 and names it | `out/link-targets-release.json`, `out/link-targets-live.json`, `out/link-targets-control.json` (its page: `out/link-targets-control-page.html`) |
| The fifth check, the §C82 battery's output tier (R1 to R5) | `node scripts/fifth-check.mjs <checkout> <out dir> <schema tree>` | exit 0; see below | `out/fifth-check.json`, `out/fifth-check.log` |

The term count (decision 23) ran on #985's branch, and its results are there: `experiments/terminology-consistency/results/2026-12-14-d2b20edd3/` and that README's section for 2026-12-14. 401 → 542 of 607 consistent taught terms on common ids, the number [USER] ruled on. The second, rougher count is here:

| Count | Command | Result | Output |
|---|---|---|---|
| How often the ruled word stands where it should (the 2026-11-02 ruling set, 377 matchable rulings) | `python3 scripts/ruled-word-count.py <checkout of #985's branch> <ruling set> d2b20edd3 <out>` | 89.1% of 10,812 segment uses in the release against 62.6% of 10,769 on live; 86 uses carry a listed competitor instead (90 at `d966748d0`) | `out/ruled-word-count.json`, `out/ruled-word-count.txt` |
| Its control | the same with `d966748d0` | reproduces 13 December's output byte for byte | `out/ruled-word-count-control-d966748d0.txt` |

## What the equation audit reads

The audit's header says it also scans the rendered pages. It does not: it reads the source MathML that extraction writes into `books/efnafraedi-2e/02-structure/` (121 equation files) and runs it through `localizeNumbersInMathML`, the function `cnxml-render.js` uses to turn US-format numbers into Icelandic ones. It checks that each conversion keeps every value and that applying it twice changes nothing. So it tests the conversion the published equations go through, on the release's own source equations, but not the pages themselves. The marker census and the fidelity check read the pages. It read the same files on 13 December.

## The live comparison (decision 25)

[USER] accepted the page audit's issues partly because live gives the same kinds, and because the missing ids break no link. Both are measured again here, at `d2b20edd3`, so the comparison does not depend on a live site that the sync will replace.

- **The live copy** is vefur's static content for the book, measured byte-identical to the live site in all 256 files on 2026-12-14 (the ⏭ 2026-12-14 entry for the deploy).
- **`scripts/audit-replica.py`** is 13 December's replica with its paths made arguments. For its control it reads the tool's own output from `<out dir>/rel/<chapter>.json`, the folder saved here as `out/audit-render-output/`. The audit tool reads only the efni tree, so the replica repeats its two main checks (element counts and id preservation) in a form that can read either tree. On the release it reproduces the tool's 388 issues of those two kinds exactly; the tool's other 3 are image warnings in the appendices, which the replica does not repeat.
- **`scripts/link-targets.py`** is new. It finds every `<a>` whose `href` points to a place on a page and checks that an element with that id is on the target page. It counts `<a>` elements only.
- The release has one missing id fewer than live (12,690 against 12,691), as on 13 December. Its one extra link is the link from section 2.3 to a place in Appendix A, which live does not have. 13 December counted links on the release only.
- About 108,000 of the pages' fragment `href`s are MathJax's internal `<use>` references; the link check leaves them out.

## The fifth check

The battery's own command runs none of the tier's five checks, because the step that builds each check's context was never built (`tools/remt-battery.js`'s header). `scripts/fifth-check.mjs` builds that context for every module and calls each check's `run()` directly. It is 13 December's helper with its paths made arguments, and two guards added: the exit code is 3 until a verdict is reached, and it exits 1 unless every module rebuilds equal to its committed `03-translated` file with no build error.

At `d2b20edd3`:

- 149 modules; every one rebuilt equal to its committed file; 0 build errors.
- R1 PASS 149 · R2 PASS 149 · R3 PASS 149 (blocking) · R4 140 FAIL, 9 PASS, 166 findings (R4 is the page audit above) · R5 91 PASS, 58 WARN, 224 findings.
- The schema check (R3's instrument) validated 149 files with 0 errors and 245 suppressed by the recommended allowlist. Its control, 20 files with the default allowlist, gives 11 errors, so the instrument sees errors.
- All 745 rows (5 checks × 149 modules) are equal, value for value, to 13 December's run at `d966748d0`, findings and counts included.

Two things the script needs, which the commands above do not show:

- **The schema instrument's tree.** `experiments/cnxml-validation-gate/` reads the CNXML schema and jing from its `external/` folder, which is not tracked. The run used a checkout that has it, whose tracked `experiments/cnxml-validation-gate/` is the same as `d2b20edd3`'s.
- **The page audit's output.** It reads `<out dir>/rel/<chapter>.json`, the output in `out/audit-render-output/` here.

**Four modules are rebuilt without the English term annotations:** `m68700`, `m68733`, `m68747` and `m68844`. These are the four §C299 (⑰) modules. With the annotations, inject leaves a marker in them and refuses the module, so the pipeline injects them with `--no-annotate-en` (`KNOWN_INJECT_FAILURES` in `scripts/chemistry-autorun-chapter.sh`), and their committed files were built that way. Measured: with the exception removed, the same four modules fail to build ("Marker residue in injected output") and the other 145 still rebuild equal.

R5 lists leaves whose whole text is untranslated English: names of authors, formulas and units, and one caption no page shows (13 December's reading, which these 224 findings repeat). A subscript inside an Icelandic sentence cannot trigger it, so chapter 17's new *cell* subscripts add nothing.

## What these checks cannot see

- They read the prepared pages and the committed CNXML. They do not judge wording; the term counts show only whether a word is used consistently, or as ruled, not whether it is the right word.
- The page audit's 391 issues are not judged here; [USER] accepted them as one group on 13 December (decision 25). The comparison with live above shows they are the kinds live has, not what they mean for a reader.
- The equation audit does not read the pages (above).
- The fidelity check compares element counts per chapter against the baseline Q4 accepted. A change of text inside existing elements, which is all chapter 17's run made, moves none of them.
