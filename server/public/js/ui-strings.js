/**
 * UI String Constants — all user-facing Icelandic text in one place.
 *
 * Loaded via <script> before editor JS files.
 * Usage: UI.save.allSaved, UI.confirm.discardChanges(), etc.
 *
 * For parameterized messages, use functions:
 *   UI.confirm.draftRecovery(5) → 'Fundust 5 óvistuð drög frá síðustu lotu. Endurheimta? (…)'
 */

// "í kafla" (dative singular) for a count of 1, "í köflum" (dative plural) otherwise.
const inChapters = (n) => (n === 1 ? 'í kafla' : 'í köflum');
// Design two, IR-16 (approved by [USER] 2026-12-18): the chapters "Beita víðar" would write in, named in its question.
// Numbered chapters in order, then the appendices (chapter -1) as the pages name them; '' when none is known. The forms
// for one chapter, three or more and the appendices are Claude's, logged for [USER] (register, ⏭ 2026-12-18, night).
const propagationChapterNote = (chapters) => {
  const known = [...new Set((Array.isArray(chapters) ? chapters : []).filter(Number.isInteger))];
  const numbered = known.filter((c) => c > 0).sort((a, b) => a - b);
  const parts = [];
  if (numbered.length) {
    const last = numbered[numbered.length - 1];
    const list =
      numbered.length === 1 ? String(last) : `${numbered.slice(0, -1).join(', ')} og ${last}`;
    parts.push(`${inChapters(numbered.length)} ${list}`);
  }
  if (known.includes(-1)) parts.push('í viðaukum');
  return parts.length ? ` (${parts.join(' og ')})` : '';
};

// "Engir ósnertir bútar eftir — N bút(ur|ar) … bíð(ur|a) staðfestingar." Icelandic number agreement follows
// the LAST digit: 21/31/101 take the singular, 11 takes the plural. Noun and verb are both in the switched
// fragment, so the whole clause agrees together. Shared by the MT and the Fable-unit wording.
const contestedWaiting = (n) =>
  'Engir ósnertir bútar eftir — ' +
  n +
  (n % 10 === 1 && n % 100 !== 11
    ? ' bútur með fyrri breytingu bíður'
    : ' bútar með fyrri breytingu bíða') +
  ' staðfestingar.';

// eslint-disable-next-line no-unused-vars
const UI = {
  // ── Common ──────────────────────────────────────────────────
  common: {
    error: 'Villa',
    errorPrefix: 'Villa: ',
    errorLoading: 'Villa við að hlaða einingu: ',
    errorSaving: 'Villa við að vista: ',
    loading: 'Hleður...',
    loadingModule: 'Hleður einingu...',
    loadingChapter: 'Hleður kafla...',
    selectChapter: 'Veldu kafla...',
    selectOption: 'Veldu...',
    noModulesFound: 'Engar einingar fundust.',
    localStorageFull: 'Geymsla í vafra er full — drög gætu glatast.',
  },

  // ── Save status ─────────────────────────────────────────────
  save: {
    allSaved: 'Allar breytingar vistaðar',
    // The segment editor's status line when no row holds unsaved text. It does not claim a save: the same line
    // shows after a text was discarded (interface audit 2026-11-13, ED-04).
    nothingUnsaved: 'Engar óvistaðar breytingar',
    unsaved: function (count) {
      return count === 1 ? '1 óvistuð breyting' : count + ' óvistaðar breytingar';
    },
    lastSaved: 'Síðast vistað: ',
    saving: 'Vistar...',
    saved: 'Vistað',
    changed: 'Breytt',
    autoSaving: 'Sjálfvirk vistun...',
    conflict: 'Árekstrar!',
    errorIndicator: 'Villa!',
  },

  // ── Confirm/alert dialogs ───────────────────────────────────
  confirm: {
    // Both editors delete the drafts when this is answered Cancel, so it says so (interface audit 2026-11-13,
    // ED-18). The last sentence was read and approved by [USER] on 2026-11-14.
    draftRecovery: function (count) {
      return (
        'Fundust ' +
        count +
        ' óvistuð drög frá síðustu lotu. Endurheimta? (Ef hætt er við er drögunum eytt.)'
      );
    },
    discardChanges: 'Þú átt óvistaðar breytingar. Viltu henda þeim?',
    leaveUnsaved: 'Þú átt óvistaðar breytingar. Viltu yfirgefa?',
    // The segment editor asks this before it leaves a unit with unsaved text in `count` segments: "← Til baka",
    // and another unit opened over this one (interface audit 2026-11-13, ED-01). It says what OK does: the text is
    // thrown away, unlike closing the tab, which keeps a draft. Read and approved by [USER] on 2026-11-14.
    leaveDiscards: function (count) {
      return (
        'Þú átt óvistaðan texta í ' +
        count +
        (count % 10 === 1 && count % 100 !== 11 ? ' bút' : ' bútum') +
        '. Honum verður hent ef þú ferð úr einingunni. Halda áfram?'
      );
    },
    // No longer asked by the segment editor (since the 2026-11-13 interface audit a re-render leaves a row with
    // unsaved text in place). Kept: the server's BASE_MISSING message quotes it for a page loaded before G1.1, and
    // specs name it when they check that it is not asked.
    closePanels: 'Opnum klippispjöldum verður lokað. Viltu halda áfram?',
    unapprove: 'Afturkalla samþykki? Breytingin fer til baka í stöðuna „bíður".',
    // "Merkja sem lokið" (register §C222; [USER]-approved 2026-11-17)
    markDone: 'Merkja þennan hluta sem lokið? Þú getur haldið áfram að breyta honum á eftir.',
    acceptSuggestions: function (count) {
      return 'Samþykkja ' + count + ' tillögur?';
    },
    rejectSuggestions: function (count) {
      return 'Hafna ' + count + ' tillögum?';
    },
    conflictReload:
      'Einingu hefur verið breytt af öðrum notanda.\n' +
      'Endurhlaða til að sjá nýjustu útgáfu?\n\n' +
      '(Óvistaðar breytingar þínar verða geymdar sem drög.)',
    validationBlocked: 'Ekki hægt að vista:\n\n',
    validationRevertHint: '\n\nÝttu á „Endurstilla" til að ná aftur upprunalega textanum.',
    validationWarnings: 'Athugið:\n\n',
    validationContinue: '\n\nViltu halda áfram?',
    bulkValidationBlocked: 'Ekki hægt að vista — vandamál í eftirfarandi bútum:\n\n',
  },

  alert: {
    // "Merkja sem lokið" refusals (register §C222; [USER]-approved 2026-11-17)
    doneUnsaved:
      'Óvistaður texti er í hlutanum. Vistaðu hann eða hentu honum áður en þú merkir hlutann sem lokið.',
    doneNotRecorded: 'Ekki tókst að skrá að hlutanum sé lokið. Reyndu aftur.',
    noUnsavedChanges: 'Engar óvistaðar breytingar.',
    noPendingSuggestions: 'Engar tillögur í bið',
    noAcceptedSuggestions: 'Engar samþykktar tillögur til að samstilla',
    modificationRequired: 'Breyting er nauðsynleg',
    missingModuleId: 'Villa: vantar einingu',
    scanned: function (count) {
      return 'Skannað! ' + count + ' tillögur fundust.';
    },
    syncedEntries: function (count) {
      return count + ' færslur bættar við skrá';
    },
  },

  // ── MT acceptance (Staðfesta vélþýðingu, item 20b) ─────────
  acceptance: {
    // §C307 A5: the word alone on every unit ([USER], 2026-12-22); the tooltip says what a press records.
    acceptButton: 'Staðfesta',
    previewStart: 'Vélþýðing', // the starting text's version in the preview list
    acceptTooltip: 'Staðfesta að vélþýðingin sé rétt eins og hún er (Ctrl+Shift+Enter)',
    chip: 'Staðfest',
    chipTitle: function (by, at) {
      return 'Staðfest af ' + by + (at ? ' · ' + at : '');
    },
    revokeButton: 'Afturkalla staðfestingu',
    revokeConfirm: 'Afturkalla staðfestingu á þessum bút? Hann telst þá óyfirfarinn aftur.',
    conflict:
      'Innihald bútsins hefur breyst eða bútur er með virka breytingu í ferli. Endurhleð...',
    noneLeft: 'Engir óyfirfarnir bútar eftir í einingunni.',
    // IR-04: Ctrl+Shift+Enter with rows left for it, none of which the filters show.
    noneShown: 'Síurnar sýna enga fleiri óyfirfarna búta.',
    // IR-04 (R8): Ctrl+Shift+Enter in an open box holding a new note or category. One text for both label sets.
    noteNotConfirmed:
      'Ekkert var staðfest: flokkur/athugasemd fylgja ekki með staðfestingu, aðeins með breytingu á textanum.\n\nEf textinn er réttur eins og hann er, taktu flokkinn og athugasemdina út og staðfestu svo.',
    // MTA-R3: the keyboard stream deliberately skips rows with edit history, so
    // "none left" must not imply the module is done while accept buttons are
    // still on screen.
    noneLeftContested: function (n) {
      return contestedWaiting(n) + ' Smelltu á „Staðfesta" í þeim röðum.';
    },
    // MTA-R3: a contested row may be attested, but the reason must be ON SCREEN
    // — a title= tooltip is invisible on a keyboard or touch pass, and this is
    // an attestation, not a convenience action.
    contestedRejected: 'Breytingu var hafnað — vélþýðingin stendur óbreytt.',
    contestedSuperseded: 'Fyrri breyting var dregin til baka — vélþýðingin stendur óbreytt.',
    discussBlocked: 'Umræða er opin — leysa þarf úr henni áður en hægt er að staðfesta.',
    // The two notices for an unchanged save that carries a category or note: wording approved by [USER] 2026-12-13,
    // the same in UI.fableLabels below except for the name of the starting text and its button.
    unchangedNothingSaved:
      'Textinn er óbreyttur — engin breyting er vistuð. ' +
      'Flokkur/athugasemd fylgja ekki með staðfestingu, aðeins með breytingu á textanum.\n\n' +
      'Ef vélþýðingin er rétt eins og hún er, taktu flokkinn og athugasemdina út og ' +
      'notaðu svo „Staðfesta".',
    unchangedWithdrawConfirm:
      'Textinn er aftur eins og upprunalega — breytingin í bið verður dregin til baka og ' +
      'flokkur/athugasemd falla niður.\n\n' +
      'Ef hætt er við helst breytingin í bið eins og hún er.\n\nHalda áfram?',
    // §C262 (ruled 2026-11-28): Ctrl+Enter on an unchanged pane accepts nothing; it says so and points at the key
    // that would. Shown only where Ctrl+Shift+Enter would accept the row.
    unchangedCtrlEnterHint:
      'Textinn er óbreyttur — engin breyting er vistuð. ' +
      'Ef vélþýðingin er rétt eins og hún er, ýttu á Ctrl+Shift+Enter til að staðfesta hana.',
  },

  // ── The same labels on a Fable-served unit (chemistry) ─────
  // Wording approved by [USER] 2026-11-25 (option A), recorded in the serving spec's dated note of that day; the
  // two unchanged-text notices were reworded on [USER]'s approval of 2026-12-13 (the spec's dated note of
  // 2026-12-14). The term is the approved source label's "upphafstexti" (masculine: réttur … hann, óbreyttur). The
  // client reads these, and the MT ones above, only through editorLabels() in segment-editor.js.
  fableLabels: {
    acceptButton: 'Staðfesta',
    previewStart: 'Upphafstexti',
    acceptTooltip: 'Staðfesta að upphafstextinn sé réttur eins og hann er (Ctrl+Shift+Enter)',
    contestedRejected: 'Breytingu var hafnað — upphafstextinn stendur óbreyttur.',
    contestedSuperseded: 'Fyrri breyting var dregin til baka — upphafstextinn stendur óbreyttur.',
    noneLeftContested: function (n) {
      return contestedWaiting(n) + ' Smelltu á „Staðfesta" í þeim röðum.';
    },
    unchangedNothingSaved:
      'Textinn er óbreyttur — engin breyting er vistuð. ' +
      'Flokkur/athugasemd fylgja ekki með staðfestingu, aðeins með breytingu á textanum.\n\n' +
      'Ef upphafstextinn er réttur eins og hann er, taktu flokkinn og athugasemdina út og ' +
      'notaðu svo „Staðfesta".',
    unchangedWithdrawConfirm:
      'Textinn er aftur eins og upprunalega — breytingin í bið verður dregin til baka og ' +
      'flokkur/athugasemd falla niður.\n\n' +
      'Ef hætt er við helst breytingin í bið eins og hún er.\n\nHalda áfram?',
    unchangedCtrlEnterHint:
      'Textinn er óbreyttur — engin breyting er vistuð. ' +
      'Ef upphafstextinn er réttur eins og hann er, ýttu á Ctrl+Shift+Enter til að staðfesta hann.',
    revertTooltip: 'Endurstilla bútinn í síðast vistaða útgáfu (eða upphafstextann)',
    sourceTypes:
      'Upphafstexti = vélþýðing yfirfarin af gervigreind · Yfirlesið = mannlegur yfirlestur lokinn · Staðfærð = aðlöguð að Íslandi',
  },

  // ── Refused saves (G1.1, spec §5.6, §5.7, §5.18; index decision 12) ──
  // Wording approved by [USER] 2026-11-04 (index decision 13); draftNotice.refused, changed 2026-11-04, was approved
  // as written in a later answer the same day (index § Answers, "Later answers").
  refusal: {
    textKept: 'Textinn sem þú skrifaðir var geymdur og birtist aftur í bútnum.',
    generic: 'Vistun var hafnað.',
    // An old page cannot show this: the server's own BASE_MISSING message must also ask for F5.
    baseMissing:
      'Vistun var hafnað því síðan er úr eldri útgáfu kerfisins. Textinn sem þú skrifaðir var ' +
      'geymdur. Ýttu á F5 til að endurhlaða síðuna og vistaðu svo aftur.',
  },
  draftNotice: {
    staleBase:
      'Textinn sem þessi drög voru skrifuð við hefur breyst. Röðin sýnir nýja textann; gerðu ' +
      'breytinguna aftur á honum og vistaðu.',
    staleDisplayed:
      'Breytingin sem birtist þegar þú skrifaðir hefur breyst síðan. Berðu textann þinn saman ' +
      'við röðina og vistaðu aftur.',
    // An edit of the row was saved after this page loaded and was never shown on it: from another tab or
    // device, or by another editor (interface audit 2026-11-13, ED-05). Read and approved by [USER] on 2026-11-14.
    unseenEdit:
      'Breyting á þessum bút var vistuð eftir að þú opnaðir síðuna, til dæmis í öðrum flipa. Berðu ' +
      'textann þinn saman við röðina og vistaðu aftur.',
    baseMissing:
      'Vistun var hafnað því hún kom frá eldri útgáfu síðunnar. Berðu textann saman við röðina ' +
      'og vistaðu aftur.',
    duplicateId:
      'Ekki er hægt að vista þennan bút fyrr en lagfæring á tvíteknum auðkennum er komin (sama ' +
      'auðkenni kemur tvisvar fyrir í einingunni). Textinn þinn er geymdur hér og verður ekki sendur.',
    bookNotMinted: 'Ekki er hægt að vista breytingar í þessari bók. Textinn þinn er geymdur hér.',
    // Another editor saved the row first (interface audit 2026-11-13, ED-02). Read and approved by [USER] on
    // 2026-11-14.
    conflict:
      'Annar yfirlesari vistaði breytingu á þessum bút á meðan þú skrifaðir. Berðu textann þinn saman ' +
      'við röðina og vistaðu aftur.',
    // A kept text whose row shows another editor's undecided edit: the row offers no Breyta, and the kept text is
    // not saved over that edit (interface audit 2026-11-13). Read and approved by [USER] on 2026-11-14.
    rowNotYours:
      'Annar yfirlesari á óafgreidda breytingu á þessum bút. Textinn þinn er geymdur hér, en hann verður ' +
      'ekki vistaður fyrr en sú breyting hefur verið afgreidd.',
    noLayer:
      'Engin íslensk útgáfa er til fyrir þessa einingu og því er ekki hægt að vista. Textinn ' +
      'þinn er geymdur hér.',
    // The generic notice: any parked replay with no refusal code of its own, a refusal (a 404, a conflict) or a
    // replay that 5xx answers or network failures left with no retry (decision 28), so it says the save did not go
    // through, not that it was refused.
    refused:
      'Vistun sem beið í biðröð tókst ekki. Textinn þinn er hér; berðu hann saman við röðina og ' +
      'vistaðu aftur.',
    discardKept: 'Henda geymda textanum? Hann glatast þá.',
  },

  // ── Edit status labels ──────────────────────────────────────
  editStatus: {
    pending: 'Bíður',
    approved: 'Samþykkt',
    rejected: 'Hafnað',
    discuss: 'Umræða',
    superseded: 'Leyst úr gildi',
  },

  // ── Edit category labels ────────────────────────────────────
  editCategory: {
    terminology: 'Hugtök',
    accuracy: 'Nákvæmni',
    readability: 'Læsileiki',
    style: 'Stíll',
    omission: 'Úrfelling',
  },
  // §C307 B5: the list in an open row says that the category is optional, and what each one is for.
  editCategoryChoice: {
    name: 'Flokkur breytingar (valkvætt)',
    none: 'Flokkur (valkvætt)',
    hints: {
      terminology: 'fagorð og skilgreiningar',
      accuracy: 'efnislegir gallar eða rangar þýðingar',
      readability: 'málfar og setningaskipan',
      style: 'tónn og orðalag',
      omission: 'vantar efni',
    },
  },

  // ── Module source labels ────────────────────────────────────
  sourceLabels: {
    'mt-output': 'Vélþýðing',
    faithful: 'Ritstýrt — bein þýðing',
    localized: 'Staðfærð — aðlöguð að íslensku samhengi',
    fable: 'Upphafstexti, yfirfarinn af gervigreind',
  },

  // ── Fable meaning flag and comparison (spec of 2026-11-24, §6.10) ──
  fableFlag: {
    line: 'Gervigreindin breytti merkingu þessa bútar. Berðu hann saman við enska textann.',
    button: 'Sýna hvað breyttist',
    heading: 'Fyrir yfirferð gervigreindar → eftir yfirferð',
  },

  // ── Pipeline status ─────────────────────────────────────────
  pipeline: {
    running: 'Í gangi...',
    runningPhase: function (phase) {
      return 'Í gangi (' + phase + ')...';
    },
    completed: 'Lokið',
    failed: 'Mistókst',
    cancelled: 'Hætt við.',
    connectionLost: 'Tenging rofnaði',
    connectionLostDetail: '\nGat ekki náð sambandi við þjón.',
    starting: function (action) {
      return 'Ræsi ' + action + '...\n';
    },
  },

  // ── Apply panel ─────────────────────────────────────────────
  apply: {
    loading: 'Hleður...',
    unapplied: function (count) {
      return count + ' samþykktar breytingar til að vista';
    },
    unappliedCombined: function (edits, acceptances) {
      return edits + ' samþykktar breytingar og ' + acceptances + ' staðfestingar til að vista';
    },
    allApplied: function (total) {
      return 'Allar ' + total + ' samþykktar breytingar vistaðar';
    },
    noApproved: 'Engar samþykktar breytingar',
    // item 20b final-review F2: an accept-only publish has appliedCount === 0,
    // so `applied_acceptances > 0` needs its own message instead of falling
    // through to noApproved.
    acceptancesApplied: function (n) {
      return n + ' staðfestingar vistaðar';
    },
    errorLoading: 'Villa við að sækja stöðu',
    saving: 'Vista...',
    // item 20b final-review F2: accept-only / mixed apply must surface the
    // acceptance count too, not just appliedCount (which is 0 for an
    // accept-only module) — accepted is an optional trailing arg.
    saved: function (count, accepted) {
      return (
        'Vistað (' +
        count +
        ' breytingar' +
        (accepted ? ', ' + accepted + ' staðfestingar' : '') +
        ')'
      );
    },
    saveAndRender: 'Vista + Birta...',
    saveAndRenderProgress: function (count, accepted) {
      return (
        'Vistað (' +
        count +
        (accepted ? ', ' + accepted + ' staðfestingar' : '') +
        '), birting í gangi...'
      );
    },
    saveAndRenderDone: 'Vistað + Birt!',
    saveNoRender: 'Vistað, en birting hófst ekki',
    renderFailed: 'Birting mistókst',
    // Phase-aware failure label so an injection failure isn't mislabelled as a
    // rendering failure (the two phases fail for very different reasons).
    phaseFailed: function (phase) {
      const label = phase === 'inject' ? 'Innsetning' : 'Birting';
      return label + ' mistókst';
    },
    renderPhase: function (phase) {
      return 'Birting (' + phase + ')...';
    },
    renderRunning: 'Birting í gangi...',
    // §C153 (P7): the control beside a failed "Vista + Birta" badge that opens the run's whole output. Wording
    // approved by [USER] as is, 2026-12-06.
    showOutput: 'Sýna úttak',
    hideOutput: 'Fela úttak',
  },

  // ── Edit-again (revise a published segment) ─────────────────
  editAgain: {
    button: 'Breyta aftur',
    tooltip:
      'Þessi þýðing er þegar birt. Breyting býr til nýja útgáfu sem þarf samþykki og „Vista + Birta“ til að birtast — eldri útgáfan helst í sögunni.',
  },

  // ── The open edit box (§C307 B4) ────────────────────────────
  editBox: {
    // `title` is a key only where the page gets it: Ctrl+T opens a browser tab and never reaches us.
    formats: [
      { format: 'bold', label: 'Feitletra', title: 'Ctrl+B' },
      { format: 'italic', label: 'Skáletra', title: 'Ctrl+I' },
      { format: 'term', label: 'Hugtak' },
      { format: 'underline', label: 'Undirstrika' },
      { format: 'sub', label: 'Lækka', sign: 'x<sub>2</sub>', title: 'Niðurskrift' },
      { format: 'sup', label: 'Hækka', sign: 'x<sup>2</sup>', title: 'Uppskrift' },
    ],
    more: 'Meira',
    previewLabel: 'Svona lítur textinn út',
  },

  // ── Edit row (the plain "Breyta") ───────────────────────────
  editRow: {
    tooltip: 'Breyta bútnum (Enter þegar hann er auðkenndur)',
  },

  // ── Segment editor specific ─────────────────────────────────
  // "Yfirlestrar": the units with edits waiting for a decision (interface audit 2026-11-13, ED-08). Read and
  // approved by [USER] on 2026-11-14.
  reviewList: {
    book: 'Bók',
    chapter: 'Kafli',
    section: 'Hluti',
    waiting: 'Bíða',
    oldest: 'Elsta breyting',
    empty: 'Engar breytingar bíða yfirlestrar.',
    today: 'í dag',
    yesterday: 'í gær',
    daysAgo: function (n) {
      return 'fyrir ' + n + ' dögum';
    },
  },

  // §C307 B2: what a row is, said quietly beside its number. '' = no label: a plain paragraph needs none. Every type
  // the extractor writes has an entry (segmentTypeLabels.test.js); a type without one is shown as its code.
  segmentTypes: {
    title: 'Fyrirsögn',
    para: '',
    'para-title': 'Millifyrirsögn',
    'note-title': 'Fyrirsögn ramma',
    'example-title': 'Fyrirsögn sýnidæmis',
    abstract: 'Námsmarkmið, inngangur',
    'abstract-item': 'Námsmarkmið',
    caption: 'Myndatexti',
    alt: 'Lýsing á mynd',
    entry: 'Töflureitur',
    'table-summary': 'Lýsing á töflu',
    item: 'Listaliður',
    problem: 'Dæmi',
    solution: 'Lausn',
    'glossary-term': 'Lykilhugtak',
    'glossary-def': 'Skilgreining',
  },

  // §C307 B7: Heim's button, where the reader was working
  home: {
    continueWork: function (chapterLabel, left) {
      return 'Halda áfram: ' + chapterLabel + ', ' + left + ' eftir';
    },
  },

  segmentEditor: {
    title: 'Þýðingar',
    noEnglish: 'Engin enska',
    // §C307 A1: the unit is open for reading only. An appendix is no chapter ([USER] 2026-12-25).
    readOnly: function (chapter) {
      return (
        'Þú getur lesið þennan ' +
        (Number(chapter) === -1 ? 'hluta' : 'kafla') +
        ' en ekki breytt honum.'
      );
    },
    // The reader's own last "Merkja sem lokið" (register §C222; [USER]-approved 2026-11-17)
    doneTrace: function (when) {
      return 'Merkt sem lokið ' + when;
    },
    // IR-24, on the unit and chapter cards and on Heim: the rows with an edit or a confirmation (design three's wording)
    progress: function (handled, total) {
      return handled + '/' + total + ' bútar afgreiddir';
    },
    // §C307 B1's toolbar (the handoff's wording): the rows without an edit or a confirmation
    remaining: function (left, total) {
      return left + ' af ' + total + ' eftir';
    },
    // The number of filters in force, so a closed menu does not hide that rows are missing
    filterButton: function (inForce) {
      return inForce > 0 ? 'Sía (' + inForce + ')' : 'Sía';
    },
    toolFailed: function (label) {
      return label + ' (villa)';
    },
    toolRunning: function (label) {
      return label + ' (í gangi)';
    },
    // IR-15 (design two, row 8): the row where the editor stopped, by its place in the unit ([USER] 2026-12-19, N5)
    resumeAt: function (place) {
      return 'Halda áfram við bút ' + place;
    },
    filterStatus: 'Staða:',
    filterStatusAll: 'Allir',
    filterStatusUnedited: 'Óbreyttir',
    filterStatusEdited: 'Breytt',
    filterStatusApproved: 'Samþykkt',
    filterStatusRejected: 'Hafnað',
    filterStatusDiscuss: 'Í umræðu',
    reverted: 'Afturkallað',
    revertButton: 'Endurstilla',
    revertTooltip: 'Endurstilla bútinn í síðast vistaða útgáfu (eða vélþýðingu)',
    propagateButton: 'Beita víðar',
    propagateTooltip: 'Beita þessari þýðingu á aðra eins búta í bókinni',
    propagateNone: 'Þessi texti finnst hvergi annars staðar.',
    // Design two, IR-16: the question names the chapters (wording approved by [USER] 2026-12-18).
    propagateConfirm: (n, chapters) =>
      `Þessi texti birtist á ${n} öðrum stað/stöðum${propagationChapterNote(chapters)}. Beita þýðingunni þar líka?`,
    // SR-OOS-2 FIX6c: structure_blocked skips used to fall into the generic
    // "(þegar breytt)" bucket with every other skip reason — give them an
    // explicit label so an editor isn't told a propagation-blocking
    // structural marker is just "already changed".
    //
    // G1.13 (spec §2, §6.3): the scope guards add two skip reasons the editor must be told about, again not as
    // "already changed": `not-your-chapter` (a chapter the editor does not hold) and `chapter-not-editable`
    // (chapter 0, which nobody edits).
    propagateResult: (created, skipped, structureBlocked, notYours, notEditable) => {
      let msg = `Fjölgað á ${created} stað/staði`;
      if (skipped) {
        const blocked = structureBlocked || 0;
        const foreign = notYours || 0;
        const closed = notEditable || 0;
        const other = skipped - blocked - foreign - closed;
        const parts = [];
        if (blocked) parts.push(`${blocked} vegna þess að byggingarmerki hindra`);
        if (foreign) parts.push(`${foreign} ${inChapters(foreign)} sem þú ritstýrir ekki`);
        if (closed) parts.push(`${closed} ${inChapters(closed)} sem ekki er hægt að ritstýra`);
        if (other > 0) parts.push(`${other} þegar breytt`);
        msg += `, sleppt ${skipped} (${parts.join(', ')})`;
      }
      return msg;
    },
    // Design two, IR-16 (wording approved by [USER] 2026-12-18): no target can be written, though the text occurs
    // elsewhere. Say why, naming only the parts that apply, instead of "finnst hvergi annars staðar". `cannot` counts
    // the places the page cannot write in (chapter 0, a duplicated id, a module with no layer). This replaces G1.13's
    // scoped message, which named only the chapters the editor does not hold.
    propagateNothingWritten: ({ same, notYours, edited, cannot }) => {
      const parts = [];
      if (same) parts.push(`${same} þegar með sömu þýðingu`);
      if (notYours) parts.push(`${notYours} ${inChapters(notYours)} sem þú ritstýrir ekki`);
      if (edited) parts.push(`${edited} þegar breytt`);
      if (cannot) parts.push(`${cannot} sem ekki er hægt að breyta`);
      return `Þessi texti birtist víðar en engu var breytt: ${parts.join(', ')}.`;
    },
    propagateError: (msg) => 'Villa við fjölgun: ' + msg,
    // spec §5.4 (G1.1 + G1.2 PR2): a serve whose opening could not be recorded answers 503 OPENING_UNRECORDED.
    // Wording approved by [USER] 2026-11-04 (index decision 13).
    openingUnrecorded:
      'Ekki tókst að skrá opnun einingarinnar og því var hún ekki opnuð. Veljið hana aftur úr listanum.',
  },

  // ── The unit review bar (G1.21 + s25, spec §6, §10) ─────────
  // A head editor approves, in one action, the waiting edits shown in the open unit that they may approve. Drafted
  // 2026-11-28, for [USER] to read in the PR. Number agreement follows the last digit, as contestedWaiting above: 1,
  // 21 and 101 take the singular, 11 the plural.
  unitReview: {
    // With n = 0 every edit this reader may approve is hidden by the filters (ruling P16: the bar still says so).
    // §C262: the summary does not say whose edits they are ("eftir aðra" was spec §10's draft wording). In a book that
    // allows self-approval the reader's own edits are counted too, so "by others" would be untrue there.
    summary: function (n, hidden) {
      const one = n % 10 === 1 && n % 100 !== 11;
      const hiddenOne = hidden % 10 === 1 && hidden % 100 !== 11;
      if (n === 0) {
        return (
          'Yfirlestur: ' +
          hidden +
          (hiddenOne
            ? ' breyting bíður samþykktar, falin af síu'
            : ' breytingar bíða samþykktar, allar faldar af síu')
        );
      }
      return (
        'Yfirlestur: ' +
        n +
        (one ? ' breyting bíður samþykktar' : ' breytingar bíða samþykktar') +
        (hidden > 0 ? ' (' + hidden + (hiddenOne ? ' falin' : ' faldar') + ' af síu)' : '')
      );
    },
    // n = 0: the button is disabled, because every edit it would send is hidden by the filters.
    approveAll: function (n) {
      if (n === 0) return 'Samþykkja allar';
      return n === 1 ? 'Samþykkja breytinguna' : 'Samþykkja allar ' + n;
    },
    confirm: function (n, hidden) {
      const one = n % 10 === 1 && n % 100 !== 11;
      const hiddenOne = hidden % 10 === 1 && hidden % 100 !== 11;
      return (
        'Samþykkja ' +
        n +
        (one ? ' breytingu sem sést í töflunni?' : ' breytingar sem sjást í töflunni?') +
        (hidden > 0
          ? ' ' +
            hidden +
            (hiddenOne
              ? ' breyting sem sían felur verður ekki samþykkt.'
              : ' breytingar sem sían felur verða ekki samþykktar.')
          : '')
      );
    },
    // The toast after the answer. `reasons` is [{ text, count }], one per left-out code (see the left-out texts).
    result: function (approved, reasons) {
      const one = approved % 10 === 1 && approved % 100 !== 11;
      let msg =
        approved === 0
          ? 'Engin breyting var samþykkt.'
          : approved + (one ? ' breyting samþykkt.' : ' breytingar samþykktar.');
      if (reasons.length > 0) {
        msg +=
          ' Ekki samþykkt: ' +
          reasons
            .map(function (r) {
              return r.text + ' (' + r.count + ')';
            })
            .join('; ') +
          '.';
      }
      return msg;
    },
    // Why an edit was left out, one text per code the server answers (spec §8).
    leftOutNotPending: 'búið að afgreiða',
    leftOutSelfApproval: 'þín eigin breyting, sem annar aðalritstjóri samþykkir',
    leftOutTextChanged: 'textanum var breytt eftir að hann birtist þér',
    leftOutSuperseded: 'nýrri breyting er þegar samþykkt',
    leftOutOther: 'önnur ástæða',
    // On a row whose pending edit this reader may not approve (no ✓; spec §6, §10).
    otherApproves: 'Annar aðalritstjóri samþykkir þessa breytingu.',
  },

  // ── Localization editor specific ────────────────────────────
  localization: {
    savingBulk: function (count) {
      return 'Vistar ' + count + ' búta...';
    },
    savedBulk: function (count) {
      return count + ' bútar vistaðar';
    },
    scanning: 'Skannar...',
    // The review tab's book list, for someone who holds none of the listed books: it stands where "Veldu bók..."
    // would, so the empty list says why it is empty.
    noBooksHeld: 'Þú ert ekki aðalritstjóri neinnar bókar á listanum',
    categoryPlaceholder: 'Flokkur…',
    categoryTitle: 'Flokkur staðfærslu — vistast með breytingunni',
    allCategories: 'Allir flokkar',
  },

  // ── Localization categories (§C210): the ONE label set for the picker, the
  // badges and the filter. Keys are PASS2_CATEGORIES (server/constants.js), minus
  // 'unchanged': an unchanged segment has no pending change and no history row.
  localizationCategory: {
    'unit-conversion': 'Einingabreyting',
    'cultural-adaptation': 'Menningarleg aðlögun',
    'example-replacement': 'Dæmaskipti',
    formatting: 'Snið',
  },

  // ── Localization review status labels ───────────────────────
  reviewStatus: {
    faithful_approved: 'Tilbúið fyrir staðfæringu',
    localization_in_progress: 'Í vinnslu',
    localization_submitted: 'Sent til samþykktar',
    localization_approved: 'Samþykkt',
  },

  // ── Suggestion type labels ──────────────────────────────────
  suggestionType: {
    unit_conversion: 'Einingar',
    cultural_reference: 'Menning',
    currency: 'Gjaldmiðill',
    agency_reference: 'Stofnanir',
    regional_example: 'Dæmi',
    other: 'Annað',
  },

  // ── Suggestion status labels ────────────────────────────────
  suggestionStatus: {
    accepted: 'Samþykkt',
    rejected: 'Hafnað',
    modified: 'Breytt og samþykkt',
  },

  // ── Log type labels ─────────────────────────────────────────
  logType: {
    unit_conversion: 'Einingaumreikn.',
    cultural_adaptation: 'Menningarlegt',
    added_context: 'Skýringar',
    removed_content: 'Fjarlægt',
    terminology: 'Orð',
    other: 'Annað',
  },

  // ── History popover ─────────────────────────────────────────
  history: {
    title: 'Breytingasaga',
    titleCount: function (count) {
      return 'Breytingasaga (' + count + ')';
    },
    empty: 'Engin saga.',
    noEntries: 'Engar færslur í skrá.',
    restore: 'Endurheimta',
  },

  // ── Validation messages ─────────────────────────────────────
  validation: {
    mathMissing: function (marker) {
      return 'Stærðfræðimerkið ' + marker + ' vantar — það er í enskum texta og má ekki fjarlægja.';
    },
    mathMissingShort: function (marker) {
      return 'Stærðfræðimerkið ' + marker + ' vantar.';
    },
    brRemoved: function (from, to) {
      return '[[BR]] línuskil voru fjarlægð (' + from + ' → ' + to + ').';
    },
    brRemovedShort: '[[BR]] línuskil voru fjarlægð.',
    xrefMissing: function (ref) {
      return 'Tilvísun ' + ref + ' vantar — hún er í enskum texta og má ekki fjarlægja.';
    },
    xrefMissingShort: function (ref) {
      return 'Tilvísun ' + ref + ' vantar.';
    },
    linkRemoved: function (link) {
      return 'Hlekkur ' + link + ' var fjarlægður.';
    },
    docRefMissing: function (ref) {
      return 'Skjalatilvísun ' + ref + ' vantar — hún er í enskum texta og má ekki fjarlægja.';
    },
    docRefMissingShort: function (ref) {
      return 'Skjalatilvísun ' + ref + ' vantar.';
    },
    mediaMissing: function (marker) {
      return 'Myndarmerki ' + marker + ' vantar — það er í enskum texta og má ekki fjarlægja.';
    },
    mediaMissingShort: function (marker) {
      return 'Myndarmerki ' + marker + ' vantar.';
    },
    spaceRemoved: function (from, to) {
      return '[[SPACE]] bil var fjarlægt (' + from + ' → ' + to + ').';
    },
    segmentCleared: 'Bútur var tæmdur — var það viljandi?',
    unmatchedPair: function (name, count) {
      return 'Ójafn fjöldi ' + name + ' merkja (' + count + ') — vantar lokun?';
    },
    unmatchedEmphasis: function (open, close) {
      return 'Ójafn fjöldi áherslumerkja: ' + open + '× {= en ' + close + '× =} — vantar lokun?';
    },
    unmatchedSubscript: function (count) {
      return 'Ójafn fjöldi ~ merkja (' + count + ') — vantar lokun á niðurskrift?';
    },
    unmatchedSuperscript: function (count) {
      return 'Ójafn fjöldi ^ merkja (' + count + ') — vantar lokun á uppskrift?';
    },
    segMarkerInjected: function (marker) {
      return (
        'Textinn inniheldur bútamerki (' +
        marker +
        '…) sem má ekki standa inni í bút — fjarlægðu það.'
      );
    },
    // Formatting pair names (used with unmatchedPair)
    pairNames: {
      bold: 'feitletrað (**)',
      term: 'hugtak (__)',
      underline: 'undirstrikað (++)',
    },
    // G1.11 + §C248: the bracket-marker rules (marker-integrity.js). Read by [USER] before the PR.
    markerSpaced: function (type) {
      return 'Bil á eftir tvípunkti í merkinu [[' + type + ': — færðu bilið út fyrir merkið.';
    },
    markerUnbalanced: function (open, close) {
      return 'Ójafn fjöldi [[ og ]] (' + open + ' á móti ' + close + ') — merki er ekki lokað.';
    },
    markerEmpty: function (type) {
      return 'Tómt merki [[' + type + ':]] — skrifaðu texta inn í það eða eyddu því.';
    },
    markerDropped: function (type, from, to) {
      return (
        'Merkið [[' +
        type +
        ': vantar (' +
        from +
        ' → ' +
        to +
        ') — það er í enskum texta og má ekki fjarlægja.'
      );
    },
    markerDroppedExact: function (marker) {
      return 'Merkið ' + marker + ' vantar — það er í enskum texta og má ekki fjarlægja.';
    },
    formattingDropped: function (type, from, to) {
      return 'Sniðmerkjum [[' + type + ': fækkaði (' + from + ' → ' + to + ') — var það viljandi?';
    },
    markerUnknown: function (type) {
      return 'Óþekkt merki [[' + type + ': — athugaðu hvort það sé rétt skrifað.';
    },
    markerLbRb: function (lb, rb) {
      return 'Ójafn fjöldi hornklofamerkja: ' + lb + '× [[lb:]] en ' + rb + '× [[rb:]].';
    },
    legacyWrapAdded: function (marker) {
      return (
        'Gamalt sniðmerki ' +
        marker +
        ' í texta sem notar ný merki — það birtist lesendum sem tákn. Notaðu hnappana á tækjastikunni í staðinn.'
      );
    },
    legacyWrapFlip:
      'Nýtt merki í texta sem notar gömul sniðmerki — gömlu merkin birtast þá lesendum sem tákn. Notaðu hnappana á tækjastikunni.',
  },

  // ── Module badges ───────────────────────────────────────────
  badges: {
    mt: 'Vélþýðing',
    fable: 'Upphafstexti', // in a book whose editors start from the AI-reviewed text ([USER] 2026-12-25)
    pass1Done: 'Yfirlestur 1',
    pass1Missing: 'Vantar yfirlestur 1',
    localized: 'Staðfært',
  },

  // ── Tooltip strings ─────────────────────────────────────────
  tooltips: {
    sourceTypes:
      'Vélþýðing = óyfirfarin · Yfirlesið = mannlegur yfirlestur lokinn · Staðfærð = aðlöguð að Íslandi',
    otherEditor: 'Annar yfirlesari hefur breytt þessum bút',
    reopenEdit: 'Opna aftur til yfirferðar',
  },

  // ── Term lookup ─────────────────────────────────────────────
  termLookup: {
    noResults: 'Ekkert fannst',
    inserted: 'Sett inn!',
    copied: 'Afritað!',
    placeholder: 'Fletta upp hugtaki...',
    openGlossary: 'Opna í orðasafni →',
  },

  termPopup: {
    fallbackNote: 'Ekkert hugtak í fagi bókarinnar — sýnt úr öðru fagi',
  },

  // ── Discussion thread on an edit marked "Ræða" (§C210) ──────
  // Design two, IR-11: its wording table (approved 2026-12-18 as written) lists four labels from Heim. Three are drawn
  // here; the fourth, 'Frá …', is not, since beside 'Hafnað af …' it would name the reviewer twice (a choice the
  // register's overnight entry puts to [USER]). The button's text is the repetition hint's.
  returnedRow: {
    rejectedBy: (name) => 'Hafnað af ' + name,
    questionFrom: (name) => 'Spurning frá ' + name,
    reasonLabel: 'Athugasemd:',
    useButton: 'Nota þessa þýðingu',
  },

  discussion: {
    open: 'Umræða',
    openTitle: 'Skoða umræðuefnið og svara',
    heading: 'Umræða um breytingu',
    reviewerFallback: 'Yfirlesari',
    noTopic: '(ekkert umræðuefni skráð)',
    loading: 'Hleð umræðu…',
    noReplies: 'Engin svör enn.',
    replyPlaceholder: 'Skrifaðu svar…',
    send: 'Senda svar',
    close: 'Loka',
  },

  // ── The editors' AI suggestion view (G1.23) ─────────────────
  suggestions: {
    viewLabel: 'Tillögur gervigreindar í ritli',
    on: 'Kveikt',
    off: 'Slökkt',
    confirmFirstOn:
      'Sláðu inn heiti bókarinnar til að kveikja á tillögum gervigreindar. Fyrsti tíminn sem kveikt er á verður ekki færður.',
    killSwitchNote:
      'Ef slökkt er hverfa allar tillögur strax. Á meðan slökkt er lokar hvorki „Staðfesta“ né samþykkt neinum tillögum, svo þær birtast aftur þegar kveikt er á ný.',
    confirmMismatch: 'Heitið passaði ekki við bókina. Ekki var kveikt á tillögum gervigreindar.',
    confirmOff:
      'Slökkva á tillögum gervigreindar í þessari bók? Þær hverfa strax hjá öllum ritstjórum.',
    closedBeforeSwitchOn:
      'Ekki var kveikt á tillögum gervigreindar: í þessari bók hefur tillögum þegar verið hafnað eða þeim lokað áður en kveikt var í fyrsta sinn. Skoða þarf þær færslur fyrst.',
    // The editor's display (spec §4).
    nota: '✓ Nota',
    notaBadar: '✓ Nota báðar',
    notaAllar: (n) => `✓ Nota allar (${n})`,
    notaTitle: 'Nota tillögu',
    hafna: '✗ Hafna',
    hafnaBadum: '✗ Hafna báðum',
    hafnaOllum: (n) => `✗ Hafna öllum (${n})`,
    hafnaTitle: 'Hafna tillögu',
    rejectFailed: 'Ekki tókst að hafna tillögunni. Reyndu aftur.',
    tag: 'GG',
    tagTitle: 'Tillaga gervigreindar',
  },

  // ── Book glossary page (design §5.3) ────────────────────────
  // Labels the server also needs (inflection results, history actions, worklist summaries) live in
  // book-glossary-view.js, which the server can require.
  bookGlossary: {
    noBooksHeld: 'Þú ert ekki aðalritstjóri neinnar bókar á listanum',
    loadError: 'Ekki tókst að sækja orðasafn bókarinnar: ',
    historyError: 'Ekki tókst að sækja söguna: ',
    worklistError: 'Ekki tókst að sækja verkefnalistann: ',
    // §C244 T6g, wording approved by [USER] 2026-11-26: a refusal for a dialog already closed.
    notSaved: 'Ekki vistað: ',
    // Design §5.6: shown only while the export is held, or after the record failed to write.
    held: (time) => '⏸ Útflutningur orðasafns bíður forritara' + (time ? ' síðan ' + time : ''),
    recordError:
      '⚠ Skrá orðasafnsins (book-glossary.json) var ekki skrifuð í síðustu keyrslu. Láttu forritara vita.',
    // Plan ruling Q13: a held book with no glossary/ directory is shown read-only.
    readOnly: 'Bókin hefur enga glossary-möppu; orðasafni hennar verður ekki breytt hér.',
    layerTitle: 'Lag bókarinnar',
    layerEmpty: 'Bókin hefur hvorki færslur né útilokanir í orðasafni sínu.',
    unclaimedTitle: 'Útilokanir',
    excluded: 'útilokað',
    wholeHeadword: 'allt orðið',
    noIcelandic: '(engin íslensk þýðing)',
    reason: 'Ástæða: ',
    source: 'Heimild: ',
    updated: 'breytt',
    inflections: 'Beygingar: ',
    retryInflections: 'Sækja beygingar',
    editorOnly: 'ⓘ Þrjú orð eða fleiri: nær til ritilsins, ekki útflutnings',
    // The BÍN credit moved to bin-credit.js (G1.16), which the old screen and the server also read.
    history: 'Saga',
    historyTitle: (english) => 'Saga: ' + english,
    historyEmpty: 'Engin saga er skráð fyrir þetta orð.',
    worklist: 'Verkefnalisti',
    worklistTitle: 'Verkefnalisti',
    oldWords: (n) => (n === 1 ? 'Gamla orðið: ' : 'Gömlu orðin: '),
    newWord: 'nýja orðið: ',
    inflected: ' (og beygingarmyndir)',
    open: 'Opna',
    close: 'Loka',
    // Look up (design §5.3).
    lookupTitle: 'Fletta upp',
    lookupLabel: 'Enskt orð',
    lookupButton: 'Fletta',
    lookupError: 'Ekki tókst að fletta orðinu upp: ',
    winner: 'Bókin notar nú: ',
    bookItself: 'bókin sjálf',
    noWinner: 'Ekkert svar innan sviða bókarinnar.',
    tiedNone: 'Ekkert eitt svar: jafnir kostir innan sviða bókarinnar.',
    tied: 'Jafnir kostir: ',
    alsoInScope: 'Einnig: ',
    outOfScope: 'Utan sviða bókarinnar: ',
    houseStyleMark: 'Ákvörðun um orðanotkun verksins: ',
    preference: (where) => 'Val bókarinnar (' + where + '): ',
    wholeBook: 'öll bókin',
    onHeadword: 'Í lagi bókarinnar',
    wordHistory: 'Saga orðsins',
    // Actions and their dialog.
    setIcelandic: 'Setja þýðingu bókar',
    excludeHeadword: 'Útiloka orðið',
    excludeRow: 'Útiloka línu',
    change: 'Breyta',
    remove: 'Fjarlægja',
    undo: 'Afturkalla',
    setIcelandicTitle: (english) => 'Setja þýðingu bókar: ' + english,
    excludeHeadwordTitle: (english) => 'Útiloka orðið: ' + english,
    excludeHeadwordNote: 'Ekkert svar úr hugtakasafninu verður notað fyrir þetta orð í bókinni.',
    excludeRowTitle: (english, icelandic) => 'Útiloka línu: ' + english + ' → ' + icelandic,
    undoTitle: (what) => 'Afturkalla útilokun: ' + what,
    changeTitle: (english) => 'Breyta færslu: ' + english,
    removeTitle: (english) => 'Fjarlægja færslu: ' + english,
    icelandicLabel: 'Íslensk þýðing bókarinnar',
    formsLabel: 'Enskar orðmyndir (ein í hverri línu)',
    modeLegend: 'Hvernig stendur þýðingin gagnvart núverandi orði?',
    modeReplace: 'Kemur í stað orðanna sem hakað er við (þau verða útilokuð í bókinni)',
    modeAdd: 'Til hliðar (núverandi orð er áfram leyfilegt)',
    replacesRequired: 'Veldu að minnsta kosti eitt orð sem þýðingin kemur í stað.',
    undoClaimed: 'Útilokanir færslunnar sem verða afturkallaðar (orðið verður þá aftur leyfilegt):',
    reasonLabel: 'Ástæða',
    sourceLabel: 'Heimild (má sleppa), t.d. „íðorðanefnd, tillaga 3.12.2026“',
    publicNotice:
      'Ástæðan og heimildin birtast í opinberri skrá verkefnisins (book-glossary.json á GitHub). Þar stendur „aðalritstjóri“ en ekki nafn þitt. Ekki vitna í hafnað orð úr Íðorðabankanum í ástæðunni.',
    reasonRequired: 'Skráðu ástæðu.',
    submit: 'Vista',
    cancel: 'Hætta við',
    confirmHouseStyle: 'Staðfesta og vista',
    unchanged: 'Engin breyting var gerð.',
    // §C243 R8: forms are matched case-insensitively, so a case change alone reads as unchanged.
    caseHint:
      'Hástöfum í enskri orðmynd er aðeins breytt með því að fjarlægja hana og bæta henni við aftur.',
    already: 'Þetta var þegar skráð; engu var breytt.',
    saved: 'Vistað.',
    retryStarted: 'Leit að beygingum er hafin.',
    retryError: 'Ekki tókst að hefja leit að beygingum: ',
  },

  // ── Research (B1) ───────────────────────────────────────────
  research: {
    // B1 spec §7.8: the consent line, shown while a tick session captures, as a link to /research. Approved by
    // [USER] 2026-11-29.
    captureLine: 'Virkur tími er skráður vegna rannsóknar.',
    // B1 spec §7.15: the consent page at /research (research-consent.js). Approved by [USER] 2026-11-29; confirmText
    // as drafted, in the consent text's own words on the second deletion step.
    consentPage: {
      title: 'Þátttaka í rannsókn',
      noText: 'Samþykkistexti rannsóknarinnar hefur ekki verið birtur enn. Ekkert er skráð.',
      undecided: 'Þú hefur ekki tekið afstöðu til þátttöku í rannsókninni.',
      declined: 'Þú hefur hafnað þátttöku í rannsókninni.',
      withdrawn: 'Þú hefur dregið samþykki þitt til baka.',
      formLater: 'Eyðublað til að taka afstöðu kemur síðar.',
      consented: (version) => `Þú tekur þátt í rannsókninni (samþykkistexti ${version}).`,
      withdrawButton: 'Draga samþykki til baka',
      confirmText:
        'Ef þú dregur samþykkið til baka er öllu sem hefur verið skráð um vinnu þína í rannsókninni eytt strax, og að fullu úr gagnagrunninum og öllum afritum hans innan 7 daga. Eina undantekningin er minnismiðinn um skráningu sem misfórst, sem lýst er í samþykkistextanum. Það er ekki hægt að endurheimta.',
      confirmYes: 'Draga til baka og eyða',
      confirmNo: 'Hætta við',
      afterWithdrawal: 'Samþykki þitt hefur verið dregið til baka og skráðum gögnum eytt.',
    },
  },
};
