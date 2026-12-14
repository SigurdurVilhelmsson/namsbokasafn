# Final whole-book render: prediction written BEFORE the run (2026-12-10)

Tree: wt-release at 919023548 (B1b, mechanism, B3c entries + 2 Electrolys copies, B10, B9 x2, ch01/ch12 re-inject), clean.
Command, from the worktree root, all 23 keys:  node tools/cnxml-render.js --book efnafraedi-2e --chapter <c> --track mt-preview

Compared with the committed 05-publication/mt-preview (the release 15e2d9865's pages, unchanged on origin/main),
by value, per <img> keyed on page + src (and per <figure> keyed on page + id):

1. B1b: exactly the 355 <img> whose width/height b1b-predicted.json predicts change, to those values; no other <img> on B1b's rule.
2. VapPress1 (10.3 figure): width/height 564x217 -> 1300x500; its <figure> loses data-figure-review="mt-preview" (sidecar gone).
3. kevpoly (20.4 figure): 576x397 -> 1300x897; no badge before or after.
4. Measure (1.5, figure fs-idm337865984): src ..._IS.svg -> CNX_Chem_01_05_Measure.jpg, size -> 1300x743; badge removed.
5. HPerDcmp (12.4 figure): src ..._IS.svg -> CNX_Chem_12_04_HPerDcmp.jpg, size -> 1000x315; badge removed.
6. Electrolys x2: no HTML change (576x374, badge kept). Their published copies under images/media become byte-equal to media/.
7. VapPress1 and kevpoly published copies become byte-equal to media/ (the keptCopies sync precondition).
8. No other byte of any HTML page changes; no page is pruned; slug-map.mt-preview.json unchanged; no new page.
9. Zero references to CNX_Chem_12_04_HPerDcmp_IS / CNX_Chem_01_05_Measure_IS in 03-translated and in any HTML page.
10. Raw [[ census over the published pages: same as before (0).
11. generate-glossary / generate-index, if run: only index.json's "generated" timestamp changes (then restored, not committed).
