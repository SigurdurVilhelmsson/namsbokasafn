# B7's drawings, live against the release, measured 2026-12-13

> **FROZEN EVIDENCE.** What these measurements found on 2026-12-13. Status, [USER]'s ruling and what follows → the campaign register's ⏭ 2026-12-13 entry for the website builds (`docs/plans/2026-07-21-post-item17-followup-campaign.md`).

B7 is the item of drawings that carry the `scaled-down-30` class in OpenStax's CNXML: 22 between paragraphs (`div.media-inline` in our render), 13 of them translated, and 22 inside paragraphs (`span.scaled-down`), 21 of them translated. Decision 17 of the sync decisions (`../rulings.json`) accepted the 21 translated ones inside paragraphs. These files measure the rest against live.

- **How:** Chromium, with each drawing found by its file name in the reader's text column, at 1280 and 390 px (and 414 px for Question3a).
  - **Live:** namsbokasafn.is.
  - **The release:** a vefur checkout with efni `d966748d0`'s chemistry synced, served locally by `vite preview`. It was at vefur #472's head: `7c22e3204` for the 13, and `719a8d7` (the same head with #471 merged in) for the 9 and Question3a.
  - Each row holds the drawn width and height (`bw`, `bh`), the picture's own size (`natW`, `natH`), the width the page asks for (`attrW`), the paragraph box the drawing sits in (`boxW`), the text column (`colW`), and whether the viewer would open it by the rule live has (`opens`: drawn wider and taller than 100 px), computed from the measured size; nothing was clicked.
  - Each script writes `b7-measure.json` and its crops into `./shots/`; the JSON files were renamed when committed. They need a vefur checkout with Playwright at `../vefur-rel` beside them, and the release's address as their one argument. Their `shot` fields name crops that are not committed, except the ones in `shots/`. The header comments of `measure-9.mjs` and `measure-question3a.mjs` name `../b7/measure.mjs`, the path `measure-13.mjs` had when it ran, and the second one's header keeps the first one's `div.media-inline` wording, though Question3a sits in a `span.scaled-down`.
- **`b7-13.json`** (`measure-13.mjs`): the 13 translated drawings between paragraphs.
- **`b7-9.json`** (`measure-9.mjs`): the 9 untranslated ones between paragraphs.
- **`b7-question3a.json`** (`measure-question3a.mjs`): Question3a, the one untranslated drawing inside a paragraph, on chapter 2's exercises page.
- **`openstax-scaled-down-30.json`:** OpenStax's own pages, measured on 2026-12-10 in Chromium at 1280 and 390 px by element id: per drawing, the width OpenStax draws (`os.w`) and its picture's own width (`os.naturalW`), with the eight CSS rules that name the class (`rules`). The script that made it was not kept; the publish-prep decision list's item B7 reports it.
- **`b7-13-live-vs-release.png`:** three of the 13, each pair at one scale, live on the left and the release on the right. From the top: HybridCarb at 1280 px, OrbDiaSh2a at 390 px (one of the 5 the release draws a little larger on a phone), and Question9a at 1280 px.
- **`shots/`:** Question3a at each width, on live and on the release.
- **What they found** (the register entry has it in full):
  - The 13 translated ones: at 1280 px live draws 11 as wide as their paragraph box (675 or 736 px), and Exercise10b and c, English JPGs, at their own 650 px; the release draws all 13 at their own size. At 390 px live draws all 13 as wide as their box, and the release draws 8 at their own size and 5 at the width of their 257 px box.
  - The 9 untranslated ones: the same file name at the same size on live and on the release.
  - Question3a: the same as live at 1280 px; on a phone the release draws it at 60% of the paragraph it sits in (162 of 270 px at 390), which live does not. Decision 17's page showed that change at 390 px (270 to 162 px).
