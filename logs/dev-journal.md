# Development Journal

Snapshots captured with /snapshot command.

---

## 2026-02-15 - MathJax 4 upgrade + appendix routing and image fixes

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
b27bae5 fix(render): copy appendix images using correct CNX_Chem_00_ prefix
79bc18d Add feasibility study for expanding translation pipeline to additional OpenStax titles (#36)
0c9f03f Claude/review audit report n fr ld (#37)

**Why:** MathJax 3 TeX fonts only had 1/20 Icelandic characters, causing Helvetica fallback hacks. Upgraded to MathJax 4 (New Computer Modern) for native glyph support. Also fixed appendix pages: content loader had double appendices/ path prefix causing 404s, and image copy used wrong filename prefix (CNX_Chem_appendices_ instead of CNX_Chem_00_).

**Session summary:**
- Upgraded mathjax-full 3.2.1 -> @mathjax/src 4.1.0 with mathjax-newcm font
- Removed Helvetica width table workaround (no longer needed)
- Fixed contentLoader.ts double appendices/ path (vefur repo, 2 commits)
- Fixed copyChapterImages() to use CNX_Chem_00_ prefix for appendices (36 images)
- All 8 chapters + 13 appendices re-rendered and synced
- Site running on localhost:5174, all appendices verified working

---

## 2026-02-04 06:00 - Replaced hardcoded MODULE_SECTIONS with shared helper that derives metadata from structure/segment files

**Branch:** main
**Modified:**
?? docs/erlendur-bug-report.md
?? docs/pipeline/ch5-equations-screenshot.png
?? docs/pipeline/ch5-katex-rendered.png

**Recent commits:**
5d7bbf9 refactor(pipeline): replace hardcoded MODULE_SECTIONS with shared helper
fb34440 fix(pipeline): translate figures in notes and list items in examples/exercises
88d6409 fix(pipeline): use translated CNXML for exercises/summary/answer-key extraction

**Why:** Hardcoded constants had to be updated for every new chapter — now derived automatically from structure + segment files

---

## 2026-07-03 14:11 - Design investigation done; next = the oracle-hardening gate before biology

**Branch:** docs/integrate-clean-slate-into-plans (PR #222 open) — cut a fresh branch off main for code work

**Modified:** (working tree clean; all committed)

**Recent commits:**
d124b304 docs(plans): integrate clean-slate design decision into the plan of record
eba3f098 Merge pull request #221 (clean-slate design spec + brief)
928ed8a6 docs(design): add clean-slate investigation handoff brief

**Why:** Clean-slate rewrite question is RESOLVED — don't rewrite; finish the chemistry clean-slate + onboard biology on the current pipeline. Spec: docs/design/2026-07-03-clean-slate-translation-system-design.md. Plan updated: docs/plans/2026-07-01-chemistry-clean-slate-design.md § Amendment 2026-07-03.

**NEXT (per the integrated plan, step 2 = the oracle-hardening gate, all before biology extraction):**
  1. F4 — table double-model, fix at EXTRACTION (cnxml-extract.js; model once, mirror figuresHandledInContainers), then flip the [[TABLE:]] carve-out in assertNoMarkerResidue to hard-fail. Diagnosis: docs/plans/2026-07-02-f456-marker-residue-design.md § Split outcome.
  2. Promote the id-order/LCS check warn-only → HARD-FAIL (cnxml-fidelity-check.js:357-359).
  3. F8 — normalized math-content hash in the fidelity check (land with WS4).
  Then: F3 benign re-triage → WS5 batched re-extract/re-inject/re-render/sync → biology onboarding (gated behind 1+2+3).
  Trailing (throughput track): F9 link-attr diff, F7 allowlist track+fingerprint, F10 faithful manifest, F16 marker-sequence flag.

**Workflow (carry forward):** per item → superpowers:brainstorming → writing-plans → executing-plans; one PR off main per item; robustness>expedience; log out-of-scope finds to docs/plans/2026-06-28-...register + memory; probe-first; `npm test` from repo root is the authoritative gate (no branch protection). Merge #222 first so the plan-of-record reflects this sequencing.

---

## 2026-07-15 13:06 - Shipped item 6b pre-freeze extraction-coverage gate (PR #286); next is the processExercise fix

**Branch:** feat/6b-extraction-coverage-gate (pushed, PR #286 open) — working tree clean
**Modified:** (all committed; nothing outstanding)

**Recent commits:**
9ee648f9 docs(6b): verify container-skip on real m66534 + honest residual framing
eda42a2b docs(6b): register note — adversarial review + 11 fixes, suite 2639
0ddc9bd5 fix(6b): CLI batch isolation + json-flush + source guard + hermetic tests

**Why:** The detection gate surfaced BIO-EX3 — processExercise drops multiple-choice options across ~208/259 biology modules (34 lists/9 extracted modules flagged) + 12 dup para seg-ids in frozen chem. Mechanism = structural list-item coverage (content-coverage rejected by go/no-go: legacy marker dialects). Adversarial review found+fixed 11 issues; container-skip verified on real m66534. NEXT SESSION: the processExercise *fix* PR (recover dropped options) — FIRST run the frozen-book `<list>`-in-`<problem>` safety sweep before touching the extractor (BIO-EX2: don't renumber frozen chem seg-ids). Resume dashboard = MEMORY.md ACTIVE RESUME + [[bio-review-option-drop]].

---

## 2026-07-16 - Item 8 PR1 (B3 + semantic #15 dup gate) shipped (PR #288); next = D2 (PR2)

**Branch:** main (a7e0c746) — item 8 PR1 merged; docs branch docs/item8-pr1-shipped for this snapshot
**Modified:** (docs only: campaign plan item-8 status + this journal)

**Recent commits (item 8 PR1, merged as #288):**
- 8d79092c docs(item8/B3): @param JSDoc + module-level cancellation note (final review)
- 5ab61ad2 docs(item8/#15): document canonical dup-seg-id policy; correct register count
- 52ea6ba9 test(item8/#15): hermetic mixed real/benign dup gate test
- 4e3156f2 feat(item8/#15): gate fails on real dups only; benign reported informationally
- 6cbc36ce feat(item8/#15): classify duplicate seg-ids benign vs real by visible text
- ca77002a feat(item8/B3): per-module + run-summary bracket-marker delta reporting
- 36807d9d feat(item8/B3): countBracketMarkers + bracketMarkerDelta helpers

**Why:** Two additive boundary guards ahead of biology intake — no content re-processed. B3 surfaces inline bracket-marker loss at the MT producer (non-gating). #15 makes the pre-freeze dup-seg-id gate content-aware: fail only on `real` (different-words) drops, tolerate `benign` (same visible text, incl. `[[MATH:N]]`-only diffs).

**Key finding (drove the #15 redesign mid-plan):** the 6b register's "12 chem dups / 4 modules" was a partial observation. The live gate shows **285 rawDup / 83 modules — but ALL benign** (zero content drops). So #15 shipped as a semantic (visible-text) check with **no allowlist**; `verify-extraction-coverage --book efnafraedi-2e` now exits 0 where it false-failed before. Register + `seg-markers.cjs` corrected.

**Process:** brainstorm → spec (self-reviewed; revised on the 285-dup finding, user-signed-off) → plan (complete code per step) → subagent-driven TDD (5 impl tasks + task reviews + 1 fix for a real/benign-split test gap) → independent final review (opus, merge-ready) → PR #288. SDD ledger: `.superpowers/sdd/progress.md`.

**NEXT:** item 8 PR2 = D2 (shared HANDLED_INLINE/BLOCK lib; behavior-preserving refactor; spec §D2 written). Then Phase-2 #9 (D3 os-embed), #10 (renderer bio-watch, must-survive), #11 (vefur embed CSS, must-survive). Deferred: GATE-1 (gate modulesMissingSource:21), REEQ-1 (normalizeVisibleText nested-bracket term).
## 2026-07-20 14:05 - Item 20b accept-gate complete: MT-acceptance + both fast-follows merged; next is item 20b PR2

**Branch:** main (clean, synced)
**Modified:**
 (clean — all work merged to main)

**Recent commits:**
ccc97d7f docs(campaign): item 20b + accept-gate fast-follows merged (#308–#310)
b99c2adc Merge pull request #310 from SigurdurVilhelmsson/fix/mta-r12-shown-equals-attested
03e1a16e fix(mta-r12): shown === attested — one rule for which IS text the editor sees

**Why:** MTA-R3's written fix design was verified broken BEFORE implementing it — it would have created an attestation the editor could enter but never see or undo. Replacement enforces eligibility server-side with one shared predicate mirrored client-side; MTA-R12 then closed the last shown-vs-attested gap. Both had defects that only whole-branch adversarial review found (the new HUMAN_CONTENT guard was itself failing open on normalization).

---


## 2026-07-28 15:54 - C1d appendix write-path publish merged (#344); C1 batch code-complete

**Branch:** main (clean, synced)
**Modified:**
 (clean — all work merged to main)

**Recent commits:**
229a08b7 docs: correct what C1d falsified, and stop three facts from drifting again
8e1c877a Merge pull request #344 from SigurdurVilhelmsson/fix/appendices-writepath-publish
07366aad docs(campaign): correct the C1d register entry against the finished branch

**Why:** Appendix publish failed closed with an undiagnosable 500 — the validator's arg
parser ate the `-1` chapter, printed usage to stderr, and the server parsed empty stdout.
Fixed at all 8 dir-builders plus the arg parser and the spawn argv.

Two things worth remembering over the feature itself:

1. **The committed plan would have shipped a green suite with a broken feature.** It listed
   seven dir-building sites and omitted the eighth — the one whose value 11 validators read
   off a `context` object. Every test the plan specified would still have passed. The
   register named that site; the spec written from it dropped it; the plan inherited the
   gap. That is the closure audit's "summaries of itself" failure recurring in a document
   written because of it. **Verify a committed plan's premises against the tree first.**
2. **The whole-branch review found 2 Important defects the per-task reviews structurally
   could not see** — the new tests pinned the current content tree while presenting as
   tests of the gate, so *using the feature* (or the lead data-op the PR itself logged)
   would have turned the merge gate red. Only visible in the join with work merged 3 PRs
   earlier, which had already made appendix segment *editing* work.

Post-merge: a 5-surface doc audit found 8 stale claims — CLAUDE.md still said appendix
publish fails closed, its E-2 licence note claimed one guarded require when there were
four in three classes (LICENSE now owns that enumeration), and a migration count in prose
had drifted by 8. Memory compacted 20.5KB → 17.1KB by deleting what CLAUDE.md already owns.

**Next:** C9 — prune-on-rename (must EMIT an old→new slug map, not just delete), delete the
stale chem ch10 file, re-render the ch10 intro. Hard deadline: before the fall semester.

---
## 2026-08-04 22:37 - Off-box DB backup (register A2) activated and restore-tested

**Branch:** docs/a2-deploy-backup-followup
**Modified:**
?? .codegraph/

**Recent commits:**
3fa47934 docs(CLAUDE): CLAUDE.md's /api/health enumeration omitted the off-box backup
5b57a0a0 docs(register): log the deploy.sh local-only pre-deploy backup under A2
edc9d8be Merge pull request #351 from SigurdurVilhelmsson/fix/a2-offbox-backup-runbook

**Why:** A2 was a [LEAD] gate on the C16 clean break — after the re-MT the DB
snapshot is the only copy of the editorial work outside a gitignored SQLite file
on one host. Prod now uploads sessions.db every 6h, encrypted client-side, to
Linode Object Storage in gb-lon-1 (server is de-fra-2), plus a new monthly
restore test. Completion criterion was RESTORE VERIFY: PASS, not the cron line.

The scripts were already correct; both defects were in the *runbook* —
install-cron.sh printed a BACKUP_REMOTE the script rejects (exit 5), and the
crontab had no PATH so cron couldn't see rclone at /usr/local/bin. Same shape:
passes by hand, fails on a schedule. Fixed + pinned by tests (#351, merged).

Scope: sessions.db ONLY. books/ content still leaves the box via git alone, so
C3's two untracked TMX files are unaffected.

**Next session:** merge #352 (docs only, MERGEABLE), then the register's stated
next [CODE] item — C14 (2) the glossary export's producer/provenance guard,
which is what stands between the export and being switched back on. Prod still
carries the uncommitted #CONTAINED-2026-08-03# edit in scripts/git-backup.sh.

**Watch:** first unattended backup cron fires 00:30 UTC; /api/health should show
offbox_backup.age_hours <= 6. `degraded` is now glossary_export alone.

---

## 2026-08-05 13:21 - C14 ② step 4 shipped: export provenance guard built, merged, deployed; containment lifted

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
7cd0347c Merge pull request #354 from SigurdurVilhelmsson/docs/c14-deploy-status
f1c4e5a1 docs(register): record the C14 deploy — containment lifted, and why that is safe
7c53336d Merge pull request #353 from SigurdurVilhelmsson/fix/c14-glossary-export-provenance

**Why:** The 2026-08-03 unattended glossary write happened because the guard measured file SIZE (a producer swap is not a size change) and one exit code collapsed every book's outcome (so a legitimate refusal suppressed the health signal for all). Replaced with a measured producer fingerprint + self-identifying stamp, per-book outcomes, a 7-day refusal deadline (D6), and refusals printed in the deploy readout. **Shipped ≠ switched on:** the export now runs and refuses; no book has been adopted.

**Picking up here — three things:**
1. **[LEAD] confirm + close a gap.** `curl -s http://localhost:3000/api/health | jq '.checks.glossary_export'` — expect `ok:true` and four refusals once the 2h cron has ticked (`ran:null` still means it has never run). Then delete the empty `books/stjornufraedi/glossary/` on prod: it is the ONLY book in the absent-baseline hole, and adding its `book_subject_mapping` row — the obvious fix for its refusal — is exactly what would let the next tick write it ungated.
2. **[LEAD] per-book adoption.** Chemistry ≈124 term decisions. Standing positions unchanged: biology *do not write*, organic *decide what its glossary should even be first*, chemistry *a conscious call on 408 terms*.
3. **[CODE] C19** — `archiver@8` is ESM-only, so the book-download route throws on every call; the covering test settles two lines before the throw, so the suite stayed green. Small, unblocked, editor-facing.

**⚠️ Deploy gotchas learned the hard way (now in [[deploy-infrastructure]]):** prod is `siggi@172.236.212.190:~/repos/namsbokasafn-efni` — in shell history, NOT `~/.ssh/config`. `deploy.sh` runs ON prod and is a TWO-STEP deploy from an agent session: over BatchMode SSH it pulls and installs, then aborts at `sudo systemctl restart` (no TTY), leaving the OLD code running. And a deploy over an uncommitted prod edit is a trap whose both outcomes are silent — capture, remove, deploy, re-apply BY HAND (the saved patch will not re-apply).

**Verification lesson, 13 findings, one species:** every finding across 8 tasks, 2 blind whole-branch reviews and a fix wave was *a check that could not fail* — a number verified against a copy of itself, a test green under correct AND broken behaviour, a gate-order assertion that could not discriminate, a regression guard pinning a broken string, an enumeration asserting its own completeness while correcting a false claim. **None was found by running the suite.** All were found by mutating the code and watching what stayed green.

---

## 2026-08-05 18:00 - C19 + C21 fixed, deployed and verified; C22/C23 logged from a live 504

**Branch:** docs/c22-c23-ux-and-observability
**Modified:**
(register + memory + dashboard; code all merged)

**Recent commits:**
f8f0a496 docs(register): log C22 (download button unreachable) and C23 (no request timing)
8fd82a83 Merge pull request #361 from SigurdurVilhelmsson/docs/c21-deployed
c306c179 docs(register): C21 deployed 1046a09b — and demonstrated, not merely installed

**Why:** Resumed the campaign on C19 (the only unblocked P1). It cascaded: C19's review
found C20, the follow-up sweep found C21, and trying to prove C19 end-to-end found C22
and C23. Six PRs merged (#356–#361), two fixes deployed and verified ON the box rather
than inferred from deploy logs.

**Picking up here — pick ONE:**
1. **[CODE] C23 — request-duration logging.** Highest value of the three open code items:
   right now a request that outruns nginx leaves *no* server-side trace, which is why a
   live 504 this session could not be diagnosed at all. Four hypotheses were falsified by
   measurement and are recorded in §C23 so nobody re-raises them. Adding timings makes the
   one untested lead (terminology/concordance) testable instead of speculative.
2. **[CODE] C22 — the download button can never appear.** `.complete` vs `.published`;
   two-identifier fix plus deriving the type from `activeTrack`, and it should be pinned by
   a test. Unblocks proving C19 end to end, which is currently impossible through the UI.
3. **[CODE] C20 — the archive stream has no `error` listener.** Well-specified: a
   deterministic reproducer (`chmod 000`) and a measured trap — the obvious one-line fix
   turns the crash into a *hang*, 4/4.

**[LEAD] and dated:** the per-book glossary adoption decisions (§C14 ②). D6 fires
**~2026-08-12 14:00Z**. Current server numbers, not the older note: chemistry 1117→709 with
*approved* rising 617→709; biology 2262→13561 (still "do not write"); **organic would produce
ZERO terms** — which answers "decide what its glossary should be" more bluntly than the
register did.

**⚠️ Verification lessons this session, all the same species:** three separate checks passed
for the wrong reason — the original download tests settled two lines before the crash, a
probe settled before the error ever fired, and a CI wait-loop never looped (broken `awk`).
Also: a reviewer's confident prose is **not** a measurement (a P1 register entry was nearly
written from a subagent's summary; re-running it changed the content), and `ps -o %cpu` is a
**lifetime average**, not instantaneous.

**⚠️ Do not run a fan-out review in the shared working tree.** It produced a phantom failing
test and a `UU` conflicted index mid-verification. Commit first and review the commit, or use
worktree isolation — but note `/tmp` is a 1.5 GB tmpfs against a 4.7 GB tree, so worktrees
there will ENOSPC.

---

## 2026-08-06 22:14 - C20 is spec'd + planned and next; C3 shipped but its result is stranded on prod

**Branch:** main
**Modified:**
 (clean)

**Recent commits:**
9dac3f49 docs: a dev push to main can strand prod's content backup — even a docs commit
eea11fe3 docs(register): C3's code worked on prod, its push did not; C22 settled; C27+C28 logged
f33934af docs(plan): C20 — implementation plan for the download-stream error fix

**Why:** Session covered C3 end-to-end (merged #366, deployed; the 22:00 cron proved the
pathspec by committing exactly the two June TMX files, then the push was REJECTED because
docs commits from dev left prod behind — files still only on the box, one deploy releases
them). C22 settled by querying prod: no publication.* rows exist at all, so the register's
prescribed fix was a no-op that would have looked like a fix; logged the wider cause as C27
(four dead editor controls) and C28 (health check reports ok while carrying the failure).
C20 spec + 5-task plan written; reproducer simplified to chmod 000 BEFORE the request (3/3).
⚠️ No CI on any of it — GitHub Actions was in a major_outage; local npm test was the gate.

---

## 2026-08-18 13:45 - §C9 shipped and merged; efni half of the vefur handoff done

**Branch:** docs/c9-closeout (docs-only, unpushed — rides with the next code PR per the batching rule)
**Modified:**

(clean)

**Recent commits:**
aff28d51 docs(C9): freeze the whole-branch review as evidence; log C97
9ed68159 docs(C9): RESUME — §C9 and §C93 both merged; next is a deploy, then §C88
d3607c50 §C9: prune-on-rename — a corrected section title no longer orphans the page it replaced (#404)

**Why:** The overdue reader-visible defect is fixed — chemistry ch10 no longer lists two "10.5"
entries. Corpus duplicate-module-id groups 1 → 0, published files 335 → 334.

**Carry into the next session, in order:**
1. **A DEPLOY IS OWED — two merges behind** (`c9b2aeaf` §C93, `d3607c50` §C9). Prod's next content
   tick with real content is rejected until `./scripts/deploy.sh` runs, and releasing the stranded
   commit is a separate manual push.
2. **§C88 tasks 4–11** — spec and plan written, tasks 1–3 done on `feat/c88-unreachable-figure-alt`
   (rebased onto main, 7 commits). It blocks the §C82 run.
3. **The vefur redirect consumer** — separate session in that repo; handoff already written there.

**The one lesson worth carrying:** the whole-branch review found a defect six per-task reviews and
two re-reviews all missed, because every one of them asked *"did this module move?"* and the fault
lived in *"did a filename move between modules?"*. It surfaced only when a reviewer was briefed on
the **capability** ("this deletes files — when can it delete a wrong one?") rather than the feature.
Its sibling: **a prune has consumers beyond the directory it prunes** — the repair had orphaned 8
entries in the subject index, which nothing had looked at.

---

## 2026-08-31 11:00 - Shipped §C82 action ⓪ (E9/K3 advisory) and §C116 (glossary regression: root-caused, fixed durably, applied to prod); surveyed the remaining homograph hazards as §C117

**Branch:** main
**Modified:**

(clean — everything committed and pushed)

**Recent commits:**
fdb8ecd0 docs(§C117): inventory the remaining homograph hazards; correct two CLAUDE.md prescriptions
10d15b21 docs(CLAUDE.md): correct a prescription §C116 falsified, and record the shipped matcher rule
462a00a4 §C82 action ⓪ (E9/K3 advisory) + §C116 (glossary regression: root cause, matcher fix, 19 removals applied to prod) (#424)

**Why:** Action ⓪ was the planned work. Verifying it surfaced that the 2026-08-30
glossary cleanup had been reverted overnight — it was applied as hand-run SQL to a
table migration 047 rewrites from a file on every boot. Re-diagnosing it showed the
original approach was also too blunt (1,632 of 2,021 terms dropped to fix 67), so it
was replaced with a matching rule plus 19 targeted removals. §C117 surveys what that
leaves, as an inventory rather than a fix, because the remedies split into three
classes and merging them would delete correct terms.

**Next:** ② organic container-title extractor fix → ③ the free 491-module loop at
0 ISK → ④ buy chemistry ch15. §C117 is logged, not scheduled.

---
## 2026-09-08 08:14 - Built and merged the M5 figure driver, breaking the bootstrap deadlock

**Branch:** main (feat/m5-figure-driver merged as 633f60a9, PR #457, branch deleted)
**Modified:**
(clean — everything committed; one docs commit local, pushing with the sweep results)

**Recent commits:**
0902ba89 docs: the driver is MERGED — both registers now say so, and deploy is next
633f60a9 Merge pull request #457 from SigurdurVilhelmsson/feat/m5-figure-driver
af422d02 docs(register): §C139 — 45.4% of chemistry's images cannot reach the review panel

**Why:** The editorial correction loop had been fully built for weeks and never ran,
because nothing minted the sidecar. The driver mints it. Method that paid for itself:
a read-only recon pass checked 193 of the plan's claims against the tree BEFORE any
code, and found the plan's central discriminator refuted — it keyed `unreadable-text`
on `formTextXObjects > 0`, true of the old reader, but PR #452 replaced that reader
the day after the plan was written. Building it as specified would have printed
"cannot read" over 216 figures that read perfectly, with zero true positives.
A five-lens adversarial review then raised 30 findings, 27 survived refutation,
25 were fixed and 2 were correctly refused on re-measurement. All three blocking
defects lived in seams, and each was found by RUNNING the code, not reading it.

**Next:** DEPLOY (this branch carries a server/ change and the last one did not, so
the review panel runs the old enumeration predicate until then) → then M6, the first
[USER]-authorised paid figure run. §C139 (45% of images unreachable by the review
panel; ~2/5 of that fixable without re-extraction) is its own PR after this.

---

## 2026-10-02 12:20 - Finishing chemistry's translation layer before the editor pivot: §C140 ㊵ retire, ㊸ figure test, ㊼ ring-gate verdict

**Branch:** docs/c140-c47-merged-census
**Modified:**
 M docs/plans/2026-07-21-post-item17-followup-campaign.md

**Recent commits:**
859aeb05c docs(register): §C140 ㊵ census DONE (clean, after the 12:00Z tick); ㊼ MERGED (#533, 68abfeffe)
68abfeffe Merge pull request #533 from SigurdurVilhelmsson/fix/c140-c47-ring-gate-verdict
3a6c6a16b docs(register): §C140 ㊼ — FIXED on a branch (PR #533): the run fails, the figure does not

**Why:** The figure track is the last translation-layer work before the editor phase. Today: the 6 June
figures [USER] ruled out are retired (#531, deployed, census clean after the noon tick); the figure test
finishes again (#532, deployed) — it was stuck on ONE 1.34 MB figure with ~7e24 walk paths, not on the
heavy files the register blamed; and a ring gate that cannot run now fails the run's verdict, not the
figure (#533). Status and the next action live in the register's 2026-10-02 ⏩ RESUME, not here.

---

## 2026-10-02 15:00 - §C140 ㊵'s June-figure buys: two ICE tables kept, catalyst discarded, ibuprofen kept as it was

**Branch:** docs/c140-c40-buys-merged-handoff
**Modified:**
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M logs/dev-journal.md

**Recent commits:**
0c2f06d01 Merge pull request #534 from SigurdurVilhelmsson/content/c140-c40-recompose-buys
3e41c6001 docs(spec): §C140 ㊵ — amend "The buys" step 3 with what the buys taught (register ㊽)
19441b9ae docs(register): §C140 ㊵ — the buy track is closed; next is merging #534, then step 2's recompose pass

**Why:** The four June figures [USER] ruled should be recomposed were lined up at 0 ISK (an adversarial
review found nothing necessary) and bought one at a time. Catalyst passed every gate under `VERDICT ok`
and was still worse than its June copy: the joined MT spelled out the symbol Eₐ, one label was clipped at
the artwork's edge, another crossed a curve. [USER] kept the June copy, and the buy was undone before any
commit (media copy, sidecar and pin, then plain and `--stale` dry runs). [USER] then chose to buy only
the two ICE tables, for decimal commas, keeping each only if it beat its June copy. Both did, in Chromium
and Firefox. Ibuprofen keeps its June copy. ≈ 3.95 ISK. Status and the next action (plan step 2, the
recompose pass) live in the register's 2026-10-02 evening ⏩ RESUME, not here.

---

## 2026-10-02 20:30 - §C140 step 2 re-derived: three of six sub-items not built, five June-better copies, a design spec awaiting rulings

**Branch:** docs/c140-c40-buys-merged-handoff
**Modified:**
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M experiments/figure-text-translation/README.md
 M experiments/figure-text-translation/REGISTER.md
 A docs/superpowers/specs/2026-10-02-c140-step2-recompose-pass-design.md
 M logs/dev-journal.md

**Why:** The recompose pass's sub-item list came from a 2026-09-26 audit that predated six PRs, so each
item was measured as a hypothesis before planning (25 read-only agents, two verifiers per item, 0 ISK).
The heavy-figure and feImage work turned out to be built and simply picked up by the bump. The comment
icons, the Nitrogen layout and the kept-English short words are not built, and PerTable2 needs a guard
no existing config kind can provide. Comparing the prepared tree with what readers are served today
showed that the held sync, not the pass, is what replaces the reader's picture, and that five prepared
copies are worse than the June ones. Several of those choices are [USER]'s, so a spec with a decision
sheet was written instead of a plan. Status and the next action live in the register's 2026-10-02 night
⏩ RESUME, not here.

---

## 2026-10-03 - §C140 step 2: rulings taken, PR-A half-planned, value sheet filled; paused at the usage limit

**Branch:** feat/c140-c49-step2-code-fixes (pushed, no PR)
**Modified:**
 A docs/superpowers/plans/2026-10-03-c140-step2-code-fixes.md
 A docs/handoffs/2026-10-03-step2-value-sheet.md
 M docs/superpowers/specs/2026-10-02-c140-step2-recompose-pass-design.md
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M logs/dev-journal.md

**Why:** [USER] chose the recommended option on all four design questions: a keep-copy guard, PerTable2's
June raster, compose-time values for the short English words, and value edits for HetCats and Graphene. A
drafting workflow then wrote the two plans section by section, each section checked by two verifiers. The
weekly usage limit stopped it with 8 of 15 agents done, so PR-A's plan was assembled from the finished
sections (two verified, two not) and its fifth part is a stub. The verifiers caught one money-and-overwrite
ordering trap for PR-B: a kept figure's guard entry must land no later than its sidecar deletion. The value
sheet was built from real keys and filled by [USER]. It showed that the figure font cannot draw ⁰ or ⁻, so
formula values must be drawn as raised and lowered runs. Status and the next action live in the register's
2026-10-03 ⏩ RESUME, not here.

---

## 2026-10-03 (evening) - §C140 step 2: both plans complete, PR-A built on a scratch branch; chemistry faithful retirement planned

**Branch:** feat/c140-c49-step2-code-fixes (15 local commits since the last push; not pushed)
**Modified:**
 A docs/superpowers/specs/2026-10-03-c140-step2-part5-heldblockvalues-design.md
 A docs/superpowers/plans/2026-10-03-c140-step2-code-fixes-part5.md
 A docs/superpowers/plans/2026-10-03-c140-step2-recompose-pass.md
 A docs/superpowers/plans/2026-10-03-chemistry-faithful-retirement.md
 M docs/superpowers/plans/2026-10-03-c140-step2-code-fixes.md
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M logs/dev-journal.md

**Why:** Part 5 had to be written against the tree after Parts 1-4, and none of that code existed, so Parts 1-2 were
applied and Parts 3-4 verified first, in scratch worktrees (32 fixes folded into the plan). Part 5 was then designed by
a judge panel, built test-first, and its plan text generated from the commits; a replicate rebuilt it from the text
alone with a 0-byte diff, and a skeptic's four findings became Task 12. PR-B's plan was drafted, verified and checked
against the real Part 5 code by a consistency critic. In between, [USER] ruled Part 5's four items, and approved a plan
to retire chemistry's stale faithful vintage (its backup condition was met; a sister-session report that it was not
turned out to be a false negative). Status and the next action live in the register's newest RESUME, not here.

---

## 2026-10-04 (morning) - §C140 step 2 PR-A and chemistry's faithful retirement merged and deployed

**Branch:** docs/c140-step2-after-merges (local, unpushed; register-only commits held for PR-B's branch)
**Merged:** #535 (retirement, `80bf2974f`) then #536 (PR-A, `08014ad4b`); deployed by [USER] 05:55Z

**Why:** [USER] ruled the retirement's Decision 4 (guard the inject route too), so R1 (render refuses a chapter with no
modules of its own), Decision 4 (inject refuses `--track faithful` with a non-faithful source) and R3 (both faithful
trees removed in one commit) were built test-first, mutation-checked and reviewed by three lenses with two refuters per
finding; the one should-fix was a false history written into a comment from memory. Each branch was gated against `main`
by failing files by name, and then the tree the merge order creates was built and tested before the push. Two runs were
lost to the box (a sleep, and a low-memory kill caused by a full RAM-backed `/tmp`); the reds those produced were each
re-measured alone on `main`'s own code. Status and the next action live in the register's newest RESUME, not here.

---

## 2026-10-04 (afternoon) - §C140 step 2's recompose pass run, merged and deployed (PR #537)

**Branch:** content/c140-c49-recompose-pass → merged as `3faa17761`; deployed by [USER] 15:15Z, verified read-only
**Cost:** 0 ISK (`.env` held outside the repo for the whole pass; every live log says MT spawned for 0 figures)

**What ran:** the plan inline in one session: the keptCopies, HetCats/Graphene and heldBlockValues data commits, the
ring anchors moved to source artwork, the '4' → '5' bump, 22 chapter runs (each dry then live, each summary checked
against a prediction measured from the tree), the census by value (20/20), textless convergence by byte identity,
three-engine sweeps (715 × 3), the 7b re-pin, and a by-eye gate of 72 figures double-graded by agents with a planted
control. **The gate found 13 figures worse than June and 7 unsure; none was caused by the pass** (pre/post renders
pixel-identical). [USER] ruled it a SYNC gate, merged, and answered all 20 on a review page; the 9 June copies kept
embed Liberation 1.07.4, so the next PR re-fonts them under the current rules.

**Lessons:** attribute a regression before reporting it (text layer, then pixels, pre vs post); plant a known defect
as a positive control for agent graders; a review page needs its own answer boxes (viewer comment mode was not usable).

## 2026-10-26 10:27 - D11 is ready for Wed 28 Oct: runbook merged as #569, free checks done, prod at 9c9853d09

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
9c9853d09 Merge pull request #569 from SigurdurVilhelmsson/docs/d11-buy-runbook
251e699a3 docs(d11): the buy runbook for Wed 28 Oct, rehearsed free against an echo API
d7ffabb10 Merge pull request #568 from SigurdurVilhelmsson/feat/d11-june-wire

**Why:** —

---

## 2026-10-26 11:19 - D11 ready for Wed 28 Oct: runbook fixes merged as #570/#571, prod at 9bad1d828

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
9bad1d828 Merge pull request #571 from SigurdurVilhelmsson/docs/register-d11-cap-pointer
790f6b795 Merge pull request #570 from SigurdurVilhelmsson/docs/d11-runbook-bill-from-logs
c9537f536 docs(register): point the D11 entry at RUNBOOK §5's running-total rule

**Why:** —

---

## 2026-10-26 13:10 - D11 bought 26 Oct (six runs PASS, ≈ ISK 2,906), backed up to C: and the Linode bucket, register and roadmap updated, prod at 2cd65bd5e

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
2cd65bd5e Merge pull request #574 from SigurdurVilhelmsson/docs/register-d11-backup
bf43dedab docs(register): D11's trees are backed up and verified (2026-10-26 afternoon entry)
346ef5cfd Merge pull request #573 from SigurdurVilhelmsson/docs/register-d11-start-early

**Why:** —

---

## 2026-10-26 13:57 - D11 analysed and merged as #575 (June's wire beats no glossary 8/8 vs 6/8; secondaries not established; September base stands), prod at 6a955f9aa

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
6a955f9aa Merge pull request #575 from SigurdurVilhelmsson/exp/d11-analysis
79fb7b2a9 docs(register): 2026-10-26 (late afternoon): D11 analysed — June's wire beats no glossary; secondaries not established
8c46d4729 docs(d11): the pre-registered analysis — M beats no glossary (8/8 vs 6/8); secondaries not established

**Why:** —

---

## 2026-10-26 14:20 - Session wrap-up 26 Oct: D11 complete (bought, analysed, #575 deployed), u01 letters revised with A4 on hold; next action is in the register's 2026-10-26 (evening) entry

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
ce507b295 docs: 2026-10-26 (evening) register entry; D11 runbook pointer; the unselected-terms check
93b8f7092 docs(journal): snapshot — D11 analysed and merged as #575 (June's wire beats no glossary; September base stands), prod at 6a955f9aa
6a955f9aa Merge pull request #575 from SigurdurVilhelmsson/exp/d11-analysis

**Why:** A fresh session starts from the register's newest entry, which owns what happens next; no HANDOFF.md, so status has one owner. Private letters stay in git-excluded docs/grants/.

---

## 2026-10-31 17:01 - Prod deploy at d6db555e1 verified, waiting on the 18:00Z/18:30Z ticks; next is the S tag on 1 Nov and the bonding-orbital house-style fix

**Branch:** docs/register-591-merged
**Modified:**
(clean)

**Recent commits:**
6ea2e1707 docs(register): prod deployed at d6db555e1 (#592 + #590)
15ac2a7ce docs(register): the crons work after the mode change; PR #592 merged
9b5d3e0ce docs(register): the c82 database copy on prod is deleted

**Why:** The house-style edit and the two glossary rows must merge after the S tag, or the tagged houseStyleTerms.js differs from the one the SD3 baseline read (register, 2026-10-31 entry, last bullet). The tick results go into that entry's second deploy receipt.

---

## 2026-11-01 11:28 - Session end 1 November: S tag made, the term rulings live in chemistry, the paid ch10 re-run done and judged blind (xhigh 11 of 16); the next session starts with three decisions

**Branch:** docs/session-wrap-2026-11-01
**Modified:**
(clean)

**Recent commits:**
e06405cc5 Merge pull request #600 from SigurdurVilhelmsson/data/ai-review-ch10-rerun-2026-11-01
e7e9568e5 data(ai-review): ch10 re-run (high and xhigh, batch) and [USER]'s blind judgement
e4a55fa3a Merge pull request #599 from SigurdurVilhelmsson/docs/term-prefs-applied-2026-11-01

**Why:** The register's newest entry (2026-11-01, ch10 re-run) owns what happens next; it and the work-state list `next-session-decisions` open with the three decisions only [USER] can make: the full run's effort (xhigh or high), a sense restriction for *stoichiometry*, and whether to run a second chapter.

---

## 2026-11-01 17:55 - Session end 1 November (evening): the full AI term-pass run is ready to start; the next session runs it

**Branch:** docs/full-run-ready-2026-11-01
**Modified:**
docs/plans/2026-07-21-post-item17-followup-campaign.md, logs/dev-journal.md, experiments/ai-review-pilot/full-run-cap-2026-11-01/ (README, cap_projection.py --since, projection without ch10)

**Recent commits:**
425d6b004 Merge pull request #606 from SigurdurVilhelmsson/docs/full-run-cap-rule-and-billing-2026-11-01
8d8ef46a0 Merge pull request #605 from SigurdurVilhelmsson/docs/term-pass-prompt-freeze-2026-11-01
2c941e993 Merge pull request #604 from SigurdurVilhelmsson/feat/term-pass-defaults-xhigh-32000

**Why:** Every gate before the full run is settled and deployed: effort xhigh with high as the fallback (#602, defaults #604), stoichiometry restricted to the subject (#603), the prompt and ruling set frozen and pinned (#605), the cap rule and private November billing (#606), and ch10 left out. The register's newest entry (2026-11-01, ready to run) holds the procedure: one chapter per command in batch, book order, the cap projection after each.

---

## 2026-11-01 18:32 - Full AI term-pass run ready; #607 merged and deployed; next session starts the run

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
0093d8da4 Merge pull request #607 from SigurdurVilhelmsson/docs/full-run-ready-2026-11-01
d8976825e docs(register): the full AI term-pass run is ready; ch10 left out; one-command cap check
425d6b004 Merge pull request #606 from SigurdurVilhelmsson/docs/full-run-cap-rule-and-billing-2026-11-01

**Why:** Production verified read-only at 0093d8da4 (pulled 18:31:52Z, restarted 18:32:06Z, level with main, health ok). The procedure is in the register's newest entry (2026-11-01, ready to run) and the work-state list full-run-2026-11; the run needs [USER]'s go before the first chapter and must finish by 27 November.

---

## 2026-11-03 07:06 - G1.23 spec approved and merged (#617, 3a1db9091), prod deployed and in sync; next is the G1.1 + G1.2 brainstorm

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
3a1db9091 Merge pull request #617 from SigurdurVilhelmsson/docs/suggestion-view-spec-2026-11-03
edaee1eab auto-backup: 2026-11-02 08:00
1d9e65b61 docs(plans): register — G1.23 designed; G1.1 + G1.2 next

**Why:** [USER] ruled G1.2 is built before G1.23 so research capture starts from the first unit, with G1.1 in the same project. The spec's §8 (`docs/superpowers/specs/2026-11-02-suggestion-view-design.md`) is the contract that design must meet. Prod verified read-only: pulled 3a1db9091 at 07:04:40Z, restarted 07:04:53Z, level with main; the stranded 2 Nov content backup was pushed by hand (edaee1eab). Health is degraded on content_backup only, until the 08:00Z cron run.

---

## 2026-11-06 08:27 - PR2 merged as 39080405 and deployed 08:22Z, verified; register entries d3ae06037 and 9d6cf5ce7 pushed to claude/cool-volta-8jm7hb; next is PR3, the event log, from 2026-11-03-g11-g12-pr3-event-log.md

**Branch:** claude/cool-volta-8jm7hb
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
9d6cf5ce7 docs(register): PR2 is deployed — verified read-only on prod
d3ae06037 docs(register): #626 merged; PR2 awaits its deploy
390804052 Merge pull request #626 from SigurdurVilhelmsson/claude/cool-volta-8jm7hb

**Why:** —

---

## 2026-11-07 15:40 - Saving state and writing a clean handoff for G1.1+G1.2 PR3 (#628) after the I-R1/I-R2 build; no new work

**Branch:** claude/g12-pr3-event-log
**Modified:**
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M logs/dev-journal.md

**Recent commits:**
02a67c86f test(server): the propagated-copy lookup's plan check asserts the index by name and no scan, not SQLite's whole plan (I-R review, Minor 2)
b3e40dec3 perf(server): decision 65's book-wide check is one query per event over its distinct texts, not one per before-row (I-R review, Minor 1)
1f135d94f test(server): an apply carrying a copy whose origin an unchanged re-save reset finds its propagation only by the row's own segment (I-R review, Important 1)

**Why:** Context nearly full ([USER]). Handoff in untracked HANDOFF.md at the repo root; status in the register's RESUME.

---

## 2026-11-07 23:53 - Wrap-up before I clear and start PR4: PR3 merged and deployed twice, post-deploy PRs merged, register current

**Branch:** main
**Modified:**
```
 M logs/dev-journal.md
```

**Recent commits:**
```
108506535 docs(register): second deploy 2026-11-07 23:49Z (498eb7067), verified read-only; .deployed-commit written; #631's glob 14 chain on prod
498eb7067 docs(register): after the deploy, #627, #614, #630 and #631 merged and #629 closed; PR4's tree check holds on main
d9940ee15 Merge pull request #631 from SigurdurVilhelmsson/deps/minimatch-11-override
```

**Why:** —

---

## 2026-11-08 07:24 - H3 item 1 merged (#635), eleven scan answers recorded (#636); next is the re-request mode for the authorized 8-segment buy

**Branch:** main (local is 12 commits behind origin/main; commits below are origin/main's)
**Modified:**
```
 M logs/dev-journal.md
```

**Recent commits:**
```
58f71a32a Merge pull request #636 from SigurdurVilhelmsson/docs/sync-path-answers
5dea9b2d8 docs(decisions): seven more answers — the 8-segment re-request route and buy, SD1, SD7, G1.16, G2.3, §C190 ②, §C11 ①, processQueue, read-only editor
befff82bd docs(decisions): four chemistry sync-path answers — 1.7 tie meets 1.8's reading leg, §C206's checks and "pass", whole-book release, machine-only front-page credit
```

**Why:** —

---

## 2026-11-08 07:48 - handover done: docs branch 83ef711af pushed (no PR), feat/rerequest-mode worktree ready, dashboard rolled to 8 Nov; next is the re-request mode in a new session

**Branch:** feat/rerequest-mode
**Modified:**
```
(clean)
```

**Recent commits:**
```
83ef711af docs(register): the 2026-11-08 entry's heading supersedes the NEXT below it (re-request mode first, PR4 after)
0c574e8c6 docs(register): NEXT is the re-request mode (plan 10-10 §2.3), then the authorized 8-segment buy; PR4 follows ([USER] 2026-11-08)
60cf6b0d6 docs(journal): snapshots 2026-11-03 → 2026-11-08 (PR2/PR3 deploys, H3 item 1, the scan answers)
```

**Why:** —

---

## 2026-11-08 13:00 - re-request mode merged as #637 (78341f6db), 8/8 segments in layer 1s for ~58 ISK; next is the E-2 sever PR, then PR4; prod needs a deploy

**Branch:** main
**Modified:**
```
(clean)
```

**Recent commits:**
```
78341f6db Merge pull request #637 from SigurdurVilhelmsson/feat/rerequest-mode
01d546abc docs: the extract's gitignored backups after a single-module re-extract; E6's backup-presence premise logged
d0124d118 docs(register): the re-request mode is built and the 8-segment buy is done (8/8 accepted, ~58 ISK); NEXT is the PR, then the E-2 sever, then PR4
```

**Why:** —

---

## 2026-11-08 15:17 - E-2 sever merged as #638 (42d1095c4) and deployed; next is PR4

**Branch:** main
**Modified:**
```
 M logs/dev-journal.md
```

**Recent commits:**
```
42d1095c4 Merge pull request #638 from SigurdurVilhelmsson/worktree-e2-sever
f33daf97e fix(review): harden the E-2 regression pins; drop the archived `npm run update-status` from live docs
2eea46c97 docs(register): the E-2 sever is built (--update-status refuses, LICENSE class 1 empty); NEXT is the PR, then PR4
```

**Why:** —

---

## 2026-11-08 15:58 - #639 and #640 merged and deployed (4ef1193e8); next is PR4

**Branch:** main
**Modified:**
```
 M logs/dev-journal.md
```

**Recent commits:**
```
4ef1193e8 Merge pull request #640 from SigurdurVilhelmsson/docs/intake-source-next-steps
7452273c3 docs(commands): /intake-source Next Steps follow the current extract → api-translate → inject → render pipeline
f9149985d Merge pull request #639 from SigurdurVilhelmsson/docs/license-python-shell-edges
```

**Why:** —

---

## 2026-11-08 21:21 - PR #650 merged, c54 done; PR4 branch feat/g11-g12-pr4-deletion-backups and ledger ready, resume at Task 1 in a fresh session

**Branch:** feat/g11-g12-pr4-deletion-backups
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
130e603fa Merge pull request #650 from SigurdurVilhelmsson/docs/decision-s-stays-1-november
c196587aa docs(decisions): the final report gates no follow-on work; correct the record before merge
91e728c94 docs(decisions): S stays 1 November although the final report comes in November

**Why:** PR4 is 19 test-first tasks from a 256 KB plan that also needs the PR1–PR3 plans and the spec read first; this session was long and already compacted, so a fresh session gives it full context at lower cost. Branch has no commits yet (at 130e603fa, local only); ledger at .superpowers/sdd/2026-11-03-g11-g12-pr4-deletion-and-backups/progress.md holds the tree check (10 of 11 pass; the other is expected line-number drift, re-derive pins by construct).

---

## 2026-11-09 20:21 - G1.23 plan approved and opened as docs PR #657 (07625fd26 + 6fae8d870); next: merge #657, then build PR1 (read side) in a fresh session, subagent-driven

**Branch:** docs/g123-implementation-plan
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
6fae8d870 docs(register): the G1.23 plan entry names its docs PR, #657
07625fd26 docs(g123): implementation plan (index + PR1–PR3), approved; spec ✏️ AMENDED 2026-11-09
47fee618e Merge pull request #656 from SigurdurVilhelmsson/docs/g14-consent-draft-pointer

**Why:** [USER] approved all eight of the index's questions; the departures and answers are the spec's ✏️ AMENDED 2026-11-09 block. PR1's plan is not on main until #657 merges, so the PR1 branch is cut only after that; a fresh session gives subagent-driven execution full context (migration 057 free at 47fee618e).

---

## 2026-11-10 10:24 - G1.23 PR1 deployed and verified (98fee00a9), #663 merged and deployed (9a948f0d4), §C214 logged; next is PR2 in a new session

**Branch:** docs/deploy-98fee00a9-verified (worktree .claude/worktrees/g123-pr1-read-side)
**Modified:**
```
(clean)
```

**Recent commits:**
```
e0d7a1d3b docs(register): §C214, the minimatch advisory (GHSA-g3hv-75wg-m249) is unreachable on prod; left open, waiting on archiver to adopt readdir-glob 4
7bc7e732b docs(register): #662 (G1.23 PR1) merged and deployed, verified read-only; no module is eligible, so no segment carries suggestions
98fee00a9 Merge pull request #662 from SigurdurVilhelmsson/feat/g123-pr1-read-side
```

**Why:** —

---

## 2026-11-10 10:53 - dashboard rolled to 10 Nov (fortnight v33), #664 merged, feat/g123-pr2-write-side cut; next is G1.23 PR2 in a new session

**Branch:** feat/g123-pr2-write-side (worktree .claude/worktrees/g123-pr1-read-side; cut from origin/main at 31c9a18b7, no commits yet)
**Modified:**
```
(clean before this entry)
```

**Recent commits:**
```
31c9a18b7 Merge pull request #664 from SigurdurVilhelmsson/docs/journal-2026-11-10
e073ff16e docs(journal): snapshots 2026-11-08 → 2026-11-10 (re-request mode, E-2 sever, PR4 ready, G1.23 plan, PR1 deployed, #663)
9a948f0d4 Merge pull request #663 from SigurdurVilhelmsson/docs/deploy-98fee00a9-verified
```

**Why:** — (dashboard: window v23, closing v15, next-up row c56 = PR2; this entry is uncommitted on the PR2 branch, so keep it out of PR2's commits; the shared checkout's journal edit equals main and can be discarded before its next pull)

---

## 2026-11-10 12:15 - before G1.23 PR2: #666 merged, c19 pre-screen ruled, docs are merged.

**Branch:** main
**Modified:**
(none)

**Recent commits:**
f99e669a3 Merge pull request #666 from SigurdurVilhelmsson/docs/c19-prescreen-rulings
8de5ae1b0 docs(register): [USER] rules c19, the glossary pre-screen: wanted, and a run in November or the next period is private; u08 no longer gates it
31c9a18b7 Merge pull request #664 from SigurdurVilhelmsson/docs/journal-2026-11-10

**Why:** —

---

## 2026-11-12 12:09 - G1.23 done end to end: guard live since 10:05:35Z, view switched on for efnafraedi-2e at 12:01:27Z, #673 held open to ride with the next code deploy; next is step 6 (G1.7, G1.12, G1.13)

**Branch:** docs/g123-guard-edge-trial (worktree g123-pr3-screen-and-switch; PR #673)
**Modified:**
(clean)

**Recent commits:**
feb0a5adf docs(register): G1.23 step 5 done; the view switched on for efnafraedi-2e at 12:01:27Z
294dff60d docs(register): #670-#672 deployed (10:05:35Z) and verified read-only; switch-on baseline still empty
969378255 docs(register): #672 (the double-click guard) merged; [USER]'s Edge trial passed; §C216's third item fixed

**Why:** —

---

## 2026-11-13 09:23 - G1.12: PR #674 draft at 76986d7c0, production check done (rows 58/66 accepted), spec amended 2026-11-13; next is the last chemistry term-pass apply, then merge with a merge commit and deploy

**Branch:** fix/g112-duplicate-ids
**Modified:**
(clean)

**Recent commits:**
76986d7c0 docs(g112): spec amendment approved, with a sixth item
873273c63 docs(g112): production check evidence; two legacy rows accepted as harmless
84b90cbb9 docs(g112): register — pushed as draft PR #674; whole-branch review done

**Why:** —

---

## 2026-11-13 10:43 - G1.12 landed: #674 merged as f5b78ce3b and #675 as 0eaf7f0dc, prod deployed and verified, worktree and branches cleaned up

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
0eaf7f0dc Merge pull request #675 from SigurdurVilhelmsson/docs/g112-merged-deployed
417684ee8 docs(g112): register — #674 merged and deployed; post-restart check clean
f5b78ce3b Merge pull request #674 from SigurdurVilhelmsson/fix/g112-duplicate-ids

**Why:** —

---

## 2026-11-13 12:01 - #673, #676 and #677 merged and deployed (#677 as e387f3081, deployed 12:35Z, after this snapshot); PR3 rulings frozen; all g123 worktrees and branches cleaned up

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
ec5cd8a55 Merge pull request #676 from SigurdurVilhelmsson/docs/g123-pr3-build-rulings
44451544e docs(g123): freeze PR3's build rulings before deleting its ledger
6adbf851f Merge pull request #673 from SigurdurVilhelmsson/docs/g123-guard-edge-trial

**Why:** —

---

## 2026-11-18 10:23 - c19 pre-screen built, run and merged (#736, a681ab107): 212 of 1,546 glossary rows flagged; next is [USER]'s rulings on the review page

**Branch:** docs/register-c19-merged-736
**Modified:**
 (clean)

**Recent commits:**
59120b0ac docs(register): c19 is merged (#736, a681ab107)
a681ab107 Merge pull request #736 from SigurdurVilhelmsson/feat/c19-glossary-prescreen
d401f63f2 auto-backup: 2026-11-18 10:00

**Why:** Clean editor term warnings before editors open many chapters (10-10 plan 1.5); the controls proved the run could see wrong-sense rows (Fable 16/16, Opus 15/16). (Both answers written by Claude at [USER]'s request to prepare a new session.)

---

## 2026-11-20 14:19 - Book glossary stage 2 PR 2 (#749) built, reviewed and amended; next session picks up CI + #747 merge order

**Branch:** main checkout on `docs/book-glossary-stage2-pr2-plan`; build worktree `~/.cache/nsb-stage2-pr2-wt` on `feat/book-glossary-stage2-write-api` (pushed, PR #749, base `feat/book-glossary-stage2-hold` = #747)
**Modified (main checkout, uncommitted, user's own):**
 M .claude/settings.json   (typescript-native-lsp on; typescript-lsp@claude-plugins-official OFF for this project)
 M CLAUDE.md               (dashboard-sync rule — also in PR #748)

**Recent commits (#749):**
fa09b84a9 docs: the invisible-character rule also covers the Icelandic term
dede02ad1 fix(glossary-layer): the invisible-character rule covers the Icelandic term too
aab917d05 docs(register): §C243's three questions answered (design AMENDED block); implemented on #749

**Open at session end:**
- CI dispatched on fa09b84a9: e2e ✓, lint ✓, unit `test` still running (Tests run 44749962075). Check: `gh api repos/SigurdurVilhelmsson/namsbokasafn-efni/actions/runs/44749962075/jobs`.
- #749 is stacked on #747: retarget to main AFTER #747 merges, BEFORE merging anything stacked. Must not deploy before PR 1.
- PR #748 (CLAUDE.md dashboard rule) open, separate.
- Build workspace `~/.cache/nsb-stage2-pr2-wt/.superpowers/sdd/…` holds every task verdict + ledger (rulings C1-C25 also frozen as R1-R24 in docs/superpowers/specs/2026-11-20-book-glossary-stage2-pr2-build-rulings.md). Delete worktree only after #749 merges.
- ✅ DONE (Update 14:45) — After reload, `/reload-plugins` reported 2 plugin LSP servers — confirm typescript-lsp is really off in a fresh session.

**Why:** register ⏩ RESUME owns status (2026-11-20 entry + §C243); this is only the breadcrumb.

---
**Update 14:21:** CI on fa09b84a9 finished — Tests run 44749962075: `test` success ("Test Files 661 passed | 1 skipped (662)", "Tests 13652 passed | 1 expected fail | 28 skipped (13681)"), `e2e` success ("356 passed (3.4m)", "1 skipped"); Lint run 44749967197 success. Nothing open on CI.

---
**Update 14:45:** typescript-lsp@claude-plugins-official confirmed off. The 2 servers at 14:19 were typescript-native-lsp and jdtls-lsp (enabled at user level, never overridden here); the official plugin was already disabled. jdtls-lsp is now off for this project too (0 `.java` files). The `enabledPlugins` block landed via PR #750 (merge 9b862179a, commit 4883dab44) and is merged into this branch (87079dc76), so `.claude/settings.json` is no longer an uncommitted edit. After `/reload-plugins` ("1 plugin LSP server"), an LSP call on `server/lib/domains.js` plus `ps` showed exactly one LSP server: typescript-native-lsp's `launch.mjs` (child `tsc --lsp --stdio`); 0 `typescript-language-server`, 0 jdtls.

---

## 2026-11-20 16:22 - Stage 2 PRs 1 and 2 merged and deployed, chemistry restamped, inflections runbook done (7 of 19); pending: 18:00 cron check, register + dashboard update, then plan PR 3

**Branch:** main
**Modified:**
 M CLAUDE.md   (dashboard-sync rule — in PR #748)

**Recent commits:**
3b7791f03 Merge pull request #752 from SigurdurVilhelmsson/docs/book-glossary-stage2-deployed
cb838cb22 docs(register): stage 2 PRs 1 and 2 deployed; chemistry restamped once as expected
02be59a20 auto-backup: 2026-11-20 16:00

**Done since 14:45:** #750 (per-project LSP plugins), #747 and #749 merged and deployed (pulls 15:19:24 / 15:28:53), #751 (journal) and #752 (register) merged; chemistry's 16:00 export read `restamped`; inflections runbook on prod wrote 7 rows (27686 → 27693), dashboard s21 at tasks v16.
**Pending:** read the 18:00 cron (expect chemistry `unchanged`, no `book-glossary.json` / `glossary-unified.json` commit); then one register update (runbook result + cron) on a docs branch + PR, roll dashboard s21; then plan PR 3 (page and worklist).

**Why:** register ⏩ RESUME owns status (2026-11-20 stage 2 entry); this is only the breadcrumb.

---

## 2026-11-20 21:21 - Book glossary stage 2 complete: #753 merged and deployed, #754 and #755 merged; next is the page's first real use

**Branch:** main
**Modified:**
 M CLAUDE.md   (dashboard-sync rule — in PR #748)
 M logs/dev-journal.md

**Recent commits:**
844f13d2f Merge pull request #755 from SigurdurVilhelmsson/docs/book-glossary-stage2-runbook-cron
90dd7cb09 docs(register): PR 2's inflections runbook done (7 of 19); 18:00 cron unchanged
7c82d424f Merge pull request #754 from SigurdurVilhelmsson/docs/book-glossary-stage2-pr3-deployed

**Done since 16:22:** PR 3 planned (Q1–Q13 confirmed) and built task by task; final review on Fable, one fix wave; §C244 N1 fixed and M8 built at [USER]'s request (M7 left as is); #753 merged (36accdad3) and deployed (pull 20:28:54, restart 20:29:03, all read-only post-deploy checks passing); #754 records the deploy, #755 the runbook (7 of 19, 16:17) and the 18:00 cron (`unchanged`, no commit). Dashboard s21 at tasks v25. Build worktree, notes and merged branches deleted.
**Pending:** first real use of `/book-glossary` (change 6, *neptunium → neptúníum*, through *Saga → Verkefnalisti*); §C244 minors whenever wanted; next deploy releases any content-backup commit stranded by today's pushes to `main`.

**Why:** register ⏩ RESUME owns status (2026-11-20 stage 2 entry); this is only the breadcrumb.

---

## 2026-11-21 07:20 - §C246 spec and plan on PR #757, waiting for merge before the build

**Branch:** main
**Modified:**
 M CLAUDE.md
 M logs/dev-journal.md

**Recent commits:**
844f13d2f Merge pull request #755 from SigurdurVilhelmsson/docs/book-glossary-stage2-runbook-cron
90dd7cb09 docs(register): PR 2's inflections runbook done (7 of 19); 18:00 cron unchanged
7c82d424f Merge pull request #754 from SigurdurVilhelmsson/docs/book-glossary-stage2-pr3-deployed

**Why:** —

---

## 2026-11-22 11:41 - G1.15(b) retention dates and the §C248 marker gate merged (#772, #770) and deployed (fb729a9d8); finishing the post-deploy reads (glossary export diff, 12:30Z backup log) and the docs PR #773.

**Branch:** docs/register-772-770-deployed
**Modified:**
(clean)

**Recent commits:**
5cabde697 docs(register): #772 and #770 merged and deployed (fb729a9d8); post-deploy reads; §C248's deploy moment
fb729a9d8 Merge pull request #770 from SigurdurVilhelmsson/feat/c248-g111-marker-gate
3452782c4 Merge pull request #772 from SigurdurVilhelmsson/feat/g115b-glossary-record-role

**Why:** —

---

## 2026-11-22 11:43 - Finishing the post-deploy reads for the G1.15(b) + marker-gate deploy (glossary export diff at 12:03Z, 12:30Z backup log) and the docs PR #773; main is green at fb729a9d8.

**Branch:** docs/register-772-770-deployed
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
5cabde697 docs(register): #772 and #770 merged and deployed (fb729a9d8); post-deploy reads; §C248's deploy moment
fb729a9d8 Merge pull request #770 from SigurdurVilhelmsson/feat/c248-g111-marker-gate
3452782c4 Merge pull request #772 from SigurdurVilhelmsson/feat/g115b-glossary-record-role

**Why:** —

---

## 2026-11-23 00:50 - G1.13 scope guards shipped and deployed, with the appendix backfill done; the deploy record (#778) and the statechart view (#779) are open

**Branch:** verify/assign-gate-view
**Modified:**
?? HANDOFF.md

**Recent commits:**
27da2810b test(g113): a /statechart view for the assign-gate model
9dca06c91 Merge pull request #777 from SigurdurVilhelmsson/feat/g113-scope-guards
4182b74dd Merge pull request #776 from SigurdurVilhelmsson/docs/register-g17-cut-tagged

**Why:** —

---

## 2026-11-25 16:08 - Fable layer serving shipped: #814–#819 merged and deployed, freeze re-cut tagged, dashboard v116; next is G1.4 consent item 2 then DPO

**Branch:** (detached at origin/main, 90af03ef9)
**Modified:**
 M logs/dev-journal.md
?? HANDOFF.md

**Recent commits:**
90af03ef9 Merge pull request #819 from SigurdurVilhelmsson/docs/register-816-deployed
49453a5be docs(register): #816–#818 deployed; the NEXT is the consent text
b76477055 Merge pull request #818 from SigurdurVilhelmsson/docs/e2e-drop-ledger-citation

**Why:** —

---

## 2026-11-26 10:12 - Maintenance close-out: Dependabot #799–#802 merged and deployed, journal #820 merged and deployed, prod level with main; next is G1.4 consent review

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
0f4e782d9 Merge pull request #820 from SigurdurVilhelmsson/docs/journal-2026-11-25
cf5a0d086 docs(journal): 2026-11-23 and 2026-11-25 snapshots
c14199b80 Merge pull request #802 from SigurdurVilhelmsson/dependabot/npm_and_yarn/server/better-sqlite3-13.2.0

**Why:** —

---

## 2026-11-26 14:49 - G1.4 consent v3: checked against Act 90/2018, floor of three, item 19 dated, controller filled, Word export ready; waiting on the DPO's name and email

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
1e3c2430f Merge pull request #823 from SigurdurVilhelmsson/docs/register-c255-derived-dataset-deletion
5925f968a docs(register): §C255, the derived dataset's 2030 deletion has no owner in code
a896104bd Merge pull request #822 from SigurdurVilhelmsson/docs/sd6-three-editor-floor

**Why:** Same-day rulings while checking the draft against the act: no-AI-reads rule (#821), SD6 cell floor of three (#822), derived dataset aggregate-only and deleted 31 Dec 2030 with §C255 owning the manual deletion (#823), double role stated in item 9, objection clause narrowed to (e) for a public controller. Next: fill the DPO in both section 6 lines, rebuild with `node docs/grants/build-consent-docx.cjs`, send to the DPO.

---

## 2026-11-26 15:21 - G1.4 consent v3 and cover email ready for the school's data protection officer; waiting on the answer on the two legal-basis brackets, the impact assessment and recital 43

**Branch:** main
**Modified:**
(clean; the draft, Word file, cover email and notes are in git-excluded docs/grants/)

**Recent commits:**
99663a8f5 Merge pull request #824 from SigurdurVilhelmsson/docs/journal-2026-11-26-consent
49ab13527 docs(journal): 2026-11-26 G1.4 consent v3 snapshot
1e3c2430f Merge pull request #823 from SigurdurVilhelmsson/docs/register-c255-derived-dataset-deletion

**Why:** The DPO is named in both section 6 lines (also the controller's contact) and the Word file rebuilt with `docs/grants/build-consent-docx.cjs`; only the two legal-basis brackets stay highlighted. The cover email asks those two plus the impact assessment (29. gr.) and recital 43, which closes the evaluation's "Ask the DPO" list. When the answer comes: fill the brackets, align the objection sentence, rebuild, record the answers in the notes.

---

## 2026-11-26 15:57 - Session wrap-up: consent text sent to the DPO, prod deployed at #825, c19 pre-screen verified finished and §C239 corrected, #826 merging; next session starts from the g14-consent list

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
5cc033d08 Merge pull request #825 from SigurdurVilhelmsson/docs/journal-2026-11-26-dpo-ready
fba0d7fd9 docs(journal): 2026-11-26 consent v3 ready for the DPO snapshot
99663a8f5 Merge pull request #824 from SigurdurVilhelmsson/docs/journal-2026-11-26-consent

**Why:** —

---

## 2026-11-26 21:09 - Closed §C244's deferred minors from #753: server fixes (#829), page behaviour (#830) and test minors (#831), all merged; the 8 rulings (M9, M11, M13, N6, T6g, T2d, R6, T4a) and T1b remain

**Branch:** test/c244-pile-d (merged as #831; main = 10bfe1500)
**Modified:**
(clean)

**Recent commits:**
a079e8d17 docs(register): §C244 — the test minors closed (a8cb03f87, 078de5266, 8937696bc)
8937696bc test(book-glossary): §C244 pile D, E2E half — M14, M16, T5d, T6d, T6e, T6f
078de5266 test(book-glossary): §C244 M8c — put the unfixed sentence first, so the test can tell the whole-segment rule from a nearby-only one

**Why:** Split by kind (server, page, tests, rulings) so each PR stayed small and the register heading edits merged in order. A test that passed on arrival counts only if a golden-copy mutant turns it red while the older tests stay green. Next: deploy (#828–#831 merged, not deployed; prod at 8f1b34806, #827's merge, deployed 16:17Z with #826), then the pile C rulings.

---

## 2026-11-27 - G1.20 editorial long-lived backups: designed, approved, built (subagent-driven, 10 tasks), final review clean; prod deployed at #832

**Branch:** feat/g120-editorial-backups (PR to open; merge on CI green per [USER]'s go)
**Modified:** scripts/backup-db.sh, scripts/verify-db-backup.sh, scripts/install-cron.sh, server/scripts/editorial-backup.js (new), server/scripts/recover-from-backup.js (new), server/lib/editorialBackupPolicy.js (new), server/lib/lockedBackupHealth.js (new), server/index.js, docs/technical/backup-and-restore.md, LICENSE, register, spec + plan

**Why:** [USER] wants backups that survive accidental changes, deletions and server incidents, and a way to get a segment back from a while back. For chemistry the editors' work lives only in sessions.db (faithful writes are held, §C203; a re-saved pending edit overwrites its row), so the copies are the only history. Chose layout B: every 6-hourly copy kept ~12 months in a COMPLIANCE-locked Paris bucket (lock set by the bucket, never by code), a lifecycle rule plus a server-side delete as the cap, a fail-closed health check. Reviews added three guards the plan lacked (remote TYPE check against an unencrypted swapped pair; Paris-only typos skip Paris not London; "fresh copy" proof ties the listing to the upload and bounds the clock). §C257 was a duplicate of §C252 and was folded. Prod deployed at 33f7b662a (#828–#832) mid-session. Next is [USER]'s: deploy, s04 + the live probe (runbook step 6), the move, the 350-day lock when the consent text is listed.

---

## 2026-11-28 21:09 - G1.21 + s25 deployed and checked live; register and dashboard updated; g121 worktree and merged branches cleaned up

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
186b4c0d2 Merge pull request #836 from SigurdurVilhelmsson/feat/g121-in-place-rows-unit-review
8aaf8e92b fix(review): the review bar's summary and the row note are true outside chemistry too (§C262)
4d5ee191a fix(review): the unit-approval notification's title agrees in number with its message (§C262)

**Why:** —

---

## 2026-11-28 22:28 - §C262 editor fixes (#838) merged, deployed and checked live; register PR #839 waiting on CI; c262 worktree cleaned up

**Branch:** docs/register-c262-merged
**Modified:**
(clean)

**Recent commits:**
8d78479e3 docs(register): write [USER] for the person named in the 2026-11-26 entry
c05185a96 docs(register): deploy of #837 and #838 checked live; §C262's fixes in production
44b78a070 docs(register): §C262's editor fixes merged as #838, not deployed

**Why:** —

---

## 2026-12-01 11:35 - B1 PR 3 deployed, §C272 before-freeze items and §C273 merged and deployed, dashboard rolled to v154/v53; next is my stopwatch check

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
e7b9a384e Merge pull request #866 from SigurdurVilhelmsson/docs/register-deploy-861-865
8be618ae5 docs(register): deploy of #861, #862, #864 and #865 checked live
fa11ab6b0 Merge pull request #865 from SigurdurVilhelmsson/fix/c272-before-freeze

**Why:** —

---

## 2026-12-03 08:50 UTC - §C252 withdrawal ledger shipped and deployed (#882); #879/#881 deployed; dashboard in line

**Branch:** docs/register-2026-12-03-c252-deployed
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
09efd72a5 docs(register): #882 (§C252 withdrawal ledger) deployed 2026-12-03; prod = main
b8b1f04fc Merge pull request #882 from SigurdurVilhelmsson/fix/c252-withdrawal-ledger
0b7180ff1 docs(register): #879 and #881 deployed 2026-12-03 (two deploys; the second ran the new deploy.sh); prod = main

**Why:** [USER]'s 2026-12-02 ruling: a sessions.db restore must not undo a withdrawal. A name-free ledger in the research file is re-applied at the server's open and each research cycle (NARROWED, two residuals pinned). The #882 deploy record sits on this branch so the next PR carries it and main stays put (the content backup is not stranded). Left for [USER]: o13's optional ruling, o14's confirmation.

---

## 2026-12-04 07:01 UTC - simplification clean-up: §4 archived tools done, next is CLAUDE.md slimming

**Branch:** chore/simplify-archived
**Modified:**
 M .gitignore
 M .prettierignore
 M CLAUDE.md
 M LICENSE
 M docs/archive/removed-paths.md
 M docs/plans/2026-07-21-post-item17-followup-campaign.md
 M docs/technical/architecture.md
 M docs/technical/cli-reference.md
 M docs/workflow/simplified-workflow.md
 M eslint.config.js

**Recent commits:**
a5bbc12c5 Merge pull request #887 from SigurdurVilhelmsson/chore/simplify-server-scripts
7e7419bd5 docs(simplify): a stale count in CLAUDE.md and the c24 fixture readers
4683144de chore(simplify): remove twelve §2a server scripts ruled FINISHED; re-rule three

**Why:** —

---

## 2026-12-04 16:31 UTC - register split done: pilot #896, lift #897, slice 2 #898 merged; 24 flagged ids, 143 stay and 91 superseded blocks unruled

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
05479e9b5 Merge pull request #898 from SigurdurVilhelmsson/chore/simplify-register-split-slice2
576867c09 chore(simplify): register split slice 2 — C125 and C178 moved to the archive
fb436031c Merge pull request #897 from SigurdurVilhelmsson/docs/register-2026-12-04-lift-c125-c178-riders

**Why:** —

---

## 2026-12-04 18:31 UTC - register split merged, #899 journal merged and deployed, 18:00Z backup tick clean (no_changes, prod = GitHub at 80c0b3bd3)

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
80c0b3bd3 Merge pull request #899 from SigurdurVilhelmsson/docs/journal
060de9826 docs(journal): snapshot — register split done (#896, #897, #898 merged)
05479e9b5 Merge pull request #898 from SigurdurVilhelmsson/chore/simplify-register-split-slice2

**Why:** —

---

## 2026-12-04 22:01 UTC - C283 + C12 shipped and deployed, verify-deploy-stash synced to c05a40ca3 (#905), 22:00Z tick clean at cc7fda272

**Branch:** main
**Modified:**
(clean)

**Recent commits:**
cc7fda272 Merge pull request #905 from SigurdurVilhelmsson/docs/verify-deploy-stash-sync-c05a40ca3
13f38bbef docs(verify-deploy-stash): move the sync commit to c05a40ca3
c05a40ca3 Merge pull request #904 from SigurdurVilhelmsson/docs/register-2026-12-04-c283-deployed

**Why:** —

---

## 2026-12-05 16:11 - R3 of the register split: PR #916 (Group 3 report, moot ruling, nine stale register lines) merging once `test` passes; next is your rulings on the 30 chemistry/general items.

**Branch:** docs/register-split-r3 (worktree namsbokasafn-efni-r3; PR #916 merged as a7e01434e)
**Modified:**
(clean)

**Recent commits:**
50db630ad docs(simplify): §6's physics `net` item — the pages carry no `alhæfð runa`, not no `net` label
f864eb343 docs(simplify): §6 records R3's Group 3 report and [USER]'s moot ruling
0e10d2c2e docs(register): fix nine stale lines that R3's read of the 2026-09-02 block found

**Why:** —

---

## 2026-12-05 16:30 - PR #917 awaiting CI/merge

**Branch:** fix/c295-layer-sources-review-status (worktree namsbokasafn-efni-c295)
**Modified:**
(none — clean)

**Recent commits:**
8ade3173d docs(register): §C295's layer-sources.json branch is open as PR #917, not merged
90efb41a5 Merge origin/main (#916 and the 16:00 content backup) into fix/c295-layer-sources-review-status
033906203 docs(register): §C295's item body follows the built field; freeze finding probed

**Why:** reviewStatus stays in the chooser table and never reaches -fable.json, so confirming a ruling changes no Fable byte: no replace, no re-cut, no new freeze manifest.

---

## 2026-12-05 17:11 - Post-#917 housekeeping

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
cd5191e1a Merge pull request #917 from SigurdurVilhelmsson/fix/c295-layer-sources-review-status
8ade3173d docs(register): §C295's layer-sources.json branch is open as PR #917, not merged
90efb41a5 Merge origin/main (#916 and the 16:00 content backup) into fix/c295-layer-sources-review-status

**Why:** —

---

## 2026-12-05 19:36 - R3 register split done: #918–#920 and #922 merged, R3 worktrees removed; deploy still pending

**Branch:** main (local `cd5191e1a`, behind `origin/main` `b4b214197`)
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
b4b214197 Merge pull request #921 from SigurdurVilhelmsson/fix/c295-dated-test-pins
ec9d6e0ce Merge pull request #922 from SigurdurVilhelmsson/docs/register-split-r3-move
ebae95c57 docs(register): the compute-glossary-subset fix is open as PR #923

**Why:** —

---

## 2026-12-05 20:22 - §C295 blocker 5 part 1 (#921), the compute-glossary-subset test fix (#923) and their register entries (#924) merged; no deploy needed, worktrees cleaned up

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
f6cf5721a Merge pull request #923 from SigurdurVilhelmsson/fix/glossary-subset-test-execfile
b4b214197 Merge pull request #921 from SigurdurVilhelmsson/fix/c295-dated-test-pins
ec9d6e0ce Merge pull request #922 from SigurdurVilhelmsson/docs/register-split-r3-move

**Why:** —

---

## 2026-12-06 06:44 - P7 show-output control committed and reviewed (no issues); full E2E running, PR not yet opened, o19 not yet rolled. Goal: open the PR and roll o19, then the chain #926–#932 plus the new PR awaits merge and deploy

**Branch:** feat/c153-show-output-control (worktree `namsbokasafn-efni-c153b`, cut from #932's tip `987b9752e`, not pushed)
**Modified:**
 (clean)

**Recent commits:**
a3162b475 docs(editor): "Sýna úttak" / "Fela úttak" approved as is (§C153, P7)
0a8fca622 feat(editor): a failed "Vista + Birta" shows its whole output behind a visible control (§C153, P7)
987b9752e docs(register): P6 and P7 answered — warn stays; "Vista + Birta" gets a "show output" control (not built)

**Why:** —

---

## 2026-12-06 17:55 - #934–#938 merged and deployed, register entry on local docs branch reg1206, dashboard v213/v70, worktrees cleaned; main Tests on 6c40f29ed pending

**Branch:** main
**Modified:**
 M logs/dev-journal.md

**Recent commits:**
768b34220 Merge pull request #925 from SigurdurVilhelmsson/docs/removed-paths-row103-citation
8901cb462 Merge pull request #924 from SigurdurVilhelmsson/docs/register-2026-12-05-pr921-merged
5667c4b7e docs(archive): removed-paths may re-point a moved citation; row 103's now names the archive

**Why:** —

---

## 2026-12-07 06:48 - PR #367 reviewed and closed; register d81b908d7 on docs/register-2026-12-07-946-947-merged; board v231/v85; handoff sent to the other session

**Branch:** docs/register-2026-12-07-946-947-merged
**Modified:**
(clean before this entry)

**Recent commits:**
374aaf9f5 docs(register): #940's merge (2b5cb9116, 04:44:57Z), which no entry recorded
d81b908d7 docs(register): §C34 — PR #367 reviewed; three new items, notes on IA-10 and §C221
09e14f0c8 docs(register): #947 and #946 merged; §C228's fix is on main

**Why:** —

---

## 2026-12-12 20:25 - Finishing the Pass 2 save guard (§C218, D16): fixed and committed locally, last checks running

**Branch:** fix/c218-pass2-save-in-flight (worktree namsbokasafn-efni-skerfur)
**Modified:**
 M server/public/js/localization-editor.js (a test mutation, not work: checks are running on it)

**Recent commits:**
5f3426214 fix(editor): Pass 2 knows which of its own saves may still land
427f498b4 fix(editor): Pass 2 sends one save of a segment at a time
d45cda564 Merge pull request #981 from SigurdurVilhelmsson/docs/remove-claude-ai-links

**If the checks were cut off:** that file may still hold a deliberate fault. Put it back from the commit:
`git show 5f3426214:server/public/js/localization-editor.js > server/public/js/localization-editor.js`

**Left on the guard:** the mutation rounds and the independent review, then `npm test`, lint, format check and the full E2E suite. It merges after the B1 freeze PR.

**Built, local, not pushed:**
- fix/c267-remaining-term-warnings (5b0ebc8aa)
- fix/pass1-figure-panel-fold (5617c613d)
- docs/register-2026-12-12-pass1-fixes (1d97dd9fa)

**Waiting for [USER]:**
1. Push those three branches and open a pull request for each, merging none?
2. Does #990 merge before the stopwatch re-run, or after the freeze PR?
3. The interface review's cards.

**Why:** the two Pass 1 fixes have to be live before the B1 freeze; the Pass 2 guard waits behind it (the wide rule, 2026-12-12).

---
