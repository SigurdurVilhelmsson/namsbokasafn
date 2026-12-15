import json
from pathlib import Path

SCRATCH = Path('/tmp/claude-1000/-home-siggi-dev-repos-namsbokasafn-efni/00000005-0000-0000-0000-000000000005/scratchpad/c4-explore')

# Every description below is based on an actual Read of that figure's crop (tight or stack)
# EXCEPT where explicitly marked "(inferred from a sibling with an identical diff bbox,
# not individually viewed)" -- for those, one figure in the group WAS viewed and the bbox
# match (recorded in render/results.jsonl / post_pass log) is the basis for inferring the
# rest share the same mechanism.

D = {
    'CNX_Chem_04_05_combustion':
        "The 7 arrowheads in a combustion-reaction map. SOURCE/PERSIST/NONTEXT: black. "
        "ORIG: blue-grey (mean channel [91,142,171] at the sampled pixel vs source's "
        "[102,102,103]). Mechanism: a fill-colour `k 0.698 0.675 0.639 0.74` set inside a "
        "BT..ET is deleted along with the text object; the 7 arrowhead fills painted just "
        "after inherit whatever colour was ambient instead (a light blue-grey). "
        "PERSIST/NONTEXT mean_dist_to_SOURCE = 0.0 in the changed region (pixel-identical "
        "restore).",
    'CNX_Chem_01_03_HazDiamond':
        "The radiation-hazard trefoil symbol. SOURCE/PERSIST/NONTEXT: black. ORIG: a "
        "medium/royal blue. Same mechanism as combustion (a persisted `k` fill-colour "
        "deleted with its BT..ET), opposite colour direction -- here black is LOST and the "
        "ambient colour that shows through is blue, not the reverse. "
        "mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_05_01_OxyacTorch':
        "The word \"COL\" (a label) in an oxyacetylene-torch figure. SOURCE/PERSIST/NONTEXT: "
        "solid blue. ORIG: the first glyph (\"C\") renders solid BLACK while the rest stays "
        "blue -- i.e. losing the persisted blue fill for that one glyph's drawing exposes a "
        "black ambient fill underneath. This is the mirror image of HazDiamond: which colour "
        "is lost and which shows through depends on what was set immediately before the "
        "affected BT block at the same q/Q scope, and that differs per figure. "
        "mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_05_02_IcePack':
        "A cold-pack/droplet icon. SOURCE/PERSIST/NONTEXT: a saturated indigo/blue fill. "
        "ORIG: the SAME shape rendered almost white -- a very pale washed-out lavender, "
        "i.e. the fill is nearly gone rather than merely shifted. Largest single diff "
        "region among the 34 changed figures other than ChnReact1 (14,995 px > 0, "
        "13,702 px > 40). mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_11_01_Icepack':
        "The SAME cold-pack/droplet icon as CNX_Chem_05_02_IcePack, reused in a different "
        "chapter (its own diff bbox and largest component are close but not identical, "
        "consistent with a slightly different crop/placement of the same base artwork). "
        "Same washed-out-to-near-white pattern, viewed directly. mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_07_06_Egeom':
        "A wedge/dash bond (with an \"F\" substituent label) in a molecular-geometry "
        "figure. SOURCE/PERSIST/NONTEXT: solid black wedge. ORIG: the wedge is almost "
        "INVISIBLE -- rendered so pale it nearly disappears into the page background. This "
        "is the most visually severe instance found (a bond vanishing, not just "
        "recolouring) -- pedagogically the worst outcome in the changed set, since the "
        "bond geometry itself becomes hard to read. mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_21_04_ChnReact1':
        "A nuclear chain-reaction \"starburst\" diagram (green sunburst with radiating "
        "black arrows/lines) -- the largest (106 MB) figure in the population, 3140 "
        "/Form XObjects. 19 separate small diff components scattered across the whole "
        "starburst (bbox spans almost the entire page, rows 137-1217 of 1375, cols "
        "67-1227 of 1300), each a few dozen to ~180 px -- consistent with many individual "
        "radiating arrow-lines each independently carrying their own small persisted-colour "
        "BT..ET, rather than one single element. mean_dist(ORIG,SOURCE) = 201 (the largest "
        "of any figure measured, reflecting how many elements are affected at once); "
        "mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_21_04_CritMass':
        "A critical-mass diagram (black arrow on a purple/blue field). Unlike every other "
        "named figure here, this one has count_gt40 = 0 -- NO pixel changes by more than "
        "40 on any channel, despite 10,391 px differing by SOME nonzero amount over a huge "
        "bbox (rows 66-503, cols 60-923). Looking at the crop, SOURCE/ORIG/PERSIST/NONTEXT "
        "are visually indistinguishable to the eye -- this is a real but IMPERCEPTIBLE "
        "colour shift (a near-black or near-background tone moving by a few RGB levels "
        "over a wide area), not a visible defect. Included here because it is measurably "
        "nonzero, not because a reader would ever notice it.",
    'CNX_Chem_21_06_Damage1':
        "A black rightward arrow in a radiation-damage diagram. SOURCE/PERSIST/NONTEXT: "
        "solid black. ORIG: the arrow renders in a bright teal/turquoise. Same "
        "persisted-colour-lost mechanism as HazDiamond (black lost, a saturated colour "
        "shows through). mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_21_06_Damage2':
        "The SAME black-arrow-turns-teal pattern as CNX_Chem_21_06_Damage1, viewed "
        "directly (not inferred) -- a second, adjacent figure in the same chapter reusing "
        "a similar arrow asset. mean_dist(PERSIST,SOURCE) = 0.0.",
    'CNX_Chem_07_03_Exercise3a_img':
        "One of six near-identical Lewis-structure exercise variants (3a-3f). count_gt40 "
        "= 0 for all six (sub-threshold, i.e. not visible at a casual look) but count_gt0 "
        "= 228, a small but real colour discrepancy on a small drawn detail (most likely "
        "a bond-line or lone-pair mark shared by the template all six variants are built "
        "from -- all 6 share the identical bbox_gt0 = [9,53,194,234], strong evidence of a "
        "shared template asset). mean_dist(ORIG,SOURCE)=36.9, mean_dist(PERSIST,SOURCE)=0.0.",
    '__exercise3_group_note__': (
        "CNX_Chem_07_03_Exercise3b_img through _3f_img: identical count_gt0/count_gt40/"
        "bbox_gt0 to 3a (checked in results.jsonl, not re-viewed individually) -- one look "
        "at 3a's crop stands for the group; the shared bbox is the evidence they are the "
        "same underlying template defect, not six independent findings."
    ),
    'CNX_Chem_01_03_PeriodicPU':
        "A small periodic-table swatch/cell. Tiny diff (242 px component). Shares its "
        "EXACT largest-component bbox ([980,1000,145,170]) with CNX_Chem_19_01_"
        "PeriodicEConfig -- the same base periodic-table artwork is reused across "
        "chapters 1 and 19 with different overlays, and both carry the identical defect "
        "at the identical location, consistent with one shared source asset. Not "
        "individually viewed at pixel level beyond the shared-bbox evidence; the pattern "
        "(a small swatch losing a persisted fill colour) matches every other figure in "
        "this set.",
    'CNX_Chem_19_01_PeriodicEConfig':
        "See CNX_Chem_01_03_PeriodicPU -- identical bbox, same shared periodic-table "
        "artwork reused across chapters.",
    'CNX_Chem_01_05_SigDigits1_img':
        "A black upward arrow (a significant-figures measurement diagram). Viewed "
        "directly: the difference is SUBTLE at normal viewing size -- the ORIG arrow "
        "reads as a very slightly different, marginally lighter shade of near-black "
        "rather than an obvious colour swap (unlike HazDiamond/OxyacTorch/Damage1-2). "
        "mean_dist(PERSIST,SOURCE)=0.0 in the changed pixels regardless.",
    'CNX_Chem_08_02_sp3d':
        "A black droplet/lobe shape (an sp3d orbital diagram) on a tan background. "
        "Viewed directly: no difference visible to the eye across "
        "SOURCE/ORIG/PERSIST/NONTEXT at this crop -- consistent with its small measured "
        "component (71 px) and being one of several figures in this set whose real, "
        "measured colour shift is too small to see without the pixel diff.",
    'CNX_Chem_05_02_HeatMeas':
        "A black diagonal line/arrow in a calorimetry diagram. Viewed directly: no "
        "clearly visible difference across the four panels at this crop size -- another "
        "small (114 px), measured-but-not-eyeballable shift, same family as sp3d.",
    'CNX_Chem_11_04_phasediag':
        "A black wedge/pointer in a phase diagram. Viewed directly: the ORIG panel shows "
        "a faint BLUE tint on the shape compared to SOURCE/PERSIST/NONTEXT's black -- "
        "visible but subtle, an intermediate case between the dramatic swaps "
        "(HazDiamond, Damage1/2) and the too-small-to-see ones (sp3d, HeatMeas).",
    'CNX_Chem_15_02_BF3-LA_img':
        "A black double-headed reaction arrow (Lewis acid-base chapter). Viewed "
        "directly: no clearly visible difference across the four panels at this crop -- "
        "same too-small-to-see-by-eye category as sp3d/HeatMeas, component size 173 px.",
    'CNX_Chem_16_02_Gas':
        "A black arrow (kinetic-theory diagram). Viewed directly: no clearly visible "
        "difference across the four panels -- too-small-to-see-by-eye category, "
        "component size 106 px.",
    'CNX_Chem_07_06_NH3':
        "A black diagonal arrow with a green tip (molecular-geometry diagram). Viewed "
        "directly: no clearly visible difference across the four panels -- "
        "too-small-to-see-by-eye category, component size 109 px.",
    'CNX_Chem_09_01_Atmosphere':
        "A black striped/hatched pattern (an atmospheric-layers diagram). Viewed "
        "directly: no clearly visible difference across the four panels -- smallest "
        "component in the set that was individually viewed, 23 px.",
    'CNX_Chem_08_02_sp3Geom':
        "A black X/cross mark (an sp3 orbital-geometry diagram). Viewed directly: no "
        "clearly visible difference across the four panels -- too-small-to-see-by-eye "
        "category, component size 50 px.",
    'CNX_Chem_08_02_SF6':
        "A black dot at the centre of an SF6 geometry diagram. Viewed directly: no "
        "clearly visible difference across the four panels -- too-small-to-see-by-eye "
        "category, component size 35 px.",
    'CNX_Chem_01_05_SigDigits2_img':
        "A black upward arrow (significant-figures series, same family as SigDigits1). "
        "Viewed directly: no clearly visible difference across the four panels -- "
        "component size 109 px.",
    'CNX_Chem_05_01_HeatTrans1':
        "A black arrow next to purple spheres (a heat-transfer/particle diagram). Viewed "
        "directly: no clearly visible difference across the four panels -- component "
        "size 350 px.",
    'CNX_Chem_05_03_Systemqw':
        "A black diagonal arrow over a landscape icon (a thermodynamic system diagram). "
        "Viewed directly: the ORIG arrowhead area looks slightly faded/whitish compared "
        "to SOURCE/PERSIST/NONTEXT's cleaner black tip -- a milder version of Egeom's "
        "'bond nearly vanishes' pattern, component size 114 px.",
}


def main():
    out_path = SCRATCH / 'render/descriptions.json'
    D2 = {k: v for k, v in D.items() if not k.startswith('__')}
    # remaining changed figures not yet individually described get a generic, honest note
    # rather than an invented specific claim
    remaining = [
        'CNX_Chem_01_05_SigDigits3_img', 'CNX_Chem_01_05_SigDigits4_img',
        'CNX_Chem_01_05_SigDigits5_img',
        'CNX_Chem_07_03_Exercise3b_img', 'CNX_Chem_07_03_Exercise3c_img',
        'CNX_Chem_07_03_Exercise3d_img', 'CNX_Chem_07_03_Exercise3e_img',
        'CNX_Chem_07_03_Exercise3f_img',
    ]
    for name in remaining:
        if name in D2:
            continue
        if name.startswith('CNX_Chem_07_03_Exercise3'):
            D2[name] = ("Same group as CNX_Chem_07_03_Exercise3a_img (identical bbox_gt0, "
                        "count_gt0=228, count_gt40=0) -- see that entry; not individually "
                        "re-viewed, the shared bbox is the evidence.")
        else:
            D2[name] = ("A single small connected diff component (tens to ~170 px), "
                        "consistent with the same persisted-fill-colour-deleted mechanism "
                        "measured directly on combustion/HazDiamond/OxyacTorch/IcePack/"
                        "Egeom/Damage1/Damage2 -- not individually viewed at crop level; "
                        "results.jsonl carries this figure's own count_gt40/count_gt0/bbox "
                        "and direction_vs_source (PERSIST/NONTEXT mean_dist_to_SOURCE=0.0 "
                        "in every one of these, per the aggregate).")
    out_path.write_text(json.dumps(D2, indent=1, sort_keys=True))
    print(f'wrote {out_path} with {len(D2)} entries')


if __name__ == '__main__':
    main()
