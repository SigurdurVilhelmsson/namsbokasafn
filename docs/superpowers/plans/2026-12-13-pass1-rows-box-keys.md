# Pass 1 editor: rows, edit box and keys (IR-01 to IR-09, IR-12) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the ten Pass 1 cards of design 1 on the segment editor page, one commit per group, every test written first and seen to fail.

**Architecture:** Nearly all of it is client code: `server/public/js/segment-editor.js` (SE), its page `server/views/segment-editor.html` (HTML) and `server/public/js/ui-strings.js` (UIS). The only server change is two keys added to the unit's own answer (`GET /api/segment-editor/:book/:chapter/:moduleId`, in `server/routes/segment-editor.js`). Positions are measured in a real browser with scrollbars that take up room.

**Tech Stack:** Express (CommonJS) server, vanilla browser JS, Vitest (unit and source-pin tests), Playwright E2E with Chromium.

**Spec:** `docs/superpowers/specs/2026-12-13-pass1-rows-box-keys-design.md`, approved by [USER] on 2026-12-13 (yes to all five questions in §6, and the five wordings as written). It is not on this branch. Read it with
`git show 25bb376f4:docs/superpowers/specs/2026-12-13-pass1-rows-box-keys-design.md`.
The rulings below settle the places where the code at `d966748d0` differs from what the spec assumed. A ruling
holds over the spec only where it says so.

## Global Constraints

- **Icelandic text.** Add no user-facing Icelandic text except these six, copied byte for byte (the sixth was approved by [USER] on 2026-12-13, after the plan was first written):
  - `Síurnar sýna enga fleiri óyfirfarna búta.` (IR-04, when the filters hide every row that is left)
  - `Breyta bútnum (Enter þegar hann er auðkenndur)` (IR-12, the tooltip on "Breyta")
  - Guide, at Ctrl+Shift+Enter: `Ef þú ert í opnum textabút er það hann sem er staðfestur, nema þar sé óvistaður texti. Textabútum sem síurnar fela er sleppt.`
  - Guide, before today's text at Esc: `Loka hugtakaglugganum ef hann er opinn. Annars:`
  - Guide, a new line for Enter: `Opnar auðkennda textabútinn til breytinga, eða þann sem þú smelltir á. Virkar ekki þegar reitur, hnappur eða listi er virkur.`
  - IR-04, when the key in an open box meets a new note or category (key `UI.acceptance.noteNotConfirmed`; two paragraphs, written in `ui-strings.js` with `\n\n` between them): `Ekkert var staðfest: flokkur/athugasemd fylgja ekki með staðfestingu, aðeins með breytingu á textanum.` then `Ef textinn er réttur eins og hann er, taktu flokkinn og athugasemdina út og staðfestu svo.`
  - Everything else the page shows reuses text it shows today.
- **The study records nothing new.** No request body, no research key and no recorded field changes, and `acceptOrigin` takes only values it takes today. The unit's answer gains exactly two keys, `pipelineRefusedFor` (an array of role names) and `applyHeld` (a string or `null`). Both are settings of the book; neither carries a time or anything about a person.
- **`server/public/js/activity-ticks.js` is not touched.** The recording line's markup stays byte for byte (`editorSessionIdBodies.test.js` pins it): `<span id="research-capture-line" class="research-capture-line" hidden></span>`.
- **No line numbers in code comments or tests.** Find code by function name or by a quoted anchor string. The line numbers in this plan are from `d966748d0` and move after the first commit.
- **SE source pins.** Many `server/__tests__` files slice SE by function name (`fnBody('a','b')` runs from `function a(` to `function b(`) and pin the text in a slice. A new function declared between two names falls inside that slice. Each task names its insertion points and the pins near them. **The pin tests decide, not this plan.** After every change, run every test file that reads SE or HTML:
  `npx vitest run $(grep -rlaE "segment-editor\.(js|html)" server/__tests__)` from the repo root.
- **Tests.**
  - Write each test first and see it fail for the reason the card names.
  - A *guard test* already passes on `main`, because it protects a property the change could break. It counts only once it has been seen to fail against a stated mutant.
  - For a mutant: `cp` the file to `/tmp/claude-1000/<your scratch>/golden.<name>` first, restore from that copy, and `cmp` it afterwards. Never restore with `git checkout -- <file>`. After the restore, `git status --porcelain` must show only your intended changes.
- **E2E runs**, from `server/`: `CI=1 npx playwright test --config=e2e/playwright.config.js --project chromium --no-deps <spec files> --reporter=list`.
  - `CI=1` stops Playwright reusing a server another checkout left on port 3456. A busy port then fails loudly instead of testing someone else's code. Only `playwright.config.js` reads `CI`.
  - Never run the B1 calibration project: the controller runs it.
  - Never run the repo-root `npm test`: the controller runs it.
- **Searches:** use `grep -a`.
- **Git.**
  - Branch `feat/pass1-rows-box-keys` in `/home/siggi/dev/repos/namsbokasafn-efni-c267`. Never push. Never touch `/home/siggi/dev/repos/namsbokasafn-efni`.
  - Every commit command checks `git branch --show-current` in the same command.
  - Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Never `--no-verify`.
- **Lint and format** run on commit (lint-staged). `npm run lint` and `npm run format:check` must stay clean.

## Rulings (the controller's; status and reasons live here, not in code comments)

| # | Card | Ruling | Why |
|---|---|---|---|
| R1 | IR-01 | In HTML's own `<style>`: `#research-capture-line { min-height: 1lh; }` and `#research-capture-line[hidden] { display: block !important; visibility: hidden; }`. `common.css` is not changed. | The global `[hidden] { display: none !important }` must be outranked, and an empty span needs a height. `1lh` takes the line's own metrics instead of a hard-coded 35 px. `visibility:hidden` still counts as hidden for Playwright's `toBeHidden()` and for the accessibility tree. `book-glossary.html` keeps its footer as it is. |
| R2 | IR-09 | The unit's answer always carries `pipelineRefusedFor: rolesRefused(pipelineHold, book)` and `applyHeld: faithfulWriteHold(book)`. The pipeline panel is hidden when the effective role is in `pipelineRefusedFor`. The apply panel is hidden when `applyHeld` is set and the effective role is not `admin`. `unitView.test.js`'s golden snapshot is updated on purpose, and the commit message says so. | The apply hold refuses admins too, so its rule cannot come from `rolesRefused(faithfulWriteHold, …)`, which exempts admin. "Admins see both, as today" is the spec's choice. |
| R3 | IR-09 | `loadApplyStatus` returns at once while `#apply-panel` is hidden. When it runs, it starts with `moduleData.applyHeld`'s text where that is set, and otherwise with `UI.apply.loading`. | Otherwise `schedulePanelRefresh` and the poll keep fetching apply-status for a panel nobody sees. |
| R4 | IR-07 | `.segment-content` loses `max-height`/`overflow-y`. A new rule, `.segment-row.editing .col-is .segment-content { max-height: 200px; overflow-y: auto; }`, keeps the limit. `html { scroll-padding-top: calc(var(--topbar-height) + var(--spacing-md)); }` goes in HTML's style. | `.segment-row.editing` holds no limit today, so the rule is new. The sticky `.topbar` is 56 px, so the padding has to clear it. |
| R5 | IR-02 | Inside `@supports (field-sizing: content)`: `.editor-overlay-wrap { contain: inline-size; }` and `.editor-overlay-wrap textarea { field-sizing: content; resize: none; }`. Outside it: `scrollbar-gutter: stable` on **both** the textarea and `.marker-backdrop`. `min-height: 80px` stays. | A drag (`resize`) sets an inline height and would stop the growth. Both boxes need the gutter so their line widths match in the fallback. |
| R6 | IR-05 | One helper, `showOpenBox(segmentId)`, scrolls the window (instantly) so that the pane's textarea top and its Vista button's bottom lie between `scroll-padding-top` and the window's bottom. If they are already there, it does nothing. If they cannot both fit, the textarea's top goes to the padding. Its callers: `openEditPanel` **only when `focus` is true**, `insertRepetition`, and `acceptSuggestionGroup`. `restoreDraft` is unchanged. | `installDraft` calls `openEditPanel(…, { focus: false })` on every re-render that holds a draft, and an unconditional helper would scroll the page while someone types. |
| R7 | IR-04 | "Shows '1 óvistuð breyting'" means `saveRetry.showToast(UI.save.unsaved(1), 'info')`. | The status line already shows it, so a toast of the same text is the only way to answer the key press. Count 1, because the toast is about this row. |
| R8 | IR-04, IR-03 | **Amended 2026-12-13 on [USER]'s ruling: today's message is NOT reused**, because it ends by recommending the green button, which would lose the note. One predicate, `paneHoldsNewNote(segmentId)`, is true when the row's open pane holds a note or category the editor added. That means the note input's trimmed value is non-empty and differs from its `defaultValue`, **or** the category select's value is non-empty and differs from its *opening value*. The opening value is the value of the option with `defaultSelected`, and if no option has it, the first option's value. When the key in an open box meets it, the page shows `showAlert(UI.acceptance.noteNotConfirmed)` (the sixth text, one text for both label sets, read directly as `noneLeft` is). **[USER] also ruled that the single green button is grey while `paneHoldsNewNote` is true**, as well as while the row holds unsaved text. | A confirmation never carries a note or category, and they are saved only with a change to the text, so the message must not suggest changing the text. ⚠️ **Measured trap:** a `<select>` whose placeholder option has no `selected` attribute reports `options[0].selected === true` but `defaultSelected === false`. Comparing `selected` with `defaultSelected` would fire on every untouched fresh pane. A pre-filled note from the editor's own older edit, left as it is, is already stored with that edit, so it does not count. |
| R9 | IR-04 | "In an open box" means the focus is inside an `.edit-panel.active`. There, the key checks, **in this order**: (1) if the row offers no single green button at all (none drawn, whether enabled or not), it does nothing and says nothing; (2) if `rowHoldsUnsavedText`, it shows R7's toast; (3) if `paneHoldsNewNote`, it shows R8's alert; (4) otherwise it confirms the row with `acceptOrigin` `'keyboard-stream'`. It **never** falls through to the highlighted row. | Falling through would confirm a row out of sight, which is what IR-04 removes. Step 1 asks whether the button is *drawn*, not whether it is *enabled*: since R8 greys the button over a new note, an "enabled" test would swallow R8's message. No existing text fits a row without the button, so none is invented. |
| R10 | IR-04 | A row is *shown to the stream* when its `tr` is drawn (`document.getElementById('row-' + cssId(id))`) and it does not hold unsaved text. `nextUnhandledAfter` skips rows that are not shown, through a new line placed before its pinned line. Without a box, a press confirms the highlighted row only if that row is shown. Otherwise it moves the highlight to the next shown target after the highlight, wrapping to the top, and confirms nothing. If no target is shown but some exist, it toasts the new text. If none exist, it behaves as today. | Rows the filters hide are not in the DOM. A held key is blocked by a block of its own, placed before the pinned Ctrl+Shift+Enter block, which calls `preventDefault()` and returns when `e.repeat` is set. The pinned block is not changed. |
| R11 | IR-06 | The Escape handler closes `#term-popup` (through `closeTermPopup()`) right after the lookup-dropdown check. Then, if `historyOverlayOpen()` or a `dialog[open]` exists, it returns without acting and without `preventDefault()`, so the browser closes the dialog itself. The history overlay is not closed by Escape. | The spec says only that Escape "never reaches the row behind it". Closing the history window would be a new behaviour. |
| R12 | IR-12 | Enter (all four modifiers up, `!e.repeat`, `!e.isComposing`) opens a row in two cases. When the focus is a `.segment-content` cell, it opens that cell's row. When the focus is `body`, it opens the painted `#segments-body tr.kbd-cursor`. It opens only a row that has a `.btn-edit`. It does nothing inside a field, button, link, `<select>`, `<summary>`, contentEditable, `role=button`, an active pane, an open dialog or the open history. When Escape closes a pane, it focuses that row's Icelandic cell (`#is-<id>`) with `preventScroll`, so Enter reopens the same row, and no highlight is moved or scrolled. `focusOwnsKey` is not changed. | `focusOwnsKey` deliberately returns false for `SELECT`, and a test pins that. Painting the highlight on close would scroll the page, and would retarget Ctrl+Shift+Enter. |
| R13 | IR-12 | The tooltip goes on the plain "Breyta" button at both drawing sites. "Breyta aftur" keeps its current tooltip (`UI.editAgain.tooltip`). | The spec does not cover the published row, and its tooltip explains the "aftur". |
| R14 | guide | The keyboard guide lives only in `docs/editor-guide/README.is.md`, which gets the three Icelandic lines verbatim. `docs/editor-guide/README.md` gets English lines with the same meaning. | It is not on the page. The English mirror is not user-facing Icelandic. |

## Review Focus

1. **A narrow window wraps the recording line onto two lines,** and the rows move again. Task 1 checks that the line stays one line at 1024 px.
2. **A very tall text (about 11,500 px) opens.** The box's top must sit at the padding, with no inner scrollbar, and the page must stay usable. This is tested in Task 3.
3. **The editor leaves the unit while a save is in flight.** Every green button on the next unit must be enabled. This is tested in Task 4.
4. **An admin previews another role, or presses Back, while `moduleData` is `null`.** The panels must follow the effective role and nothing may throw. This is tested in Task 1.
5. **The term lookup list and the term box are both open when Escape is pressed.** The first Escape closes the list, the second the box, the third reaches the pane. This is tested in Task 5.

## Shared test helper (built in Task 1, used by Tasks 1–6)

`server/e2e/helpers/positions.js` (CommonJS, like the other helpers in `server/e2e/helpers/`) exports:

- `SCROLLBARS`: `{ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] }, viewport: { width: 1280, height: 720 } }`. A spec passes it to `test.use()`.
- `scrollbarWidth(page) → Promise<number>`: makes an `overflow:scroll` div and returns `offsetWidth - clientWidth`. This is the control: every spec that measures a box asserts that it is `> 0`.
- `settled(page, read, { frames = 60 } = {}) → Promise<value>`: calls `read()` once per animation frame, and returns as soon as two readings in a row are equal (deep-equal for objects). If the frame limit is reached first, it throws an error that carries the last two readings. Never use a fixed timeout to wait for a scroll.
- `docTop(locator) → Promise<number>`: `Math.round(rect.top + scrollY)` in the page.
- `viewRect(locator) → Promise<{top,bottom,left,right,width,height}>`: rounded viewport coordinates.
- `scrollPaddingTop(page) → Promise<number>`: the computed `scroll-padding-top` of `html`, in px (it is `0` before Task 2).

---

### Task 1: IR-01 (the recording line keeps its place) and IR-09 (no refused panels for head editors on chemistry)

**Files:**
- Create: `server/e2e/helpers/positions.js` and `server/e2e/rows-stand-still.spec.js`
- Modify:
  - `server/views/segment-editor.html` (style only)
  - `server/routes/segment-editor.js`: the import from `../lib/heldBookWrites` adds `pipelineHold`; a new import of `faithfulWriteHold` from `../lib/applyHold`; the unit route's `res.json({...})`
  - SE: `showPipelinePanel`, `showApplyPanel`, `loadApplyStatus`
- Test:
  - `server/__tests__/researchBoundary.test.js` (`MODULE_JSON_ALLOWED.top` gains both keys)
  - `server/__tests__/unitView.test.js` (snapshot regenerated, two keys)
  - a new `server/__tests__/unitAnswerHolds.test.js`
  - `server/e2e/a4-coverage.spec.js`

**Interfaces:**
- Produces: the `positions.js` exports above. The unit answer's `pipelineRefusedFor: string[]` and `applyHeld: string|null`. The client treats an absent key as no hold: `(moduleData && moduleData.pipelineRefusedFor) || []` and `(moduleData && moduleData.applyHeld) || null`.

- [ ] **Step 1: Write the failing unit test** `server/__tests__/unitAnswerHolds.test.js`.
  - Drive the real handler the way `researchBoundary.test.js`'s T17 suite does: `handlerFor(require('../routes/segment-editor'), 'get', '/:book/:chapter/:moduleId')`, `invoke(...)` and `writeModule` from `__tests__/helpers/servedFixture.js`, with `segmentParser._setTestBooksDir`.
  - Copy the file header from `server/__tests__/importConcepts.test.js`: `import` for vitest, `createRequire` for server modules.
  - The cases:
    - `'a head editor on chemistry is told the pipeline and the apply hold'`: book `efnafraedi-2e`, user `{ id: 'u-he', username: 'he1', role: 'head-editor', books: ['efnafraedi-2e'] }`. Expect `body.pipelineRefusedFor` toEqual `['head-editor','editor','viewer']`, and `body.applyHeld` to match `/§C203/`.
    - `'an unheld book carries empty holds'`: use the unheld book the T17 fixture can serve (check that `servedFixture` writes it). Expect `pipelineRefusedFor` toEqual `[]` and `applyHeld` toBe `null`.
    - `'the holds are the guards' own values'`: expect `body.pipelineRefusedFor` toEqual `rolesRefused(pipelineHold, 'efnafraedi-2e')` and `body.applyHeld` toBe `faithfulWriteHold('efnafraedi-2e')`. This makes the answer agree with the guards by construction.
- [ ] **Step 2: Write the failing E2E** `server/e2e/rows-stand-still.spec.js`. Use `test.use(SCROLLBARS)`, and `stubResearch` from `activity-ticks.spec.js` (move it into a helper if it is not exported; keep it byte-identical).
  - `'the rows do not move when the recording line appears'`:
    - Hold the `/api/research/session` answer back with a deferred route.
    - Open the unit; `t0 = settled(docTop(first row))`.
    - Release `CAPTURE`; expect `#research-capture-line` `toBeVisible()`; `t1 = settled(docTop(first row))`.
    - Expect `t1 - t0` toBe `0`.
    - Control: the line's `getBoundingClientRect().height > 0`.
  - `'the space is kept when nothing is recorded'`: `REFUSAL` stub. The line is `toBeHidden()` and still has `hidden=""`, and the first row's `docTop` equals the CAPTURE case's.
  - `'the line stays one line at 1024 px'`: viewport 1024×720, CAPTURE. The line's height equals its computed `line-height` (±1).
- [ ] **Step 3: Write the failing E2E for IR-09** in `a4-coverage.spec.js`. Keep the existing editor test. Replace the head-editor test (`'§4c head-editor DOES see them'`) with three arms:
  - head-editor on `__e2e-fixture__` sees both `#pipeline-panel` and `#apply-panel` (this is the role proof);
  - head-editor on `efnafraedi-2e` chapter 1 `m68664` sees neither;
  - admin on that unit sees both.
  - Add a fourth case: an admin previewing head-editor (`sessionStorage rolePreviewOverride`) sees neither on chemistry.
- [ ] **Step 4: Run them and see them fail.**
  - `npx vitest run server/__tests__/unitAnswerHolds.test.js` → FAIL (the keys are `undefined`).
  - E2E, the two specs → `rows-stand-still` FAIL with a positive `t1 - t0`; the chemistry head-editor arm FAIL (panels visible).
- [ ] **Step 5: Implement.**
  - Server:
    - add the two keys to the unit route's `res.json`, after `myLastDoneAt`, so the key order is stable;
    - add both names to `MODULE_JSON_ALLOWED.top`;
    - regenerate the golden with `npx vitest run server/__tests__/unitView.test.js -u`, and check the snapshot diff is exactly the two keys.
  - Client:
    - R1's CSS goes in HTML's `<style>`, near `.save-status-bar`.
    - `showPipelinePanel`/`showApplyPanel` apply R2, using `getEffectiveRole()`. Read `moduleData` null-safely, because the `roleVisibilityChanged` listener can run after Back.
    - R3 goes in `loadApplyStatus`. ⚠️ `applyHold.test.js` slices `loadApplyStatus` up to `async function applyEdits`. Its first `'if (held)'` must still come before its first `'btnApply.disabled = false'`, and the text between them must still match `/statusEl\.textContent = held;[\s\S]*return;/`. Do not write `if (held)` above that point.
- [ ] **Step 6: Run them and see them pass,** together with every SE/HTML-reading test file (the Global Constraints command), `researchBoundary.test.js`, `unitView.test.js`, `applyHold.test.js`, `heldBookWrites.test.js`, and these E2E specs: `rows-stand-still`, `a4-coverage`, `activity-ticks`, `figure-panel-fold`, `apply-render-output`, `unit-review`.
- [ ] **Step 7: Commit.**
  - Message: `feat(editor): the recording line keeps its place, and head editors on chemistry no longer see refused panels (IR-01, IR-09)`.
  - The body names the two new keys and the regenerated golden.

### Task 2: IR-07 (long rows show all their text)

**Files:**
- Modify: HTML (style), and SE `paintCursor`
- Create: `server/e2e/long-rows.spec.js`

**Interfaces:**
- Consumes: `positions.js`.
- Produces: `html`'s `scroll-padding-top` (read by Task 3's helper through `getComputedStyle(document.documentElement).scrollPaddingTop`).

- [ ] **Step 1: Write the failing E2E** `long-rows.spec.js`, with `SCROLLBARS`.
  - Lengthen one segment's English and Icelandic to about 2,500 characters by rewriting the first serve of the unit GET. Copy the pattern of `rewriteFirstServe` in `served-base-client.spec.js`.
  - `'a long row shows all its text'`: both `.segment-content` cells of that row have `scrollHeight - clientHeight <= 1`.
  - `'the wheel over a long cell scrolls the page'`: put the mouse over the English cell and `page.mouse.wheel(0, 300)`; `window.scrollY` grows by about 300.
  - `'an open row keeps the limit on its old Icelandic'`: click Breyta on that row. That row's `.col-is .segment-content` computes `max-height: 200px`, and its English cell has no limit.
  - `'a tall highlighted row starts at the padding'`:
    - make the first keyboard-stream target taller than the window;
    - press Control+Shift+Enter once (that paints, it does not confirm);
    - the `settled` row top equals `scrollPaddingTop(page)` (±2), and the row is not under `.topbar` (row top ≥ the topbar's bottom).
- [ ] **Step 2: Run it and see it fail** (an inner scroll exists; the tall row is centred, so its top is above the window).
- [ ] **Step 3: Implement** R4, and in `paintCursor` choose `block: 'start'` when the row's height is greater than `innerHeight` minus the computed `scroll-padding-top`, and `'center'` otherwise.
  - Keep `paintCursor` callable with no arguments. `servedBaseClientPins.test.js` pins two bare `paintCursor();` calls, and `nextUnhandledAfter` must stay declared before `paintCursor`.
  - `editorA11yNames.test.js` keeps exactly two `class="segment-content"` cells, each with `tabindex="0"`. Do not remove the tabindex.
- [ ] **Step 4: Run and pass:** `long-rows` plus the E2E specs `acceptance`, `unit-review`, `front-page`, `activity-ticks`, `segment-editor`, and the SE/HTML-reading test files.
- [ ] **Step 5: Commit:** `feat(editor): long rows show all their text; a tall highlighted row starts below the bar (IR-07)`.

### Task 3: IR-02 and IR-08 (a box that grows, a cursor that lands where you click) and IR-05 (the box and Vista in view)

**Files:**
- Modify: HTML (style: the shared-metrics block for `.editor-overlay-wrap`, `.marker-hl-delim`, a new `@supports` block)
- Modify SE:
  - `openEditPanel`;
  - a new function `showOpenBox`, declared directly before `function revertEdit(` (that puts it inside the slice `closeEditPanel`→`revertEdit`, which pins only that `refreshSuggestionView` is present);
  - `insertRepetition`;
  - `acceptSuggestionGroup`.
- Create: `server/e2e/edit-box-grows.spec.js`

**Interfaces:**
- Consumes: `scroll-padding-top` from Task 2; `positions.js`.
- Produces: `showOpenBox(segmentId: string): void` (R6). Task 6 opens rows through `openEditPanel(id)` and relies on it.

- [ ] **Step 1: Write the failing E2E** `edit-box-grows.spec.js`, with `SCROLLBARS`. Each test asserts `scrollbarWidth(page) > 0` first.
  - **Growth:**
    - `'the box grows with its text and has no scrollbar'`: fill 40 lines. The textarea has `scrollHeight - clientHeight <= 1`, and its height is ≥ 40 × line-height.
    - `'it shrinks back but never below today's 80 px'`: clear the text; the height is 80 (±1).
  - **Clicks** (`'a click lands in the word clicked'`). Port the method of the off-repo trial script `~/.cache/namsbokasafn-audit/2026-12-13-interface-design-1/c-trial2-np.cjs`; read it first.
    - Fill a long text with several `[[i:…]]`/`[[xref:…]]` markers, long enough to wrap, and on `main` long enough to scroll.
    - For each word, take its rect from a `Range` over `.marker-backdrop`'s text nodes and click its centre. The textarea's `selectionStart` must fall inside the word's `[start, end]`.
    - Assert all of at least 30 clicks.
  - `'the fallback keeps the cursor right'`:
    - delete the `@supports (field-sizing: content)` rule through CSSOM (walk `document.styleSheets`, find the `CSSSupportsRule` whose `conditionText` contains `field-sizing`, and `deleteRule` it);
    - control: the textarea's computed `field-sizing` is no longer `content`;
    - then repeat the click test on a text that scrolls the fixed box.
  - **Guard** `'a long link does not widen the Icelandic column'`:
    - measure `.col-is` width; fill one unbroken 2,000-character URL; measure again; equal ±1.
    - Its mutant: remove `contain: inline-size`.
  - **IR-05:**
    - `'Breyta brings the box and Vista into view'`: scroll so a row's Breyta sits near the window's bottom, and click it. The `settled` textarea top is ≥ the padding, and the bottom of the Vista button (`#edit-<cssId> .edit-controls [data-action="saveEdit"]`) is ≤ `innerHeight`.
    - `'nothing moves when they are already in view'`: Breyta on a mid-window row; `scrollY` is unchanged.
    - `'a row taller than the window puts the box at the padding'`.
    - `'save-and-next shows the next box'`: Ctrl+Enter in a typed box. Mock the save the way `unit-review.spec.js` does.
    - `'Nota þessa þýðingu shows the box'`: use the repetition fixture of `served-base-client.spec.js`.
    - `'a very tall text opens with the box at the padding'`: about 11,500 px of text (Review Focus 2).
  - **Guard** `'a restored draft does not move the row being typed in'`:
    - the scenario of `unsaved-text.spec.js` that force-reloads while typing, with a held draft in a row above the typing row;
    - the typing textarea's `viewRect().top` is unchanged (±1).
    - Its mutant: call `showOpenBox` in `openEditPanel` whatever `focus` is.
- [ ] **Step 2: Run it and see it fail** (an inner scrollbar, wrong-word clicks, the box out of view). Run each guard's mutant and see that guard fail; restore and `cmp`.
- [ ] **Step 3: Implement** R5, `.marker-hl-delim` without `font-weight`, and R6.
  - In `openEditPanel`, first draw the preview and backdrop, then `textarea.focus({ preventScroll: true })`, then `showOpenBox(segmentId)` — both only `if (focus)`.
  - `insertRepetition` replaces its plain `ta.focus()` with `refreshSuggestionView(segmentId)` (which draws the preview synchronously), then `ta.focus({ preventScroll: true })`, then `showOpenBox(segmentId)`.
  - `acceptSuggestionGroup` calls `showOpenBox(segmentId)` after its final `refreshSuggestionView(segmentId);`.
  - ⚠️ Pins:
    - `fnBody('openEditPanel','closeEditPanel')` must still match `/setTimeout\(\(\) => \{[^}]*refreshSuggestionView\(segmentId\);/`, so do not edit `onPreview`'s callback;
    - the `acceptSuggestionGroup`→`renderSegmentRow` slice must not contain `loadModule(`, `reloadIfOpen(`, `fetch`, `fetchJson(` or `renderSegments(` (comments included);
    - no function may be declared between `function suggestionDisplay(` and `function renderSegmentRow(`;
    - `openEditPanel(next, { focus: true })` keeps that exact text;
    - `insertRepetition`'s `addAssist(...'repetition-insert', 'tm'` stays;
    - `edit-box-contrast.spec.js` and `segment-editor.spec.js` find the backdrop through the `editor-overlay-wrap` class, so the class is not renamed.
- [ ] **Step 4: Run and pass:**
  - `edit-box-grows`, `edit-box-contrast`, `segment-editor`, `unit-review`, `served-base-client`, `unsaved-text`, `suggestion-view`, `term-popup`;
  - the SE/HTML-reading test files.
  - Then report to the controller, who runs the B1 calibration before Task 4. Scrolls the helper starts are dispatched by the browser and may count as activity; the calibration's `acts` assertions decide.
- [ ] **Step 5: Commit:** `feat(editor): the edit box grows with its text, clicks land in the word, and an opened box is in view (IR-02, IR-08, IR-05)`.

### Task 4: IR-03 (a grey green button over unsaved text or a new note) and IR-04 (Ctrl+Shift+Enter acts on the row you are in)

**Files:**
- Modify SE:
  - new `rowHoldsUnsavedText` and `refreshAcceptButtons`, declared directly after `function keepsRowInPlace(`'s body and before `function rerenderRows(`;
  - new `streamRowShown(segmentId)` and `paneHoldsNewNote(segmentId)` (R8), declared just after those two;
  - one delegated `input`/`change` listener that re-runs `refreshAcceptButtons()` when a pane's note input or category select changes (check `editorNoInlineHandlers.test.js`'s rule on dispatchers before choosing where it goes);
  - `updateSaveStatusBar`;
  - `saveEdit`, at the `savesInFlight.add(segmentId)` call and at each `savesInFlight.delete(segmentId)` call;
  - `acceptSegmentAndAdvance`;
  - `nextUnhandledAfter`;
  - `acceptAtCursor`;
  - the keydown listener (a new repeat block).
- Modify: UIS (`acceptance.noneShown`, `acceptance.noteNotConfirmed`), `docs/editor-guide/README.is.md` and `README.md` (the Ctrl+Shift+Enter row)
- Create: `server/e2e/confirm-row-you-are-in.spec.js`
- Modify: `server/e2e/served-base-client.spec.js` T4

**Interfaces:**
- Produces:
  - `rowHoldsUnsavedText(segmentId: string): boolean` = `keepsRowInPlace(segmentId) || savesInFlight.has(segmentId)`;
  - `refreshAcceptButtons(): void` (sets `disabled` on every `#segments-body .btn-accept[data-mode="single"]` to `rowHoldsUnsavedText(id) || paneHoldsNewNote(id)`, from its `data-segment-id`);
  - `streamRowShown(segmentId: string): boolean` (R10);
  - `paneHoldsNewNote(segmentId: string): boolean` (R8; `false` when the row has no open pane).
  - Task 6 reads none of them.

- [ ] **Step 1: Write the failing E2E** `confirm-row-you-are-in.spec.js`. Count accept POSTs with a route that records them, the way `acceptance.spec.js` does.
  - `'the green button is grey while its row holds typed text'`: type in row A. A's `.btn-accept` is disabled, and row B's is enabled (control). Hætta við → enabled. Type again, then Vista → enabled after the save.
  - `'the green button is grey while the open box holds a new note or category'`: open row A unchanged; the button is enabled. Type a note → disabled. Empty the note → enabled. Choose a category → disabled. Choose „Flokkur..." again → enabled.
  - `'the key in an open unchanged box confirms that row'`: paint the highlight on row B first (one press with no box), then open row A unchanged and press. One POST, for A, `acceptOrigin` `'keyboard-stream'`.
  - `'the key over typed text confirms nothing and says 1 óvistuð breyting'`: no POST; a toast with exactly `1 óvistuð breyting`.
  - `'the key with a new note confirms nothing and says why'`: no POST; the dialog text equals the sixth approved text exactly (both paragraphs, `\n\n` between them). Repeat with a new category instead of a note.
  - `'after removing the note and the category, the key confirms'`: continue the previous test; empty the note, choose „Flokkur...", press again → one POST.
  - **Guard** `'an untouched fresh box is confirmed by the key'`: open a row with no edits, touch nothing, press → one POST. Its mutant is the trap R8 names: decide the category by `option.selected !== option.defaultSelected`.
  - **Guard** `'a note left as the editor's own older edit filled it in does not stop the key'`: a row whose latest edit is the reader's own and not in flight (for example rejected), with an `editor_note`, still offering the green button. If the fixture has no such row, plant one the way the existing specs plant edits, or report `NEEDS_CONTEXT`. Open it, touch nothing, press → one POST. Its mutant: compare the note with `''` instead of with `defaultValue`.
  - `'the key in a box whose row offers no green button does nothing'`: a row with an acceptance chip. Open it with a new note and press → no POST and no dialog. This shows that step (1) of R9 runs before R8.
  - `'a highlight on a row the filters hide moves, and the next press confirms'`: no POST on the first press, and `tr.kbd-cursor` is a drawn row; one POST on the second.
  - `'when the filters hide every row left, the key says so'`: the toast is exactly `Síurnar sýna enga fleiri óyfirfarna búta.`
  - `'a held key confirms one row'`: `keyboard.down('Control')`, `down('Shift')`, then `down('Enter')` three times (Playwright marks the repeats), then `up`. Exactly one POST.
  - `'after leaving with a save in flight, the next unit's buttons are enabled'`: hold the save response, press Back, open another unit (Review Focus 3).
- [ ] **Step 2: Rewrite `served-base-client.spec.js` T4** (`'… acceptedContent is the row, not moduleData'`, the test that types and then clicks `.btn-accept`).
  - Make the row stale without typed text: open the row's pane unchanged, then make a background refresh rebuild `moduleData` while `rerenderRows` leaves the open pane's row in place (`leaveOpenPanes`). The term or repetition refresh does this; find it in SE.
  - Then click the enabled green button and keep the existing assertion that `acceptedContent` is the row's `data-is`.
  - It counts only once it fails against a mutant that sends `moduleData`'s text in `rowValues`'s place.
  - If no background path keeps a row stale, stop and report `NEEDS_CONTEXT`.
- [ ] **Step 3: Run and see them fail.** The new tests in `confirm-row-you-are-in.spec.js` fail on today's code. The rewritten T4 passes on today's code too; its red is the mutant named in Step 2.
- [ ] **Step 4: Implement.**
  - UIS gets `acceptance.noneShown: 'Síurnar sýna enga fleiri óyfirfarna búta.'` and `acceptance.noteNotConfirmed`, the sixth text in Global Constraints, byte for byte, with `\n\n` between its two paragraphs. It is a single text, not a Fable/MT pair, and SE reads it directly as `UI.acceptance.noteNotConfirmed`, not through `editorLabels()`.
  - `updateSaveStatusBar` calls `refreshAcceptButtons()`, and so do `saveEdit`'s `savesInFlight.add` and each of its deletes, and the new note/category listener.
  - `acceptSegmentAndAdvance`'s first statement refuses a row that `rowHoldsUnsavedText` reports (R7), before `cursorSegmentId = nextUnhandledAfter(segmentId);`.
  - `nextUnhandledAfter` gains `if (!streamRowShown(segs[i].segmentId)) continue;` before its pinned line, which stays byte for byte: `if (isKeyboardAcceptTarget(segs[i])) return segs[i].segmentId;`.
  - `acceptAtCursor` implements R9 first, then R10. The new block `if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey && e.repeat) { e.preventDefault(); return; }` goes directly before the existing Ctrl+Shift+Enter block.
  - The guide rows: append the approved sentence to README.is.md's Ctrl+Shift+Enter row, and an English sentence of the same meaning to README.md's.
  - ⚠️ Pins:
    - the Ctrl+Shift+Enter block regex (`servedBaseClientPins.test.js`, the one containing `if \(historyOverlayOpen\(\)\) return;\s*acceptAtCursor\(\);`) must still match unchanged;
    - `keepsRowInPlace`'s body is pinned;
    - exactly 3 matches of `acceptEligibility\.\w+\(eligibilityView\(seg\)\)` and 6 of `baselineTextFor(seg, latestEdit)` — so `renderSegmentRow` is not changed;
    - 7 of `loadModule(currentModuleId`;
    - `unchangedNothingSaved` and `unchangedWithdrawConfirm` are NOT changed and are still read only through `editorLabels()` (their wording is a separate question for [USER]);
    - alerts only through `showAlert`, with purpose `'other'`.
- [ ] **Step 5: Run and pass:**
  - `confirm-row-you-are-in`, `served-base-client`, `acceptance`, `unit-review`, `opening-unrecorded`, `fable-flag`, `unsaved-text`, `activity-ticks`, `front-page`;
  - `ui-strings.test.js` and the SE/HTML-reading test files.
- [ ] **Step 6: Commit:** `feat(editor): the green button waits for unsaved text or a new note, and Ctrl+Shift+Enter acts on the row you are in (IR-03, IR-04)`.

### Task 5: IR-06 (Escape closes the term box first, and never reaches past a window)

**Files:**
- Modify: SE (the Escape branch at the top of the keydown listener), the guide's Esc row in both READMEs
- Create: `server/e2e/escape-order.spec.js`

- [ ] **Step 1: Write the failing E2E.**
  - `'Escape closes the term box and leaves the typed row alone'`:
    - type in a row's box, then click a `.term-highlight` in that row's English cell;
    - press Escape: `#term-popup` loses `.active`, no dialog, the textarea value is unchanged and the pane is open;
    - the next Escape does today's thing (the `discardChanges` question). Copy the dialog handling from `served-base-client.spec.js`'s DISCARDS.
  - `'Escape with the history open does not touch the row'`: an admin on the fixture with an open pane opens Útgáfusaga and presses Escape. No dialog, the pane is still open, and the history is still open.
  - `'Escape in the discussion window closes only the window'`: a discuss row with its pane open opens the thread (`review-cycle.spec.js` shows how) and presses Escape. The dialog is closed, the pane is open, and no question is asked.
  - `'the lookup list, then the term box, then the pane'` (Review Focus 5).
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** R11 and the guide prefix. Pins: `/clearPaneState\(segId\);\s*refreshSuggestionView\(segId\);/` must still match the Escape close; the `baselineTextFor` count stays 6.
- [ ] **Step 4: Run and pass:**
  - `escape-order`, `served-base-client`, `unsaved-text`, `opening-unrecorded`, `term-popup`, `review-cycle`, `unit-review`;
  - the SE/HTML-reading test files.
- [ ] **Step 5: Commit:** `feat(editor): Escape closes the term box first and never reaches past an open window (IR-06)`.

### Task 6: IR-12 (Enter opens the highlighted or clicked row) — last, and droppable

**Files:**
- Modify SE:
  - the keydown listener (a new Enter block);
  - a new `enterTargetRow(el)`, declared directly before `function focusOwnsKey(` (check the slice of whatever precedes it);
  - the Escape close (focus the row's Icelandic cell);
  - both "Breyta" drawing sites in `renderSegmentRow`.
- Modify: UIS (`editRow.tooltip`), and the guide's new Enter row in both READMEs.
- Create: `server/e2e/enter-opens-row.spec.js`

**Interfaces:**
- Consumes: `openEditPanel(id)` with `showOpenBox` (Task 3).
- Produces: `enterTargetRow(el: Element|null): string|null` (a segmentId).

- [ ] **Step 1: Write the failing E2E.**
  - `'Enter opens the highlighted row'`: one Ctrl+Shift+Enter paints the highlight, then focus body and press Enter. That row's pane is `.active` and its textarea `toBeFocused()`.
  - `'Enter opens the row whose text was clicked'`.
  - `'Enter does nothing in a select, a button, the lookup or with a modifier'`: `#filter-status` focused; Breyta focused (it opens through its own click, but Enter must not open a second row); Alt+Enter; Shift+Enter; Ctrl+Enter keeps its own meaning. In each case no new pane opens.
  - `'Enter does not open a row that offers no Breyta'`.
  - `'after Escape closes a box, Enter opens it again'`.
  - `'Breyta has the Enter tooltip; Breyta aftur keeps its own'`: `title` is exactly `Breyta bútnum (Enter þegar hann er auðkenndur)`.
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** R12 and R13.
  - UIS: `editRow: { tooltip: 'Breyta bútnum (Enter þegar hann er auðkenndur)' }`.
  - The guide's Enter row, and its English mirror.
  - ⚠️ Pins:
    - `focusOwnsKey`'s truth table (SELECT → false) and the Ctrl+Enter line (`} else if (!focusOwnsKey(focused) && !historyOverlayOpen() && cursorToNextApprovable()) {`) stay;
    - `editorNoInlineHandlers.test.js` checks that every `data-action` is known and every attribute is escaped;
    - tests find Breyta by its accessible name, which comes from the text, so a `title` does not change it.
- [ ] **Step 4: Run and pass:**
  - `enter-opens-row`, `segment-editor`, `unit-review`, `unsaved-text`, `served-base-client`, `term-issue-flags-hidden`, `figure-panel-fold`, `escape-order`, `confirm-row-you-are-in`;
  - `ui-strings.test.js` and the SE/HTML-reading test files.
- [ ] **Step 5: Commit:** `feat(editor): Enter opens the highlighted or clicked row (IR-12)`.

## After the six tasks (the controller)

1. Run the whole-branch review (superpowers:subagent-driven-development, final review).
2. Run the repo-root `npm test`, `npm run lint` and `npm run format:check`.
3. Run the full E2E, from `server/`:
   - `CI=1 npm run test:e2e -- --project chromium --project chromium-after-switch-on --reporter=list`
   - `CI=1 npm run test:e2e:calibration -- --reporter=list`
   - Run the calibration only after confirming that no other session is running it, because `/tmp/namsbokasafn-b1-calibration` is shared.
4. Re-measure what a key press costs in the longest units (m68700, 313 texts) with and without the branch. Keep the script and the numbers off-repo under `~/.cache/namsbokasafn-audit/2026-12-13-interface-design-1/build/`.
5. Update the register and the dashboard. Do not push: that is [USER]'s decision.
