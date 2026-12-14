# B3c recompose, predictions written BEFORE the runs (2026-12-10)

Command per figure, in wt-release at a7b5237f1 (entries + re-pin committed, tree clean):
  node tools/figure-run.js --book efnafraedi-2e --chapter <1|18> --figure <B> --stale --force
(--stale added to the ruled command so nothing can be bought; --force recomposes a current figure.)

P1. After each run `git status --porcelain` shows exactly one line:
    ` M books/efnafraedi-2e/media/<B>_IS.svg`. A sidecar, mapping or any other path = STOP.
P2. The new file is cmp-equal to the builder's proof output
    electrolys-build/scratch/proof/effect-final/<B>/translated.svg.
    Equal => the builder's density, identity, render and direct-scan proofs transfer to the committed bytes.
    Not equal => rerun those proofs on the real output and find why the driver route differs.
P3. The stale census is unchanged: 451 current, 0 stale.
P4. The run reports the MT stage spawned 0 times (nothing bought) and the figure published.
