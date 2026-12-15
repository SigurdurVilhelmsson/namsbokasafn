# Do the other fold tests share the flaky fold test's exposure? (2026-12-15)

**Question.** `server/e2e/figure-panel-fold.spec.js`'s "the fold stays open through a save and a reload of the unit, and closes when the unit is left" failed once on `main`'s CI at `bdc7f55e7`: `figure-review.spec.js`, running beside it, saved a figure block on the same fixture unit (m68664) while its page was open, and the page then kept the old text as the editor's own unsaved text and opened the fold on the next open. #1022 fixed that test by pinning its figure list. Two more tests in the file load the fixture unit's figures again after a first open. Do they share the exposure?

- A: "figure text typed and not saved opens the fold when it is restored" (line 221 at `21323f710`)
- B: "figure text typed just before the unit is loaded again is kept" (line 367 at `21323f710`)

**Answer, measured: no.** Under the same on-disk injection that reproduces CI's failure, A and B pass 10 of 10 each, and the page took the server's new value in both. The positive control, the fixed test with its pin removed, fails 10 of 10 with CI's error.

## Method

`figure-panel-fold.probe.spec.js` is the file that ran, byte for byte (sha256 `81c70ef9c0222258c2474e5056bb989c8cb343c1372bee4a25e378705b3c7a7e`). It is `server/e2e/figure-panel-fold.spec.js` at `main` `21323f710` (sha256 `cb443657a5b9f9357ca2dfbd640f150484d82fe20f9d1afc18eedd5de9e79edb`) with four changes:

1. **The probe**, in A, B and the control, right after each test's first `openUnit(page, FIXTURE)`: it rewrites `books/__e2e-fixture__/figure-text/CNX_Chem_01_01_WaterDom.is.json` on disk, `"Element": "Frumefni"` → `"Element": "Þáttur"`, refusing unless that anchor occurs exactly once. This is the injection that reproduced CI's failure on 2026-12-15 (10 of 10 on the unpinned test). It sits below the route layer, so a route-level pin cannot intercept it, and the page meets it the way it meets another spec's saved edit: in its next figures answer.
2. **A passive observer**, beside the probe: it records every GET answer for the unit's `/figures` after the injection, so a pass can be told apart from a probe that never reached the page.
3. **The control:** the fold test #1022 fixed, with its `pinFigures` line removed.
4. **A file-level `afterEach`** that restores the fixture file first (in a `try`/`finally`), then logs one `PROBE|…` line: the test's status, how many figures answers came after the injection and how many carried „Þáttur“, what WaterDom's "Element" box holds, whether it is marked unsaved, and whether the fold is open. It reads; it asserts nothing.

The file cannot run from here: its `require` paths and `__dirname` assume `server/e2e/`. To repeat it, copy it over `server/e2e/figure-panel-fold.spec.js` in a checkout of `21323f710`, run the command below from `server/`, then restore the original from git and compare the fixture file with `HEAD`.

```bash
npx playwright test figure-panel-fold.spec.js \
  --grep "figure text typed and not saved opens the fold when it is restored|figure text typed just before the unit is loaded again is kept|the fold stays open through a save and a reload" \
  --config=e2e/playwright.config.js --project=chromium --workers=1 --repeat-each=10 --reporter=list
```

## Results (2026-12-15, one worker, Chromium)

| Run | A | B | Control |
|---|---|---|---|
| Unprobed spec at `21323f710`, ×5 (15:42:50Z) | 5 passed | 5 passed | – |
| Probe, ×10 (15:43:20Z) | 10 passed | 10 passed | 10 failed: `Expected: false`, `Received: true`, CI's error |

The observer's lines, as logged (count, then the line; the title is cut at 40 characters):

```
10 PROBE|figure text typed and not saved opens th|passed|figures answers after injection: 1, with the change: 1|WaterDom Element box: Þáttur|unsaved: false|fold open: true
10 PROBE|figure text typed just before the unit i|passed|figures answers after injection: 1, with the change: 1|WaterDom Element box: Þáttur|unsaved: false|fold open: true
10 PROBE|the fold stays open through a save and a|failed|figures answers after injection: 3, with the change: 3|WaterDom Element box: Frumefni|unsaved: true|fold open: true
```

After the runs the spec matched its saved copy byte for byte, the fixture file matched `HEAD`, and `git status` was clean.

## Reading

- **The probe reached both pages:** every figures answer after the injection carried „Þáttur“ (1 of 1 in A and B, 3 of 3 in the control). So the passes are not a probe that missed.
- **Both took the new value:** WaterDom's box ended at „Þáttur“, not marked unsaved, in A and B; in the control it kept „Frumefni“, marked unsaved, which is the state that opens the fold.
- **So the old text is kept as unsaved only in the rebuild that follows a figure save**, which only the control does. A reloads with a full page load (`page.goto`); B reloads the whole unit after a segment save. Both paths took the server's value.

## What this does not measure

- **One block, on a figure neither test types into.** A concurrent change to the very block a test is typing into was not probed.
- **Not the writer CI had.** `figure-review.spec.js`'s block saves are stored in the database (`saveBlockEdit` → `figure_block_edit`), which the `/figures` route overlays on the figure-text file on every request (`resolveFigure` → `resolveBlocks`, `server/services/figureReviewService.js`). The probe changes the file instead. Both change the figures answer the page receives, which is what the observer recorded, but the database path itself was not driven.
- **One worker.** The probe makes the concurrent write deterministic; it does not reproduce CI's two-worker timing, and a pass here is not a measured flake rate.
