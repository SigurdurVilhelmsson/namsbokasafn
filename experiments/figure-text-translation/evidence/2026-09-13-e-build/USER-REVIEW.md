# Figure review — ch03/ch04 after E (run-exact kept text)

Review page: (link removed)  ·  Recompose commit: `b28dbe22` on `feat/c140-e-run-exact-kept-text`

Same order as the review page. Write what is wrong in **What's wrong**; leave it empty if the figure is fine.
Panel names you can refer to: **SOURCE** (OpenStax), **BEFORE** (composed 2026-09-12), **AFTER** (recomposed now).

| # | ch | Figure | Page expected | What's wrong |
|---|---|---|---|---|
| 1 | ch04 | CNX_Chem_04_01_basehyd_img | drawn differently | Fine |
| 2 | ch04 | CNX_Chem_04_01_rxn2 | drawn differently | Product should be "Myndefni", not "Vara" so also "Vörumegin" should be "Myndefnamegin". Layout and fonts are fine. (translation error) |
| 3 | ch04 | CNX_Chem_04_02_HClsoln | drawn differently | Fine |
| 4 | ch04 | CNX_Chem_04_04_GreenChem | drawn differently | Fine |
| 5 | ch04 | CNX_Chem_04_05_combustion | drawn differently | O2 on the far left is OK, all other chemical formulas lack subscript. |
| 6 | ch04 | CNX_Chem_14_03_FishLemon | drawn differently | Fine |
| 7 | ch03 | CNX_Chem_03_01_alsulfatemass_img | same as BEFORE | Meðalatómamassi should be meðalatómmassi (correct in other images). Decimal point not converted to comma. Element translated as þáttur instead of frumefni. Samtals (amu) not split to two lines like source and spills outside cell. |
| 8 | ch03 | CNX_Chem_03_01_aspirin | same as BEFORE | Same as 7 |
| 9 | ch03 | CNX_Chem_03_01_brain-ec0b | same as BEFORE | Outlines of a textbox visible in translated image, not in source. |
| 10 | ch03 | CNX_Chem_03_01_chloroform | same as BEFORE | Same as 7 and 8 with a new translation for atomic mass (sætismassi) |
| 11 | ch03 | CNX_Chem_03_01_exocytosis-88f6 | same as BEFORE | Not visible on page |
| 12 | ch03 | CNX_Chem_03_01_glycinemass_img | same as BEFORE | Element translated as þáttur, instead of frumefni. Decimal points, not comma |
| 13 | ch03 | CNX_Chem_03_01_saltMass | same as BEFORE | Meðalatómmassi (correct). Decimal points, not comma. |
| 14 | ch03 | CNX_Chem_03_02_argon_img-9025 | same as BEFORE | Middle text element is three lines in translation vs two in source so it overlaps the arrow between boxes. |
| 15 | ch03 | CNX_Chem_03_02_copperMoles_img-a962 | same as BEFORE | Same as 14, additional line in translation results in overlap. Also, mól-1 lacks superscript (-1) |
| 16 | ch03 | CNX_Chem_03_02_glycine_img-7c96 | same as BEFORE | Additional line/overlap and missing subscript in chemical formulas. |
| 17 | ch03 | CNX_Chem_03_02_potassium_img-f1d1 | same as BEFORE | Additional line/overlap |
| 18 | ch03 | CNX_Chem_03_02_sacch_img-3278 | same as BEFORE | Same as 16. Also, source has 3 lines in box 1, translation crams into 2 lines and extends outside box. |
| 19 | ch03 | CNX_Chem_03_02_vitC_img-e537 | same as BEFORE | Same as 17, also text overlaps frame in box 2. |
| 20 | ch03 | CNX_Chem_03_03_empform | same as BEFORE | Boxes on far left (top and bottom) have two lines in source, one in translation and text extends outside. Same with last box. Line break in next to last box leaves text outside box on first line. |
| 21 | ch03 | CNX_Chem_03_05_Example2_img | same as BEFORE | Extra lines in translation leaves overlap of arrow shapes and no/incorrect linebreaks in boxes 2 and 3 lead to overlap |
| 22 | ch04 | CNX_Chem_04_01_rxn3 | same as BEFORE | Fine |
| 23 | ch04 | CNX_Chem_04_03_etheneBr_img | same as BEFORE | Decimal point correctly changed to comma. Unnecessary linebreak in bottom text (með umframmagni af Br2) and missing subscript in Br2. |
| 24 | ch04 | CNX_Chem_04_03_ethene_img | same as BEFORE | First line indented, second could be centered to avoid linebreak. Decimal point correctly converted to comma, but H2O missing subscript. |
| 25 | ch04 | CNX_Chem_04_03_flowchart | same as BEFORE | Rotation of text perfect. Þéttleiki should be eðlismassi. Fewer linebreaks in translated image leading to overflow in some boxes. |
| 26 | ch04 | CNX_Chem_04_03_map2_img | same as BEFORE | Missing subscript in Mg(OH)2 |
| 27 | ch04 | CNX_Chem_04_03_map3_img | same as BEFORE | Missing subscripts in formulas. |
| 28 | ch04 | CNX_Chem_04_03_moleratio1_img | same as BEFORE | Same as 27 |
| 29 | ch04 | CNX_Chem_04_03_moleratio2_img | same as BEFORE | Same as 27 and Efnajöfnustuðull overlaps box to the right |
| 30 | ch04 | CNX_Chem_04_04_limiting | same as BEFORE | Missing subscript in formulas and "Eftir viðbrögð" should be "Eftir hvarf" |
| 31 | ch04 | CNX_Chem_04_04_sandwich | same as BEFORE | Unnecessary linebreaks, and Provided with: should be "Við fáum:", not "Fylgir með:" |
| 32 | ch04 | CNX_Chem_04_05_combmap_img | same as BEFORE | Missing subscript, Prósentusamsetning in tiny font size, much overflow in boxes. |
| 33 | ch04 | CNX_Chem_04_05_map7_img | same as BEFORE | Fine |
| 34 | ch04 | CNX_Chem_04_05_map8_img | same as BEFORE | Missing subscript and overflow in boxes. |

## General notes

Sending tiny fragments of text for translation seems to strip the MT-engine of context and result in guesswork and wrong translations in places. Also, in the schematics (xxx_mapx_img) there are massive overflow problems with boxes, text should be left aligned but centered in boxes but has constant indent and schematics also are missing subscript for formulas.

