# Handoff: editor interface for the relaunch (2026-12-20)

**Written:** 2026-12-20, from a read-only review of the editor's interface.
**For:** a Claude Code session that turns this into a development plan.
**Status of this document:** a starting brief. **It owns no status.** Per CLAUDE.md § One source of
truth, open work is owned by the active register in `docs/plans/`; the plan you write enters the
register there, and where this file and the register disagree, the register wins. Every finding below
is a hypothesis to re-check against the code before you build (CLAUDE.md: "open the code it says is
missing before you write it"). Another session was changing the editor while this review ran.

**[USER]'s brief, verbatim in substance:** most editors will be science teachers, not translators.
Make the interface simple, easy to read and easy to understand. Earlier design decisions do not bind
the relaunch, which is a couple of weeks away; rearranging and redesigning are allowed.

**[USER], 2026-12-20: "I want to focus on usability in the editor, not aesthetics."** The palette
change in §3.3 is there for legibility and clear signals, not looks. Do not spend plan time on visual
polish beyond it.

**[USER]'s priorities for the plan (2026-12-20):**

| Phase | Content | When |
|---|---|---|
| A | Small fixes (§3) | **Before launch, required** |
| B | Layout and wording (§4) | **Before launch, required** |
| C | In-place rich-text editing (§5) | **Before launch if possible; shortly after launch as the fallback** |
| D | Later improvements (§6) | After launch |

The plan must make the Phase C choice explicit: a go/no-go date and criteria, and what ships in its
place if the answer is no (§5.4).

---

## 1. How the review was done

- `main` at `66c8939e` (2026-12-19), server run locally on the e2e seed with real chemistry
  chapter 1 content (`/editor?book=efnafraedi-2e&chapter=1&module=m68667`), signed in as `editor`
  and `head-editor` through the e2e token helper. 1440×900, and the editor at 390 px wide.
- axe-core WCAG 2.1 A/AA scan on six pages. Code read: `server/views/segment-editor.html`,
  `server/public/js/segment-editor.js`, `server/public/js/ui-strings.js`, `server/public/css/common.css`.
- Not covered: real users, production data, the Microsoft sign-in, the dark theme beyond the login page.
- The longer write-up for [USER] is the Claude Doc "Editor interface review for teacher-editors".
  This file carries everything a plan needs; the doc is not required reading.

## 2. The target

![Proposed segment editor](mockup-segment-editor.png)

Source: [`mockup-segment-editor.svg`](mockup-segment-editor.svg). It is a wireframe of intent, not a
pixel spec. In words:

- **One sticky toolbar** replaces everything now above the text: section title, a progress bar with
  "N af M eftir", Leita, Sía (filters in a menu), Forskoða, and the one primary button "Merkja lokið".
- **Two columns, English and Icelandic, aligned paragraph by paragraph.** No type-code column, no
  actions column. A title renders as a heading.
- **Actions only on the paragraph being worked on.** Unopened paragraphs carry no buttons; "Í lagi"
  and "Breyta" appear on hover or keyboard focus.
- **The open paragraph is edited where it stands** (Phase C): one copy of the text, a term is
  underlined text, a figure/link/maths reference is an atomic chip, no raw `[[…]]` codes. Vista,
  Hætta við, and a "Meira" menu for the rest. Earlier translations ("Svipaðar þýðingar") sit on the
  English side of the open paragraph.

What it looks like today, for contrast: on 1440×900 the first paragraph starts about 750 px down,
under a header card, the translation-memory search ("Samhengisleit"), "Yfirlit yfirlesara", a
"Forskoðun" card with an "MT" dropdown, a full-width save-status banner, seven count chips, a box
repeating "0/76 bútar afgreiddir" (also in the top bar), three filters and two fold-outs. Each of
the rows is a four-column table row with an English type code (TITLE, PARA, ABSTRACT-ITEM) and two
stacked buttons.

## 3. Phase A: small fixes (before launch, required)

1. **Read-only mode for chapters the editor is not assigned to.** Today an unassigned editor can open
   a chapter, edit and press Vista; the server refuses (403) and the page shows a browser `alert()`
   ("Villa við að vista: Þér hefur ekki verið úthlutað …"), then leaves the row marked "Breytt" and the
   top bar at "1 óvistuð breyting". Decide on open: a banner ("Þú getur lesið þennan kafla en ekki
   breytt honum") and no edit actions. The server check stays as it is.
2. **No browser pop-ups for errors.** Show save and load errors in the page, next to the paragraph,
   in an `aria-live` region, saying what to do next. Find every `alert(`/`confirm(` in the editor's
   scripts and decide each one.
3. **Text size, contrast and a neutral palette** (`server/public/css/common.css` tokens). Body
   `--text-base` is 14 px; small text 13 and 12 px; row tags 10 px. Move reading text to 16–17 px.
   Contrast fails 149 times on the editor page (axe), e.g. secondary grey `#9a938a` on `#faf7f2` is
   2.8:1 and active-menu rust `#a85e2d` on `#f2e8de` is 4.0:1.
   **[USER] 2026-12-20: replace the warm beige/rust scheme with a neutral white/grey/blue one**, the
   scheme the mockup uses. Contrast measured (WCAG ratio):

   | Role | Value | Contrast |
   |---|---|---|
   | Text | `#1f2328` on `#ffffff` | — |
   | Secondary text | `#57606a` | 6.4:1 on white, 6.0:1 on the panel grey |
   | Panels, toolbar | `#f6f8fa` | — |
   | Borders, dividers | `#d0d7de` | — |
   | Accent (primary button, focus, open paragraph, links) | `#1f5fbf` | 6.1:1 on white; white text on it 6.1:1 |
   | Open-paragraph tint | `#eaf1fb` | accent on it 5.4:1 |

   Keep green, amber and red only for status (done, changed, error), each paired with a word or icon.
   Use the sans font for all UI text; the serif headings go. Rust may stay in the logo only. Re-run
   axe after; the login page (dark) has 8 failures of its own, and the dark theme needs its own pass.
4. **Labels.** The editing `<textarea>` has no label; the Framvinda book `<select>` has none; toolbar
   button "U" has no name; subscript and superscript both read "x2". Add `aria-label`s. Mark the
   English column `lang="en"` (no `lang="en"` exists in the editor today).
5. **Words.** Strings live in `server/public/js/ui-strings.js` (some are inline in `segment-editor.js`).

   | Now | Replace with |
   |---|---|
   | Staðfesta upphafstexta | Í lagi (tooltip: what it records) |
   | MT (Forskoðun dropdown) | Vélþýðing / Mín útgáfa |
   | Pass 2 | remove |
   | TITLE, PARA, ABSTRACT-ITEM | Fyrirsögn, Málsgrein, Námsmarkmið, or nothing |
   | m-numbers shown to head editors | hide, or show on hover |
   | Samhengisleit | Leita í fyrri þýðingum |
   | Yfirlit yfirlesara | name by content |
   | Aðlögun (menu) vs Staðfærsla (page) | one word everywhere |
   | Ritstjórnarumhverfi | Ritstjórn |

   ⚠️ "Staðfesta upphafstexta" is a research-captured action (MT acceptance, item 20b). Renaming it is
   a label change, not a behaviour change, but confirm with [USER] that the study's materials (consent
   text, protocol, calibration) do not quote the old label.
6. **Small bugs.** Framvinda's theme button shows no label (others say "Ljóst"). Glossary export and
   import icons are swapped. A failed preview printed the raw English error with a server path into the
   toolbar; show a short Icelandic message and log the detail. The editing textarea has no inner padding.
7. **Glossary page for editors.** It says it is read-only but shows "Flytja út CSV" and "Flytja inn".
   Check whether an editor can actually import; hide what they cannot use.

## 4. Phase B: layout and wording (before launch, required)

1. **The single sticky toolbar** (§2) replacing the six panels. The seven count chips become filter
   shortcuts in the Sía menu, shown only when nonzero. Save state shows once, in the toolbar ("Allt
   vistað" / "Vistar…").
2. **Two-column layout**: drop the type-code and actions columns, widen Icelandic, render titles as
   headings, show a type label only where it helps (Fyrirsögn, Myndatexti, Dæmi, Lykilhugtak).
3. **Actions on the active paragraph only**, with "Í lagi" and "Breyta" at **equal visual weight**.
   Today the accept button is the larger, green one on every row; for a study that measures editing,
   the interface should not nudge toward acceptance. Make "next paragraph" the natural step after
   either. The keyboard path already exists (Enter, Ctrl+Shift+Enter, a `kbd-cursor`); add a visible
   focus ring and a "Flýtilyklar" link.
4. **Edit box quick wins, if Phase C slips**: full Icelandic-column width, inner padding, the English
   kept level with it, no duplicate preview above the textarea, toolbar buttons with words (Feitletra,
   Skáletra, Hugtak, Lækka, Hækka) and shortcuts in tooltips; Vista and Hætta við always visible, the
   rest under "Meira".
5. **Category of change ("Flokkur…").** Its explanations sit in `title` attributes on `<option>`s,
   which browsers do not show. If research needs the category, show five chips with one-line
   explanations and say whether it is required. Confirm "required or not" with [USER].
6. **Navigation.** Hide "Yfirlestrar" for editors (nothing to review). Move the theme switch into Um
   mig. Name menu items by what a teacher does (e.g. "Ritill" → "Mín verkefni" or "Þýðingar").
7. **Home and chapter picker.** With an assignment: one large "Halda áfram: Kafli X, N eftir" button
   to the next unfinished paragraph. Without one: say who to contact and hide the zero counts. Picker:
   the teacher's assigned chapters as cards first; the two dropdowns under "Allir kaflar".
8. **Login page**: match the light theme; keep the button and one sentence; drop the role list.

## 5. Phase C: in-place rich-text editing (before launch if possible)

### 5.1 What and why

Editors now type into a raw textarea showing markers, e.g.
`[[xref:CNX_Chem_01_02_StatesMatt]]` and `[[term:Fast efni|term-00002]]`, under a second, rendered
copy of the same text. The colour highlighting (`marker-highlight.js`) helps, but a teacher can still
break a marker, and the codes make a sentence hard to read. Target: a contenteditable field (or an
editor library) where terms, emphasis, sub/superscript are formatted text and xref/link/docref/maths/
media are **atomic chips** (movable and deletable whole, not editable inside). The preview already
renders these, so a rendering exists to start from.

### 5.2 Constraints the plan must respect (all from CLAUDE.md or the code)

- **The stored format does not change.** The editor serialises back to exactly the bracket-marker text
  the pipeline reads today; see the `inline-markers` skill. Never invent a construct CNXML lacks.
- **Round-trip proof, by value.** For every segment in at least the chemistry corpus:
  `parse → editor model → serialise` must equal the input byte for byte when nothing is edited. Use a
  sentinel/value comparison (CLAUDE.md "A COUNT CANNOT SEE A SUBSTITUTION THAT DID NOT HAPPEN"), with a
  positive control that the harness can detect a dropped marker.
- **Existing guards stay in force:** `marker-integrity.js`, `segment-validation.js`, the bracket-body
  check, `segment-save-state.js`, `saveRetry.js`, `tabGuard.js`, draft recovery.
- **Research capture.** `activity-ticks.js` and the research events measure editing work. A new input
  surface must produce the same events with the same meaning, or the change must be agreed with [USER]
  as a protocol change. Study units, freeze markers and consent rules in CLAUDE.md § Purpose apply.
- **E2E specs target today's DOM and texts** (`server/e2e/`). Budget for updating them; CI's E2E job is
  separate from `npm test`.

### 5.3 Suggested shape of the work

1. Spike (1–2 days): pick contenteditable-by-hand vs a small editor library; prove the round trip on
   the whole chemistry `02-mt-output` + `02-mt-fable` corpus with zero diffs.
2. Build behind a per-user or per-book switch, defaulting to the Phase B textarea, so launch is never
   blocked by it.
3. Keyboard and screen-reader pass on the chip model (chips need names, e.g. "Tilvísun í mynd 1.4").
4. Trial with [USER] and one teacher before turning it on by default.

### 5.4 Go/no-go

Set a date a few days before launch. Go only if: the round trip is clean on the corpus, all existing
save/integrity guards pass with the new surface, research events match, E2E is green, and [USER] has
tried it. Otherwise ship Phase B's improved textarea (§4.4) and turn the rich editor on shortly after
launch through the same switch.

## 6. Phase D: after launch

- Book-like rendering of structure: learning objectives as a list, examples in boxes, figures as small
  images with their captions.
- Translation-memory suggestions inside the open paragraph ("Svipaðar þýðingar"), replacing the blank
  search box.
- Text-size setting in Um mig. Dark-theme contrast pass.
- Glossary page for editors: lead with search and results; fewer summary cards.
- Phone/tablet: at 390 px the editor overlaps; a "best on a computer" notice at minimum, a tablet check.
- **Watch two or three teachers** fix one paragraph and mark a section done, unaided, about 20 minutes
  each. Fold what you see into the next round.

## 7. Questions for [USER] the plan should carry, not answer

1. Is "Flokkur" (category of change) required on every edit?
2. Do any study materials quote "Staðfesta upphafstexta" or other labels being renamed?
3. The menu name for the segment editor ("Mín verkefni", "Þýðingar", or other).
4. Which teacher(s) can try Phase C before it is switched on by default?
