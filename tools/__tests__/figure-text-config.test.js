import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import {
  FIGURE_TEXT_CONFIG,
  loadFigureTextConfig,
  retiredFigureNames,
  loadRetiredFigures,
  normkey,
  COMPOSER_PIXEL_TABLES,
  composerTablesFingerprint,
} from '../lib/figure-text-config.js';

const { COMPOSER_VERSION, sidecarPath } = createRequire(import.meta.url)(
  '../lib/figure-text-sidecar.cjs'
);
const BOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'books');
/** Does any book carry a COMMITTED sidecar for this basename? (the fingerprint's scope, G6) */
const committedSidecar = (b) =>
  fs.readdirSync(BOOKS).some((book) => fs.existsSync(sidecarPath(path.join(BOOKS, book), b)));

describe('figure-text-config (§C140 ㊵)', () => {
  it('points at the committed figure config', () => {
    expect(
      FIGURE_TEXT_CONFIG.endsWith(
        path.join('experiments', 'figure-text-translation', 'figure-text.config.json')
      )
    ).toBe(true);
    expect(Array.isArray(loadFigureTextConfig().editionPrecedence)).toBe(true);
  });

  it("the committed config carries its policy tables as plain objects (keptCopies, heldBlockValues: §C140 ㊾; anchorExclusions: §C140 '6' R-20; artworkEdits: §C140 '6' R-15a)", () => {
    const cfg = loadFigureTextConfig();
    for (const key of [
      'retiredFigures',
      'keptCopies',
      'artworkPins',
      'heldBlockValues',
      'anchorExclusions',
      'artworkEdits',
      'sourceAlignedBoxes',
      'maskSupersample',
      'labelPlacements',
    ]) {
      const t = cfg[key];
      expect(t !== null && typeof t === 'object' && !Array.isArray(t), key).toBe(true);
    }
  });

  // §C140 ㊾ D5(a) — the doc string is where a later operator learns what a held value is and how
  // a change to one reaches readers. It must cite where values come from, and it must name the ONE
  // sanctioned route for a sidecar figure (the next COMPOSER_VERSION bump) without prescribing any
  // other: the register and the step-2 spec say never --force, and any other route needs a ruling.
  it('documents heldBlockValues: the value sheet, the COMPOSER_VERSION route, and no --force recipe', () => {
    const doc = loadFigureTextConfig()._heldBlockValues;
    expect(typeof doc).toBe('string');
    expect(doc).toContain('docs/handoffs/2026-10-03-step2-value-sheet.md');
    expect(doc).toContain('₀₁₂₃₄₅₆₇₈₉₊₋⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻');
    expect(doc).toMatch(/next COMPOSER_VERSION bump/);
    expect(doc).toMatch(/\[USER\] ruling/);
    expect(doc).not.toMatch(/--force/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
  });

  // §C140 '6' M7 — a box that also holds another block's source line is a SHARED box, which
  // figcontainers lays out on the cell path (cls 'cell', why '+shared'), so heldplan's box-multiline
  // guard refuses a multi-line value only in an UNSHARED box. The operator-facing contract must say
  // so, or an operator concludes a value that compose plans and draws can never be applied.
  it('documents heldBlockValues: box-multiline refuses only an unshared box (M7)', () => {
    const doc = loadFigureTextConfig()._heldBlockValues;
    expect(doc).toMatch(/a multi-line block in an unshared box \(a shared box, §C140 '6' M7/);
  });

  // §C140 '6' R-20 — the doc string is where a later operator learns what an exclusion does and how a
  // change to one reaches readers: the ruling, M1 only, every block of the key, the same COMPOSER_VERSION
  // route as heldBlockValues, and no --force recipe.
  it('documents anchorExclusions: R-20, M1 only, the COMPOSER_VERSION route, and no --force recipe', () => {
    const doc = loadFigureTextConfig()._anchorExclusions;
    expect(typeof doc).toBe('string');
    expect(doc).toContain('R-20');
    expect(doc).toMatch(/turns off M1 and nothing else, for EVERY block that carries that key/);
    expect(doc).toMatch(/OUTSIDE renderHash and composedVersion/);
    expect(doc).toMatch(/next COMPOSER_VERSION bump/);
    expect(doc).toMatch(/\[USER\] ruling/);
    expect(doc).not.toMatch(/--force/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
  });

  // §C140 '6' R-15a — the doc string is where an operator learns what an artwork edit is: the six ops (four
  // of '6' plus ㉓'s drop-form and outline-text),
  // where they are applied (figure-prepare.py, on the STAGED PDF), the coordinate frame, the same
  // COMPOSER_VERSION route as heldBlockValues, the pin that enforces it, and no --force recipe.
  it('documents artworkEdits: the six ops, figure-prepare.py, PDF page space, the COMPOSER_VERSION route, no --force', () => {
    const doc = loadFigureTextConfig()._artworkEdits;
    expect(typeof doc).toBe('string');
    for (const op of [
      'move-paths',
      'move-edge',
      'move-text',
      'move-line-end',
      'drop-form',
      'outline-text',
    ])
      expect(doc, op).toContain(op);
    expect(doc).toContain('figure-prepare.py');
    expect(doc).toContain('PDF page space');
    expect(doc).toMatch(/next COMPOSER_VERSION bump/);
    expect(doc).toMatch(/\[USER\] ruling/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
    expect(doc).not.toMatch(/--force/);
    expect(doc).not.toMatch(/PROTOTYPE/i);
  });

  // §C140 '6' R-5c2 — the doc string is where an operator learns what the table does: the ruling and its
  // record, every box of the figure (lone and shared), the source's alignment, the refusal of an entry that
  // reaches no box, the COMPOSER_VERSION route, the pin, and no --force recipe.
  it('documents sourceAlignedBoxes: R-5c2, every box, the inert refusal, the COMPOSER_VERSION route, no --force', () => {
    const doc = loadFigureTextConfig()._sourceAlignedBoxes;
    expect(typeof doc).toBe('string');
    expect(doc).toContain('R-5c2');
    expect(doc).toContain('docs/decisions/2026-10-07-hazdiamond-keeps-source-box-alignment.md');
    expect(doc).toMatch(/EVERY schematic box of that figure/);
    expect(doc).toMatch(/reaches no box is refused/);
    expect(doc).toMatch(/OUTSIDE renderHash and composedVersion/);
    expect(doc).toMatch(/next COMPOSER_VERSION bump/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
    expect(doc).not.toMatch(/--force/);
  });

  // §C140 B3 — the doc string says what an entry does and where the decision about it lives: [USER]'s
  // ruling B3c in the campaign register. It carries no status (status lives in the register only), the
  // composer-version matter and its pin, and no --force recipe.
  it('documents maskSupersample: the redraw, B3c in the register, no status, the pin, no --force', () => {
    const doc = loadFigureTextConfig()._maskSupersample;
    expect(typeof doc).toBe('string');
    expect(doc).toMatch(/\{basename: \{"factor": <int>, "reason": "<ruling citation>"\}\}/);
    expect(doc).toMatch(/soft-mask images pdftocairo GENERATES/);
    expect(doc).toMatch(/every other element of its artwork\.svg byte-identical/);
    expect(doc).toContain("[USER]'s ruling B3c");
    expect(doc).toContain('docs/plans/2026-07-21-post-item17-followup-campaign.md');
    expect(doc).toMatch(/OUTSIDE renderHash and composedVersion/);
    expect(doc).toMatch(/COMPOSER_VERSION matter/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
    expect(doc).not.toMatch(/\bopen|pending|\bruled\b/i);
    expect(doc).not.toMatch(/--force/);
  });

  // figure register ㉓ — the doc string says what an entry does, whose ruling put it there, what is refused, and the
  // route: the pin, the version matter, no status and no --force recipe.
  it('documents labelPlacements: line for line, the ruling, the refusals, the pin, no status, no --force', () => {
    const doc = loadFigureTextConfig()._labelPlacements;
    expect(typeof doc).toBe('string');
    expect(doc).toMatch(/\{basename: \{blockKey: \{align, reason/);
    expect(doc).toMatch(/LINE FOR LINE/);
    expect(doc).toContain('[USER] 2026-12-12');
    expect(doc).toContain('docs/plans/2026-07-21-post-item17-followup-campaign.md');
    expect(doc).toMatch(/refuses the figure/);
    expect(doc).toMatch(/OUTSIDE renderHash and composedVersion/);
    expect(doc).toMatch(/COMPOSER_VERSION matter/);
    expect(doc).toMatch(/COMPOSER_TABLES_PIN/);
    expect(doc).not.toMatch(/\bopen|pending/i);
    expect(doc).not.toMatch(/--force/);
  });

  // §C140 '6' G6 — THE PIXEL-TABLE PIN. heldBlockValues, artworkEdits, anchorExclusions,
  // sourceAlignedBoxes (R-5c2), maskSupersample (§C140 B3), labelPlacements (figure register ㉓) and artworkPins change a
  // figure's composed pixels while sitting OUTSIDE renderHash and composedVersion, so nothing marks a
  // figure stale when one of them changes. Their documented route for a figure WITH a sidecar is the
  // next COMPOSER_VERSION bump; this pin is what makes a change that skips that route go red. It
  // fingerprints only entries whose figure has a COMMITTED sidecar: a textless figure is recomposed on
  // every --stale run, so its entry legitimately changes without a bump.
  //
  // ▶ A RED HERE HAS EXACTLY TWO LEGAL RESPONSES:
  //   1. bump COMPOSER_VERSION (tools/lib/figure-text-sidecar.cjs) and add the new version's entry
  //      below, in the bump commit; or
  //   2. re-pin the SAME version, only when the change cannot alter a sidecar figure's composed pixels:
  //      an entry removed because its figure entered keptCopies or retiredFigures, an empty table
  //      added, or a figure newly bought (it is composed fresh with the current tables). Say which in
  //      the commit message; the diff of this table is what a reviewer reads.
  const COMPOSER_TABLES_PIN = {
    // '5' (§C140 '6' PR-A, G6): the tables as COMPOSER_VERSION '5' composes them; artworkEdits and
    // anchorExclusions are empty ('44136fa355b3678a' is the digest of {}).
    // sourceAlignedBoxes (R-5c2) re-pinned here as an EMPTY table added — a legal re-pin (response 2).
    5: {
      heldBlockValues: '8217bf1ea07a317c',
      artworkEdits: '44136fa355b3678a',
      anchorExclusions: '44136fa355b3678a',
      sourceAlignedBoxes: '44136fa355b3678a',
    },
    // '6' (§C140 '6' PR-B): the bump that carries the filled tables — FoodLabel's two bullets
    // (heldBlockValues), FoodLabel's R-15a/R-15a2/R-15g2, HazDiamond's R-5c2 and Nitrogen's
    // [USER] 2026-10-08 move-up artworkEdits, PentIso's R-20 anchorExclusions and HazDiamond's
    // R-5c2 sourceAlignedBoxes. Nitrogen's entry was added to THIS bump's own table before '6'
    // merged or composed anything for real (PR-B step 7 not yet run) — response 1, not a re-pin of
    // a version already in use.
    // maskSupersample (§C140 B3) re-pinned here as an EMPTY table added — a legal re-pin (response 2),
    // as sourceAlignedBoxes was under '5'. Which figures may carry an entry, and by which route, is
    // [USER]'s ruling B3c (the campaign register's 2026-12-10 ⏭ entry for B1 to B3).
    // 🔴 THEN RE-PINNED UNDER '6' OUTSIDE BOTH RESPONSES ABOVE, BY [USER]'S WRITTEN EXCEPTION — B3c,
    // 2026-12-10, "two files by written exception": maskSupersample entries for
    // CNX_Chem_01_01_Electrolys and CNX_Chem_18_05_Electrolys (factor 4). The two figures, and only
    // they, are recomposed by name, one chapter at a time (`node tools/figure-run.js --book efnafraedi-2e
    // --chapter 1 --figure CNX_Chem_01_01_Electrolys --stale --force`, then the same for chapter 18 and
    // CNX_Chem_18_05_Electrolys; --stale refuses to buy, and --force must always name --figure),
    // and COMPOSER_VERSION stays '6'. This is not a precedent for response 2: the documented route
    // (a '7' bump that recomposes every figure) is [USER]'s to schedule after the sync. To undo it:
    // remove the two entries, pin '44136fa355b3678a' again, recompose the two by name and re-render
    // chapters 1 and 18.
    // labelPlacements (㉓) re-pinned here as an EMPTY table added — response 2.
    // 🔴 THEN RE-PINNED AGAIN OUTSIDE BOTH RESPONSES, ON [USER]'S DISPLAY-CASE RULINGS OF 2026-12-12 (the
    // campaign register's entry of that date): labelPlacements is filled, and artworkEdits gains
    // CNX_Chem_21_06_IonRadSpec (drop-form) and CNX_Chem_10_05_Carbon (outline-text). For all but six of
    // these figures the ruling page said that the fix is, or may need, work on the drawing tool and a new
    // drawing of that picture, and [USER] ruled "fix". The six (01_04_Volume, 06_03_Electrnin,
    // 12_07_CatReCoDig, 18_11_Exercise4d_img, 21_03_CarbonDate, 21_06_Exposure1) were ruled for their words
    // only: the entry makes the ruled words fit, and the PR names them for [USER]. Only figures of those
    // rulings are recomposed, by name, and COMPOSER_VERSION stays '6': no other figure's picture changes. This is not a
    // precedent for response 2 either. To undo it: remove the labelPlacements entries and the two
    // artworkEdits entries, pin '44136fa355b3678a' and '135dc01f4251b654' again, and recompose those
    // figures by name.
    // artworkPins joined the list in the same branch, with four entries. The two ICETable pins came with
    // their figures' first sidecars. CNX_Chem_02_03_MassSpec's and CNX_Chem_06_02_Hlevels' are part of the
    // same rulings: both figures were recomposed by name from the file the pin names. To undo those:
    // remove the two pins, pin the digest of the two that are left, and recompose the two by name.
    // 🔴 AND ONCE MORE THE SAME WAY, THE SAME DAY: [USER] ruled "fix" on five pictures the eye check had
    // reported (the register's entry of that date quotes the ruling). labelPlacements gains
    // CNX_Chem_04_03_moleratio2_img, CNX_Chem_10_07_XRyDiff2 and CNX_Chem_21_01_BindEnergy, artworkEdits
    // CNX_Chem_21_01_BindEnergy, and artworkPins CNX_Chem_04_03_moleratio2_img. The other two of the five,
    // CNX_Chem_11_04_LabDistill and CNX_Chem_18_02_DownsCell, needed only a line break in their label file.
    // The five were recomposed by name and COMPOSER_VERSION stays '6'. To undo it: remove those entries;
    // pin 'ff90c8f7d0ef336c', 'cfff0d7ac05b416b' and '2ca6c33969bdeb98' again; take the line breaks out of
    // the three label files that have one, and set each file's renderHash with computeRenderHash, since a
    // redraw only copies that hash; commit that, name the commit in RULING_COMMITS
    // (tools/lib/figure-sidecar-rulings.js) and run tools/figure-sidecar-rulings.js --write; recompose the
    // five by name; and re-render chapters 4, 10, 11, 18 and 21.
    // 🔴 AND ONCE MORE, 2026-12-15: [USER] ruled "fix" on a fault found after those rulings, in
    // CNX_Chem_18_02_DownsCell, where the pointer line ran through „Inntak“ (the register's entry of that
    // date quotes the ruling). labelPlacements gains that figure's "Inlet for|NaCl", drawn above the line.
    // Only that figure is recomposed, by name (`node tools/figure-run.js --book efnafraedi-2e --chapter 18
    // --figure CNX_Chem_18_02_DownsCell --stale --force`), and COMPOSER_VERSION stays '6'. Not a precedent
    // for response 2. To undo it: remove the entry, pin 'c94b7fe55f37ab2c' again, recompose the figure by
    // name and re-render chapter 18.
    6: {
      heldBlockValues: '17769c441323814e',
      artworkEdits: 'b9b4742c27b1f66f',
      anchorExclusions: 'f1a929f8f6199a57',
      sourceAlignedBoxes: '2ca51092578564eb',
      maskSupersample: '0a692c3f118ad2e5',
      labelPlacements: 'af640d246226f0cb',
      artworkPins: 'cc970e4b6dc42e23',
    },
  };

  it('COMPOSER_PIXEL_TABLES names the seven pixel tables', () => {
    expect(COMPOSER_PIXEL_TABLES).toEqual([
      'heldBlockValues',
      'artworkEdits',
      'anchorExclusions',
      'sourceAlignedBoxes',
      'maskSupersample',
      'labelPlacements',
      'artworkPins',
    ]);
  });

  it('PIN: the committed pixel tables are the ones pinned for this COMPOSER_VERSION', () => {
    const pin = COMPOSER_TABLES_PIN[COMPOSER_VERSION];
    expect(pin, `add the '${COMPOSER_VERSION}' pin in the bump commit`).toBeDefined();
    const fp = composerTablesFingerprint(loadFigureTextConfig(), { hasSidecar: committedSidecar });
    for (const t of COMPOSER_PIXEL_TABLES) {
      expect(
        fp.tables[t],
        `${t} changed under COMPOSER_VERSION '${COMPOSER_VERSION}' — bump it, or re-pin only for a change that cannot alter a sidecar figure's pixels (see above)`
      ).toBe(pin[t]);
    }
  });

  it('NON-VACUITY: the scope holds the held figures WITH a sidecar and leaves out the textless ones', () => {
    const cfg = loadFigureTextConfig();
    const fp = composerTablesFingerprint(cfg, { hasSidecar: committedSidecar });
    const held = Object.keys(cfg.heldBlockValues).sort();
    expect(fp.scoped.heldBlockValues.length).toBeGreaterThan(0);
    expect(fp.scoped.heldBlockValues.length).toBeLessThan(held.length);
    expect(fp.scoped.heldBlockValues).toEqual(held.filter(committedSidecar));
  });

  describe('composerTablesFingerprint — controls', () => {
    const base = () => structuredClone(loadFigureTextConfig());
    const fpOf = (cfg) => composerTablesFingerprint(cfg, { hasSidecar: committedSidecar });
    const cfg0 = base();
    const held = Object.keys(cfg0.heldBlockValues);
    const withSidecar = held.find(committedSidecar);
    const textless = held.find((b) => !committedSidecar(b));
    // Lazily: computed at collection time, a missing helper would fail the whole file, not these cases.
    const fp0 = () => fpOf(cfg0);

    it('PRECONDITION: the committed table has a held figure with a sidecar and one without', () => {
      expect(withSidecar).toBeDefined();
      expect(textless).toBeDefined();
      expect(fp0().digest).toMatch(/^[0-9a-f]{16}$/);
    });

    it.each([
      [
        'heldBlockValues: a sidecar figure’s value',
        'heldBlockValues',
        (c) => {
          const e = c.heldBlockValues[withSidecar];
          e[Object.keys(e)[0]] += ' QZX';
        },
      ],
      [
        'artworkEdits: an entry for a sidecar figure',
        'artworkEdits',
        (c) => {
          c.artworkEdits = { [withSidecar]: [{ op: 'move-paths', dx: 1, select: [] }] };
        },
      ],
      [
        'anchorExclusions: an entry for a sidecar figure',
        'anchorExclusions',
        (c) => {
          c.anchorExclusions = { [withSidecar]: { 'a|b': 'QZX reason' } };
        },
      ],
      [
        'sourceAlignedBoxes: an entry for a sidecar figure',
        'sourceAlignedBoxes',
        (c) => {
          c.sourceAlignedBoxes = { [withSidecar]: 'QZX reason' };
        },
      ],
      [
        'maskSupersample: an entry for a sidecar figure',
        'maskSupersample',
        (c) => {
          c.maskSupersample = { [withSidecar]: { factor: 4, reason: 'QZX reason' } };
        },
      ],
      [
        'labelPlacements: an entry for a sidecar figure',
        'labelPlacements',
        (c) => {
          c.labelPlacements = { [withSidecar]: { 'a|b': { align: 'left', reason: 'QZX' } } };
        },
      ],
      [
        'artworkPins: a pin taken away from a sidecar figure',
        'artworkPins',
        (c) => {
          delete c.artworkPins.CNX_Chem_02_03_MassSpec;
        },
      ],
    ])('a change in %s moves the digest and names its table', (_label, table, mutate) => {
      const c = base();
      mutate(c);
      const fp = fpOf(c);
      const f0 = fp0();
      expect(fp.digest).not.toBe(f0.digest);
      expect(COMPOSER_PIXEL_TABLES.filter((t) => fp.tables[t] !== f0.tables[t])).toEqual([table]);
    });

    it.each([
      [
        'a textless figure’s held value (recomposed on every --stale run)',
        (c) => {
          const e = c.heldBlockValues[textless];
          e[Object.keys(e)[0]] += ' QZX';
        },
      ],
      [
        'retiredFigures',
        (c) => {
          c.retiredFigures.CNX_QZX = 'x';
        },
      ],
      [
        '_README',
        (c) => {
          c._README += ' QZX';
        },
      ],
      [
        '_heldBlockValues',
        (c) => {
          c._heldBlockValues += ' QZX';
        },
      ],
      [
        '_artworkEdits',
        (c) => {
          c._artworkEdits += ' QZX';
        },
      ],
      [
        'the JSON key order of a table and of an entry',
        (c) => {
          c.heldBlockValues = Object.fromEntries(
            Object.entries(c.heldBlockValues)
              .reverse()
              .map(([k, v]) => [k, Object.fromEntries(Object.entries(v).reverse())])
          );
        },
      ],
    ])('CONTROL: %s does not move the digest', (_label, mutate) => {
      const c = base();
      mutate(c);
      expect(fpOf(c)).toEqual(fp0());
    });

    // Against `{}`, not against the committed config: this compared with fp0() while the committed
    // artworkEdits was empty, and went red the day PR-B filled it although absent-is-{} still held.
    it.each(COMPOSER_PIXEL_TABLES)('CONTROL: an absent %s table fingerprints as {}', (table) => {
      const absent = base();
      delete absent[table];
      const empty = base();
      empty[table] = {};
      expect(fpOf(absent)).toEqual(fpOf(empty));
    });

    it('refuses to run without a hasSidecar predicate (the scope is not optional)', () => {
      expect(() => composerTablesFingerprint(cfg0)).toThrow(/hasSidecar/);
    });
  });

  it('reads the EXACT keys of retiredFigures', () => {
    const cfg = { retiredFigures: { CNX_A: 'r', cnx_b: 'r' } };
    expect([...retiredFigureNames(cfg)]).toEqual(['CNX_A', 'cnx_b']);
  });

  it('treats an absent table as empty', () => {
    expect(retiredFigureNames({}).size).toBe(0);
  });

  it.each([[null], [[]], ['CNX_A'], [5]])(
    'refuses a retiredFigures that is not an object: %j',
    (bad) => {
      expect(() => retiredFigureNames({ retiredFigures: bad })).toThrow(
        /retiredFigures must be an object/
      );
    }
  );

  it('loads the table from a given config path', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figcfg-'));
    try {
      const file = path.join(dir, 'figure-text.config.json');
      fs.writeFileSync(file, JSON.stringify({ retiredFigures: { CNX_Z: 'a reason' } }));
      expect([...loadRetiredFigures(file)]).toEqual(['CNX_Z']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // 🔴 THE SAME LITERAL TABLE AS experiments/figure-text-translation/test_sources.py. Two
  // implementations of one fold — sources._normkey and normkey here — are kept in agreement by
  // pinning both to it. Change both or neither.
  it.each([
    ['CNX_Chem_12_07_Cat Convert', 'cnxchem1207catconvert'],
    ['CNX_Chem_21_03_RadioDecay-e619', 'cnxchem2103radiodecaye619'],
    ['Figure 14_03_ICETable2_img', 'figure1403icetable2img'],
    ['CNX_Chem_08_02_sp3d_img', 'cnxchem0802sp3dimg'],
    ['Ö_Ð-þ²', 'öðþ²'],
  ])('normkey(%j) is %j, as sources._normkey', (input, want) => {
    expect(normkey(input)).toBe(want);
  });
});
