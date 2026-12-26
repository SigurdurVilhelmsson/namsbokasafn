# Editor Guide — Námsbókasafn

Welcome to the Námsbókasafn translation team! This visual guide walks you through everything you need to know to start reviewing and editing translations of OpenStax textbooks into Icelandic.

> **Also see:** [Pass 1: Linguistic Review](../editorial/pass1-linguistic.md) and [Pass 2: Localization](../editorial/pass2-localization.md) for detailed editorial guidelines.

> **About the screenshots:** the login page was retaken on 2026-12-24, and the other eight on
> 2026-12-25. All were taken on a local server, with test users and test data. Where a screenshot and
> the text disagree, the text describes the current server.

---

## 1. Getting Started

### What is Námsbókasafn?

Námsbókasafn ("Textbook Library") is an editorial platform for translating open-source OpenStax textbooks into Icelandic. The workflow has two review passes:

| Pass       | Name              | Purpose                                                                                     |
| ---------- | ----------------- | ------------------------------------------------------------------------------------------- |
| **Pass 1** | Linguistic Review | Fix grammar, accuracy, and terminology in the starting text                                 |
| **Pass 2** | Localization      | Adapt for Icelandic students: convert units, replace cultural references, add local context |

The translation pipeline flows like this:

```
Starting text → Pass 1 (Faithful Translation) → Pass 2 (Localized Version)
```

The starting text is machine translation. In some books an AI has also reviewed it before you
see it; the editor calls that text _upphafstexti_ and tells you which kind you have (see
[Starting Text](#starting-text)).

### Your Role as an Editor

The system has three roles. Your profile page shows yours by its Icelandic name:

| Role        | Icelandic name    | What it can do                                                                           |
| ----------- | ----------------- | ---------------------------------------------------------------------------------------- |
| Editor      | **Yfirlesari**    | Review and edit text segments (Pass 1), look up terms, track progress                    |
| Head editor | **Aðalritstjóri** | Also approve or reject edits, localize (Pass 2), assign chapters, and set a book's terms |
| Admin       | **Stjórnandi**    | Everything, plus managing users and books                                                |

You can open any module, but the editor accepts a save only:

- in a book that is open for editing. Elsewhere the answer is „Þessi bók er ekki opin til ritstjórnar.“
- where a book requires chapter assignments, in a chapter assigned to you. Otherwise the answer is „Þér hefur ekki verið úthlutað þessum hluta bókarinnar (Kafli N, …).“ Head editors make assignments under **Úthlutanir**.

### Logging In

1. Go to the editorial portal (your admin will give you the URL)
2. You will see the login page:

![Login page](screenshots/01-login.png)

3. Click **"Skrá inn með Microsoft"** (Sign in with Microsoft)
4. Sign in with your school Microsoft account
5. After successful login, you land on the home page (**Heim**) — or, if you were sent to the login page from another page, back on that page

> **Note:** Your role is assigned by an administrator. If your profile page (**Um mig**) says
> **Þú ert gestur** (you are a guest), the system has no account for you yet: you can look
> around but not change anything. Contact your admin.

---

## 2. The Interface

### Dashboard

After logging in, you land on the home page (**Heim**). It greets you by name and tells you how many tasks you have.

![Home dashboard](screenshots/02-home.png)

The dashboard displays:

- **Núverandi verkefni** (current task), with a button to start working, and **Næst á dagskrá** (what's next)
- **Halda áfram** (continue): a button that takes you to the next unhandled segment after the one you last worked on, or to the chapter's list of modules when that module has none. It says how many segments are left in the chapter. It appears once you have edited or confirmed text in a chapter assigned to you that still has some left
- **Kaflarnir þínir** (your chapters): the chapters assigned to you, each with its title, the number of segments handled, and a link that opens that chapter in **Þýðingar**. The list does not appear when no chapter is assigned to you
- **Statistics**: editors see work finished this week (_Kláruð í vikunni_), work awaiting review (_Bíður yfirlestrar_) and their term proposals (_Orðatillögur_: earlier proposals only, since Orðasafn no longer takes new ones); head editors and admins see what awaits their decision and what is approved but not yet published
- **Nákvæmt yfirlit** (detailed view): your submissions awaiting review, edits sent back to you with the reviewer's note (_Breytingar óskast_), your term proposals, and your recent activity
- **Stillingar** (Settings): choose which kinds of notification you get, in the app and by email (email is sent only when the server is set up for it)

### Navigation Sidebar

The sidebar on the left is your main navigation. The sections visible depend on your role:

**Everyone who is signed in sees:**

- **Heim** (Home) — Your dashboard
- **Þýðingar** (Translations) — The segment editor for Pass 1
- **Framvinda** (Progress) — Translation progress overview
- **Orðasafn** (Terminology) — A read-only lookup of the project's terminology

**Head editors and admins also see a Yfirlestur (Review) section:**

- **Yfirlestrar** (Reviews) — A list of the modules with edits waiting for a decision (book, chapter, section, how many, the oldest), oldest first; each opens the module filtered to those edits
- **Staðfærsla** (Localization) — The localization editor for Pass 2

**They also see a Stjórnun (Administration) section:**

- **Bókasafn** (Library), **Úthlutanir** (Assignments) and **Orðasafn bókar** (the book's own glossary); admins also see **Stjórnandi** (Admin panel)

**At the bottom:**

- **Um mig** (About me) — Your profile, and a button that switches between light and dark mode
- **Leiðbeiningar** (Guide) — This guide
- **Ábendingar** (Feedback) — Submit feedback about translations

---

## 3. Pass 1: Segment Editor (Linguistic Review)

The segment editor (**Þýðingar**) is where you will spend most of your time. It displays individual text segments (paragraphs, headings, list items) so you can review the starting text and correct errors.

> **Goal:** Create a _faithful translation_ — natural, accurate Icelandic that closely represents the source text. Do NOT localize (that happens in Pass 2).

### Selecting a Module

1. Navigate to **Þýðingar** in the sidebar
2. Click your chapter under **Kaflarnir þínir** (your chapters). It holds the chapters assigned to you, and does not appear when there are none
3. To open another chapter, or if that list does not appear, select a **book** (_Bók_, e.g. "Efnafræði 2e" for Chemistry) and a **chapter** (_Kafli_) in the boxes
4. You will see the modules in the chapter (_Einingar í kafla_) — click one to start editing

![Segment editor — selecting a module](screenshots/03-editor-select.png)

Each module card shows status badges, such as:

- **EN** — English source segments exist
- **Vélþýðing** — The module has been machine-translated. In chemistry it says **Upphafstexti** (starting text): an AI has reviewed the machine translation
- **Ritstýrt** / **Staðfært** — The module has been edited / localized
- **⚠ N** — The automatic machine-translation check flagged N segments (not shown on a module whose starting text an AI has reviewed)

Each module card and chapter card states how many segments are handled, that is, edited or confirmed.

### Starting Text

Above the table, the module line ends with the module's source (_Heimild_). It tells you what
text you are editing:

| Heimild                                     | What you are editing                                                                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vélþýðing**                               | Machine translation, as the translation service returned it                                                                                     |
| **Upphafstexti, yfirfarinn af gervigreind** | Machine translation that an AI has reviewed, which the editor calls _upphafstexti_. The machine translation itself is kept unchanged underneath |
| **Ritstýrt — bein þýðing**                  | A faithful translation already approved in an earlier review                                                                                    |

When the source is _upphafstexti_, the editor's messages follow it: they refer to the _upphafstexti_
instead of the machine translation. The confirm button reads **✓ Staðfesta** (Confirm) in both cases.

**Meaning flags.** Where the AI review changed what a segment means, the segment shows:
„⚠ Gervigreindin breytti merkingu þessa bútar. Berðu hann saman við enska textann.“ Click
**Sýna hvað breyttist** (Show what changed) to see the text before and after the AI review
(_Fyrir yfirferð gervigreindar → eftir yfirferð_) with the changes marked. The comparison is
read-only. Check such a segment against the English with particular care. Flags appear only once
an editor assigned to the chapter has opened the module, and not on segments that already held an
edit at that point.

### Editing Segments

After clicking a module, the editor loads all segments in a table:

![Segment editor — editing segments](screenshots/04-editor-segments.png)

- **Enska (frumtexti):** English source text (read-only)
- **Íslenska (þýðing):** Icelandic translation
- Under the Icelandic text are the segment's status and the buttons **✓ Staðfesta** (confirm) and **Breyta** (edit). The buttons appear when you point at the row or reach it with the keyboard; on a touch screen they always show

**Flýtilyklar** (keyboard shortcuts) above the table has a short list of the keys.

The toolbar at the top shows the module's title, how many segments are left (_N af M eftir_, N of M left) and whether anything is unsaved. It stays in place as you scroll, except in a small window or on a phone. Its buttons:

- **Leita** (Search) — the term lookup and the search of earlier translations
- **Sía** (Filter) — by what to show (_Sýna_), by status (_Staða_: unchanged, unreviewed, edited, approved, confirmed, rejected, in discussion) and by category (_Flokkur_). It also has shortcuts with counts, such as _3 bíða_ (3 waiting); click one to see only those segments. While a filter is on, the button says so, for example _Sía (1)_, and **Sýna alla búta** (Show all segments) turns the filters off
- **Forskoða** (Preview) — preview the module
- **Umsjón** (Management) — head editors and admins only
- **Merkja sem lokið** (Mark as done)

**To edit a segment:**

1. Click **Breyta** (Edit) in the segment's row
2. Make your correction. The text box takes the place of the saved text while the row is open. Below it are the buttons **Feitletra** (bold, Ctrl+B), **Skáletra** (italic, Ctrl+I), **Hugtak** (term), **Undirstrika** (underline), **Lækka** (subscript) and **Hækka** (superscript). If the text has formatting markers, how it will look is shown at the bottom. Ctrl+Z takes a format off again, and so does a second press of the same button.
3. Optionally select a **category** for your edit (_Flokkur (valkvætt)_). The list explains each one, and you may leave it out:
   - **Hugtök** (terminology) — Term replacement or standardization
   - **Nákvæmni** (accuracy) — Factual correction or mistranslation fix
   - **Læsileiki** (readability) — Grammar, spelling, or clarity improvement
   - **Stíll** (style) — Tone or style adjustment
   - **Úrfelling** (omission) — Missing content added back
4. Optionally add an **editor note** (_Athugasemd (valkvætt)_) explaining your change
5. Click **Vista** (Save), or press Ctrl+S

> **Saving:** your edit reaches the server only when you save it. Until then the browser keeps a
> local draft every few seconds, so a closed tab can be recovered, but nobody else sees it.

**If the starting text is already right**, click **✓ Staðfesta** instead of editing. It marks the segment as checked; you can undo it.

**Keyboard shortcuts** (on a Mac, Cmd instead of Ctrl):

| Keys             | What they do                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ctrl+S           | Save the open edit                                                                                                                                                                                                                                                                                                                                                                                     |
| Ctrl+Enter       | Save the open edit and open the next segment that has no edit or confirmation yet, skipping rows the filters hide. If the text is unchanged, nothing is saved, and the editor points you to Ctrl+Shift+Enter instead. Head editors and admins: outside an edit box, it moves to the next edit you may approve, without approving anything.                                                             |
| Esc              | Close the term box, an open toolbar menu or **Meira**, if one is open. Otherwise: Throw away unsaved text (the editor asks first); press again to close the edit pane                                                                                                                                                                                                                                  |
| Enter            | Opens the highlighted segment for editing, or the one you clicked. It does nothing while a field, button or list is active.                                                                                                                                                                                                                                                                            |
| Ctrl+Shift+Enter | Confirm and move on: confirms the highlighted segment's starting text and moves to the next one that can be confirmed. If no segment is highlighted, the first press highlights the next one. Segments that already have an edit or a confirmation are skipped. If you are in an open segment, that segment is the one confirmed, unless it holds unsaved text. Segments the filters hide are skipped. |

### Formatting Markers

Some text carries markers in double brackets, such as `[[i:…]]` or `[[xref:…]]`. They come from
the English and carry its formatting, links and cross-references, so keep them in your
translation. The editor checks them when you save:

- **Ekki hægt að vista:** (cannot save) — the save is refused, for example when a marker from the English is missing („Merkið [[… vantar … má ekki fjarlægja.“), a marker is not closed, or a space follows the marker's colon
- **Athugið:** (note) — the editor warns you, for example when there are fewer formatting markers than before, and asks whether to continue

### AI Terminology Suggestions (GG)

The editor can also show AI terminology suggestions, marked **GG** (_Tillaga gervigreindar_, AI
suggestion). They appear only in the research study's book, only while that book's modules start
from plain machine translation, and only after an admin has switched them on for the book (on
**Úthlutanir**). A module whose source is _upphafstexti_ never shows them, because the
suggestions were made for the machine translation, not for the text you see.

Where they do appear, the old word is struck through with the new one beside it. **✓ Nota** (Use)
puts the changes into your edit on the screen only, and nothing is sent until you click
**Vista**. **✗ Hafna** (Reject) hides the suggestion on that segment for everyone. Judge each one
like any other change.

**Other help in the editor:**

- **Term lookup** (_Fletta upp hugtaki…_, under **Leita**) — look up a term in the book's glossary without leaving the page, and click a result to insert the Icelandic word into the open edit box (Ctrl+Z takes it out again); with no box open, the word is copied instead (see [Terminology in the editor](#terminology-in-the-editor))
- **Search of earlier translations** (_Leita í fyrri þýðingum…_, under **Leita**) — see how similar wording was translated before, in approved translations
- **Þegar samþykkt í …** — the same text was already approved elsewhere; **Nota þessa þýðingu** reuses it
- **Beita víðar** (under **Meira** in an open segment) — apply your translation to identical segments in the book, only in chapters you hold (the question names them)
- **Forskoðun** (Preview, under **Forskoða**) — see how the module will look to readers. The preview shows the text as it was last prepared for the web. Changes you have saved show there only once they have been written to files. Exercises, the summary and the key equations are not shown in the preview.

### What to Fix (and What to Leave)

| Do                              | Do Not                                  |
| ------------------------------- | --------------------------------------- |
| Fix grammar and spelling        | Convert units (miles, Fahrenheit, etc.) |
| Improve word choice for clarity | Change cultural references              |
| Ensure natural Icelandic        | Add Icelandic examples                  |
| Check terminology consistency   | Remove or add content                   |
| Verify technical accuracy       | Localize anything                       |

### Lines That Recur (Efnafræði 2e)

Two lines appear in most of this book's modules, and the starting text does not always translate
them the same way. Always use this translation:

| English                                          | Translation                     |
| ------------------------------------------------ | ------------------------------- |
| By the end of this section, you will be able to: | Í lok þessa kafla muntu geta:   |
| Chemistry End of Chapter Exercises               | Efnafræði – æfingar í lok kafla |

If the line already reads like this, confirm it like any other segment. Otherwise correct it once
and choose **Beita víðar** (under **Meira** in an open segment). Identical lines in the chapters
you hold then get the same translation, and they go to review like any other edit. Lines someone
else has already edited are skipped. It is easiest to copy the second line from the table, because
its dash is – and not -.

### When You Finish a Module

Your edits go to review as soon as you save them; there is no separate step to send them. Head editors find them under **Yfirlestrar**.

When you have reviewed all segments in a module:

1. Click **"Merkja sem lokið"** (Mark as done) and confirm
2. The editor records that you finished; beside the button you see **Merkt sem lokið** with the date and time
3. You can keep editing the module afterwards, and click the button again later

If the module has unsaved text, save it or throw it away first. You can follow your edits that await review on the home page: **Nákvæmt yfirlit → Bíður yfirlestrar**.

A Head Editor then marks each edit:

- **Samþykkja** (Approve)
- **Hafna** (Reject), with a reason
- **Ræða** (Discuss), with a topic for discussion

A note from the Head Editor reaches you on the home page under **Breytingar óskast**, with a
**Laga** (Fix) button. When an edit is marked **Ræða**, its row in the editor shows a
**💬 Umræða** (Discussion) button: it opens the Head Editor's topic and the replies so far, and
you can answer there with **Senda svar** (Send reply). The window also shows the English and the
proposed words, marked against the text now served. Replying does not change the edit's
status — the Head Editor still decides. An edit that has a discussion cannot be deleted; revise
it instead.

In the editor, a row with your edit that was rejected or marked **Ræða** also shows you who
returned it (_Hafnað af …_, Rejected by …, or _Spurning frá …_, Question from …), the note, and
the words you proposed, marked against the text now served. **Nota þessa þýðingu** (Use this
translation) puts those words back in the box, so you can correct them instead of typing them
again. A Head Editor does not get **Opna aftur** (Reopen) on such a row with their own edit: it
would clear the note.

### For Head Editors

- **The review bar.** Above the table, _Yfirlestur: N breytingar bíða samþykktar_ counts the edits waiting for you. **Samþykkja allar N** (Approve all N) approves every waiting edit visible in the table, after asking you to confirm; the edits it leaves out are named.
- **Your own edits.** In the research study's book nobody approves their own edit, admins included: another head editor approves it (_þín eigin breyting, sem annar aðalritstjóri samþykkir_).
- **Vista + Birta** (Save + Publish, under **Umsjón**) writes the approved edits and renders the module's pages. If it fails, **Sýna úttak** (Show output) shows what the tool printed, and **Fela úttak** hides it again; send that output to the admin.
- **Assignments.** In the research study's book you hold assignments for the chapters you edit, like an editor. A chapter can be assigned to someone only once they have a research-consent decision and a signed licence clause on record. **Úthlutanir** says which one is missing.

---

## 4. Pass 2: Localization Editor

After Pass 1 produces a faithful translation, Pass 2 adapts it for Icelandic students. This is a separate editor designed for cultural adaptation, opened from **Staðfærsla** in the sidebar (head editors and admins). A module can be localized only once it has an approved faithful translation.

### Opening the Localization Editor

1. Navigate to **Staðfærsla** in the sidebar
2. Select a book and chapter
3. Click a module to start

![Localization editor — module selection](screenshots/05-localization.png)

The localization editor has two tabs at the top:

- **Staðfærsluritill** — The editor view, with a collapsible **Leiðbeiningar** (Guidelines) panel
- **Yfirlestur á staðfæringu** — Pattern-based localization suggestions for a section (_Skanna_), which can be accepted or rejected, and the localization log

When a book requires localization review, head editors also see a panel of pending localization edits (_Staðfærsla í bið_) to approve or reject.

### Three-Column Layout

When a module is loaded, the editor shows three columns:

- **Enska (viðmið):** English source (reference)
- **Trú þýðing (Pass 1):** Faithful Icelandic translation (read-only, with an **Afrita** (Copy) button)
- **Staðfært:** Localized version (editable)

### Types of Localization

Each segment row has a category picker (**Flokkur…**). Choose the type that fits your change; it is saved together with the change, then shown as a badge on the row and used by the category filter:

| Type                                           | Example                                     |
| ---------------------------------------------- | ------------------------------------------- |
| **Einingabreyting** (unit conversion)          | Fahrenheit → Celsius, miles → km            |
| **Menningarleg aðlögun** (cultural adaptation) | American holidays → Icelandic equivalents   |
| **Dæmaskipti** (example replacement)           | US-specific examples → local context        |
| **Snið** (formatting)                          | Style adjustments for Icelandic conventions |

### Saving Work

- Save a segment with its **✓** button (tooltip _Vista bút_)
- Use **"Vista allt"** (Save All) to save all changes at once
- The editor also saves your work automatically every minute
- **Breytingasaga** (change history) shows a segment's earlier versions and can restore one

---

## 5. Terminology

### The Terminology Lookup (Orðasafn)

**Orðasafn** (Terminology) in the sidebar is a lookup of the project's shared terminology.
Everybody can search it and export terms, and nobody can edit a term there. Only head editors and
admins can import terms, so only they see the **Flytja inn** button. The page says so: „Þetta orðasafn
er til uppflettingar: allir geta leitað í því og flutt hugtök út, en aðeins aðalritstjórar og
stjórnendur geta flutt hugtök inn. Hugtök bókar ákveða aðalritstjórar í Orðasafni bókar. Spurningum
um hugtök má beina til aðalritstjóra.“

![Terminology page](screenshots/06-terminology.png)

The terminology page provides:

- **Search bar** — Search by English or Icelandic term
- **Filters** — Filter by book, subject (_Fag_), status (_Staða_) and origin (_Uppruni_)
- **Statistics** — Headwords and translations, approved, pending, under discussion, and needs-review counts
- **Term table** — English term, Icelandic translation, subject, status and origin
- **Term details** — A term's translations, their status and any earlier discussion, read-only
- **Flytja út CSV** — Download the list

### Searching for Terms

1. Type the English or Icelandic term in the search bar
2. Optionally filter by book, subject, status or origin
3. Click **"Leita"** (Search)

### Terminology in the editor

In Pass 1, the term lookup box (_Fletta upp hugtaki…_) answers from **the book's glossary**: the
terms the book's head editors have set and, apart from those, the project's terminology for the
book's subject. A result shows the English and the Icelandic term, with **✓** on the term the book
uses. Where two answers are equally good, both are listed. Click a result to insert the Icelandic
word into the edit box. _Ekkert fannst_ means nothing was found.

Highlighted terms in the text open a popup with their translations and a link to Orðasafn
(_Opna í orðasafni →_). If you think a term is wrong or missing, tell a head editor.

### The Book's Glossary (Orðasafn bókar)

Head editors and admins set a book's own terms on **Orðasafn bókar** (in the Stjórnun section),
for the books they are head editor of. A change there affects only that book: its editors' term
lookup and the book's glossary export. The page has:

- **Fletta upp** (Look up) — what the book uses now for an English word (_Bókin notar nú: …_)
- **Lag bókarinnar** (the book's layer) — the book's own entries; **Útilokanir** (exclusions) — words excluded from the book
- **Saga** (history) — every change; **Verkefnalisti** (worklist)

To change a term, use **Setja þýðingu bókar** (set the book's translation), or **Útiloka orðið** /
**Útiloka línu** to exclude a word or a single row. Each change needs a reason (_Ástæða_); a source
(_Heimild_) is optional. **The reason and the source are published** in the project's public
record (`book-glossary.json` on GitHub), signed „aðalritstjóri“ rather than with your name. Do not
quote a rejected Íðorðabankinn term in the reason.

---

## 6. Tracking Progress

The **Framvinda** (Progress) page gives you an overview of translation progress across all chapters.

![Progress dashboard](screenshots/07-progress.png)

The page shows:

- **Summary statistics** — Modules finished, segments approved, segments in progress, and overall progress
- **Þarfnast skoðunar** (Needs attention) — Modules awaiting review, edits in discussion, and chapters with rejected or pending edits
- **Chapter list** — Each chapter with a progress bar showing how far along the editing is

Click a chapter to open its overview (_Kaflayfirlit_), with the status of each module. A third tab, **Tímalína**, shows a timeline.

---

## 7. Other Pages

### Profile

Visit **Um mig** to see and update your account information: name, email (read-only), school, subject, a short description, your role, and when you last signed in. Below the form is a link to **Þátttaka í rannsókn** (research participation).

![Profile page](screenshots/08-profile.png)

### Research Participation

The editing of one book is also part of a research study of the editing workload. The page
**Þátttaka í rannsókn** (linked from **Um mig**) shows your decision about taking part:

- Until the study's consent text is published, it says „Samþykkistexti rannsóknarinnar hefur ekki verið birtur enn. Ekkert er skráð.“, and nothing is recorded.
- If you take part, the page says so and offers **Draga samþykki til baka** (Withdraw consent). Its confirmation explains what is deleted and that this cannot be undone.
- While your active time is being recorded for the study, the editor shows the line „Virkur tími er skráður vegna rannsóknar.“, which links to this page.

What the study records, and how, is set out in its consent text.

### Feedback

The **Ábendingar** (Feedback) page is a public form — no login needed — for reporting problems with or suggesting improvements to published content.

![Feedback form](screenshots/09-feedback.png)

You can submit feedback about:

- An error in a translation or its meaning
- A technical or display problem
- An improvement to the content
- Anything else

---

## 8. Tips and Troubleshooting

### "I don't know how to translate this term"

1. Use the term lookup in the editor (_Fletta upp hugtaki…_), or search **Orðasafn**
2. If the term is not there, or you doubt it, ask a head editor
3. Head editors decide the book's terms in **Orðasafn bókar**

### "The starting text is very wrong"

That is expected! Your job is to fix it. Do not hesitate to rewrite entire sentences if needed. Categorize the edit as **Nákvæmni** (accuracy) or **Læsileiki** (readability).

### "The starting text is already right"

Click **✓ Staðfesta** so the segment counts as checked.

### "I can't save"

- „Þessi bók er ekki opin til ritstjórnar.“ — the book is not open for editing
- „Þér hefur ekki verið úthlutað þessum hluta bókarinnar …“ — the chapter is not assigned to you; ask a head editor
- **Ekki hægt að vista:** — a formatting marker is missing or broken (see [Formatting Markers](#formatting-markers))

If a module will not open and the editor says „Texti gervigreindar fyrir þessa einingu fannst ekki og ekki er hægt að opna hana.“, tell the admin.

### "I found a structural or formatting error"

- If it is in the translation text, fix it and categorize as **Læsileiki** (readability)
- If it is a rendering problem (broken layout, missing images), report it to the admin

### "I disagree with a previous terminology decision"

- Follow the existing decision for consistency
- Raise the issue with a head editor, who can change the book's term in **Orðasafn bókar**
- Do not change established terminology without approval

### Getting Help

1. **Translation questions** — Ask a head editor
2. **Terminology questions** — Ask a head editor
3. **Technical problems** — Contact the admin
4. **General questions** — Ask at the team meeting

---

## Quick Reference

| Task                       | Where to Go                                                          |
| -------------------------- | -------------------------------------------------------------------- |
| Edit translations (Pass 1) | **Þýðingar** (Translations)                                          |
| Mark a module as done      | **Merkja sem lokið** in **Þýðingar**                                 |
| See edits awaiting review  | **Yfirlestrar** (Reviews) — head editors and admins                  |
| Localize content (Pass 2)  | **Staðfærsla** (Localization) — head editors and admins              |
| Look up terms              | _Fletta upp hugtaki…_ in **Þýðingar**, or **Orðasafn** (Terminology) |
| Set a book's terms         | **Orðasafn bókar** — head editors and admins                         |
| Assign chapters            | **Úthlutanir** (Assignments) — head editors and admins               |
| Check progress             | **Framvinda** (Progress)                                             |
| Research participation     | **Þátttaka í rannsókn**, from **Um mig**                             |
| Submit feedback            | **Ábendingar** (Feedback)                                            |
| View your profile          | **Um mig** (About me)                                                |

---

_Welcome to the team! Don't hesitate to ask questions — we're all learning together._
