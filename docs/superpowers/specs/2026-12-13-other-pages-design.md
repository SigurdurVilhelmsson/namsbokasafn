# The other pages: Heim, Yfirlestrar, Framvinda, Úthlutanir and the preview (IR-21 to IR-30, and the rest of IR-19)

> **Proposed 2026-12-13, and approved by [USER] on 2026-12-19, all as recommended in §6: yes to questions 1 to 5 and 8;
> question 6, the Aðlögun link, waits until after the study; question 7, the grey, now, as the last change; the wordings
> and my calls as written. Nothing in it is built yet.** Status lives in the register
> (`docs/plans/2026-07-21-post-item17-followup-campaign.md`). On 2026-12-12 [USER] moved IR-21 to IR-30 to before the B1
> freeze, with Pass 1 always first. This follows
> [the first design](2026-12-13-pass1-rows-box-keys-design.md) (IR-01 to IR-09, and IR-12) and
> [the second](2026-12-13-pass1-messages-undo-returned-rows-design.md) (IR-10, IR-11, IR-13 to IR-19).

## 1. What this one is for

Ten cards about the pages around the editor, and the half of IR-19 that belongs on Heim. Most are small, and most stand
alone.

**The three designs do not all fit.** The work here is about eight days, and the second design is about eight more. The
first gives no estimate of its own, and it comes before both. Nine days are left until 22 December, and fifteen until 28
December. So with Pass 1 first, as you ruled, little of this design is likely to be in by 22 December, and perhaps its
first rows by 28 December. Section 5 puts everything in one order, so you can stop anywhere.

## 2. What people will notice

**IR-22. Úthlutanir saves only when you press "Vista".** Today a choice in the box is saved at once, and an arrow key is
enough to empty a chapter or give it to somebody else. With the change, "Vista" and "Hætta við" stand beside the box while
the choice differs from what is saved. After a replacement, the message names who held the chapter before. This has to be
live before you assign the chapters.

**IR-26. Each chapter stands once in the chapter box.** A link from Heim fills the box three times today: 67 lines, 44 of
them repeats.

**IR-21. Heim lists every returned row, and counts only what you can decide.**

- Today Heim reads the 20 newest decisions and only then looks for returned rows among them. After 20 approvals, an older
  returned row is gone from Heim.
- "Engin verkefni í dag – vel gert!" can stand there while something waits. With the change it shows only when nothing
  does.
- The number of edits to decide leaves out your own edits and books you do not head. "Bíður yfirlestrar" no longer stops
  at 50.
- A returned row you have since confirmed leaves the list.

**IR-19, the rest. An answer reaches the person who asked.** Today the answer to a reviewer's question is shown only
inside the unit. Heim gets a list for the person who asked, with the first words of each answer, who wrote it (by the
name Heim shows today, which is the sign-in address) and a link to the row.

**IR-30. "Forskoðun" shows the pictures.** They are missing today because the page asks for them at the reader site's
address. The preview still leaves out the exercises, the summary and the key equations, so 891 of the 1,149 pictures can
be seen there.

**IR-24. You see how far each section has come.** The section cards and Heim's chapters show the same count as the unit:
"12/202 bútar afgreiddir". In plain grey, with no green, because a row that was sent back also counts as handled.

**IR-28. One name for each section, and numbers that agree.**

- A section is called "9.1 Gasþrýstingur" on the cards, in Yfirlestrar, in Heim's lists and on Framvinda, instead of its
  id or the book's English title.
- Six chapter titles in the menus change to the ones the chapters themselves show, for example "Varmefnafræði" → "Varmaefnafræði".
- Framvinda counts confirmed rows in its bars and percentages. It never shows 100% while a row is left. Its three English
  lines become Icelandic.

**IR-25. "Til baka" from a review goes back to the list of reviews,** which is fetched again.

**IR-29. The theme button works on four more pages** (Úthlutanir, Orðasafn bókar, Þátttaka í rannsókn and Framvinda). The
section cards can be opened with the keyboard. The faint grey text can be made readable, if you say yes (question 7).

**IR-27. Heim is calmer for head editors.** The management part is folded to one line, with everything one click away.
"Kafli -1" becomes "Viðaukar".

**IR-23. "Leiðbeiningar" is in the menu** and opens the guide in a new tab.

## 3. What stays, and what is left out

- **No names in the list of reviews (IR-25).** Plain editors can open that list too, and would see who edited what.
- **No "done" mark in the list of reviews (IR-25).** The card suggested one. The design you approved on 17 November names
  exactly that as something not to build. Who pressed the button still shows in the team's activity feed, on Heim and on
  Framvinda. With IR-27 the one on Heim is one click further away.
- **The line about consent on Heim (IR-23) waits for the consent text itself** (G1.4). Today it would lead to a page that
  says nothing is recorded.
- **Úthlutanir does not ask "are you sure?".** The question would come at every arrow press.
- The preview shows the text as it was last prepared, never what you just saved. References still show "?". It looks
  plainer than the reader site.
- Pass 2's headings, Bækur, Stjórnandi, the management part of Heim, the glossary worklist, the activity lines, notices
  and e-mails keep today's names until after the study.
- In Úthlutanir, a choice that was not saved is dropped without a question when you leave the page or change book.
- A title that an editor changes shows in the lists only after saving to files, which is on hold for chemistry.
- The other books keep the titles they have today.

## 4. What the study sees

- **Nothing new is recorded, and no recorded field changes.** No migration.
- Only the editor and Orðasafn bókar are timed. What reaches them goes in before the first unit, or waits until after the
  study. The table in section 5 says which.
- IR-22 protects the study the most: a plain editor who loses a chapter by mistake cannot save in it, and the time of a
  head editor who does is filed under another heading.
- A preview that is more useful can move a little time from active to lookup, as the protocol defines them.
- With IR-24 and IR-28, people see a unit's size, progress and title before they open it.
- The B1 calibration has to pass again on `main` after the last change.

## 5. One order for all three designs

Pass 1 comes first, as you ruled. The days are estimates from reading the code, tests included, and can be wrong in
both directions.

1. The first design.
2. The second design, all nine rows.
3. This design, in the order below.

**I ask for three exceptions (question 1).** IR-26 goes in just before the second design's IR-15 (its row 5), because
both use the same few lines that run when the page opens. IR-22 and IR-21 go in before the second design's rows 7 to 9:
the first decides who holds which chapter, and the second tells editors that nothing waits when something does.

| Order | What                                                | Work                  | On a timed page? | Why here                                                                              |
| ----- | --------------------------------------------------- | --------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| –     | IR-26, the chapter box                              | 1 to 2 hours          | yes              | Just before the second design's IR-15                                                 |
| 1     | IR-22, "Vista" in Úthlutanir                        | half a day            | no               | Has to be live before you assign the chapters                                         |
| 2     | IR-21 with the rest of IR-19                        | 1.5 to 2 days         | no               | The only fault here that says nothing is left when something is                       |
| 3     | IR-30, pictures in the preview                      | 4 to 6 hours          | yes              |                                                                                       |
| 4     | IR-28, the numbers on Framvinda                     | half a day            | no               | Gives the count that row 6 uses                                                       |
| 5     | IR-28, the names, chapter titles first              | 1 to 1.5 days         | yes              | Row 6 puts chapter titles on Heim; six in the data file differ from the chapters' own |
| 6     | IR-24, the count on the cards and Heim              | 1 day                 | yes              |                                                                                       |
| 7     | IR-25, "Til baka"                                   | half a day            | yes              | Changes the same file as both Pass 1 designs                                          |
| 8     | IR-29, the theme button and the cards by keyboard   | half a day            | yes              |                                                                                       |
| 9     | IR-27, the folded part, "Viðaukar", only your books | half a day            | no               |                                                                                       |
| 10    | IR-23, the menu line                                | 1 to 2 hours          | yes              | Until then the address can be sent to the editors                                     |
| 11    | IR-29, the grey                                     | 2 hours               | yes              | Last, so it can be judged on the finished pages                                       |
| 12    | IR-27, the Aðlögun link                             | 1 hour, and the guide | yes (the menu)   | Needs new guide text, not written yet                                                 |

What misses the date: a "yes" row waits until after the study. A "no" row could also come later, between the freeze and
the end of the study, if you allow it.

**Approaches.** (1) This order, with the three exceptions, in five or six small branches, stopping when the date comes
(recommended). (2) The same order without the exceptions, exactly as ruled: IR-22 and IR-21 then wait until the whole of
Pass 1 is in, and may miss the date. (3) Only rows 1 and 2 of this design, and the rest after the study.

## 6. For [USER]

**Questions.** My recommendation is yes to each, except where it says otherwise.

1. May the three exceptions in section 5 go ahead of Pass 1: IR-26 before the second design's IR-15, and IR-22 and IR-21
   before its rows 7 to 9? You ruled that Pass 1 always comes first, so these are yours.
2. IR-21: may a returned row leave the editor's Heim when someone else has since edited the same row? Otherwise Heim leads
   to a row that shows no reason.
3. IR-19 and IR-21: may a question leave the author's Heim once they have answered it, when it goes to the asker's Heim
   at the same time? It comes back when the asker, or someone else, writes again.
4. IR-15 in the second design: may "Halda áfram við bút 61" mean the first unhandled row after your own last work in that
   unit? Then nothing needs to be stored, and it works in every browser. The second design now says this, pending your
   answer.
5. IR-27: may head editors stop seeing other books in the management part of Heim?
6. IR-27: may the Aðlögun link be hidden from head editors until a unit can be opened there? This changes your answer of
   14 November (answer 12), so I ask. I suggest leaving it until after the study, since the guide names the link in four
   places.
7. IR-29: the new grey now, after the study, or not at all? I recommend now, as the last change, answered together with
   the four status colours (o28). Today the grey has a contrast of about 2.2 to 3.1, and the standard is 4.5. The cost: it
   comes very close to the second text grey, and the quiet term warnings in Pass 1, which are quiet on purpose, become
   clearer.
8. IR-23: may the menu lead to the guide's page in the public repository? The editors then always see its newest version,
   so during the study the guide should change only by a noted decision.

**To decide after a count.** Without the limit, old returned rows come back on Heim. Some can be in a book or a chapter
that the editor can no longer change. Before IR-21 merges, two totals from production show how many: the returned rows by
book and status, and the number of them in a chapter their author no longer holds, as one number. Neither may be grouped
by chapter, because one person holds a chapter. A third total, of old review requests by book and status, shows whether
Framvinda's third line can ever appear.

**Wording to approve.** Everything else reuses text that the pages show today, except the guide text for IR-27's link,
which is written only if you answer yes to question 6.

| Where                                                   | Suggested text                                                                                                                                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IR-22, the buttons                                      | Vista / Hætta við                                                                                                                                                                                                       |
| IR-22, after a replacement: one person / more than one  | Úthlutun uppfærð. Fyrri yfirlesari: … / Úthlutun uppfærð. Fyrri yfirlesarar: …                                                                                                                                          |
| IR-19, the heading on Heim                              | Svör við spurningum þínum                                                                                                                                                                                               |
| IR-24, the count (the second design has the same one)   | 12/202 bútar afgreiddir                                                                                                                                                                                                 |
| IR-28, a section                                        | 9.1 Gasþrýstingur                                                                                                                                                                                                       |
| IR-28, a section without a number                       | Kafli 9, Inngangur / Viðaukar, Lotukerfið / Kafli 9, Lýsigögn kafla                                                                                                                                                     |
| IR-28, Framvinda's lines                                | 9.1 Gasþrýstingur: 1 hafnað / 9.1 Gasþrýstingur: 1 í umræðu / 9.1 Gasþrýstingur: bíður yfirlestrar                                                                                                                      |
| IR-27, the appendices                                   | Viðaukar í vinnslu án úthlutunar                                                                                                                                                                                        |
| IR-23, the menu                                         | Leiðbeiningar                                                                                                                                                                                                           |
| IR-30, when there is nothing to show (in English today) | Engin þýðing er tilbúin til forskoðunar í þessari einingu.                                                                                                                                                              |
| The guide, at Forskoðun (IR-30)                         | Forskoðun sýnir textann eins og hann var síðast undirbúinn fyrir vefinn. Breytingar sem þú hefur vistað sjást ekki þar fyrr en þær hafa verið færðar í skrár. Æfingar, samantekt og lykiljöfnur sjást ekki í forskoðun. |
| The guide, at Kaflarnir þínir (IR-24)                   | … hver með heiti sínu, fjölda afgreiddra textabúta og tengli sem opnar kaflann í **Ritli**                                                                                                                              |
| The guide, about the section cards (IR-24)              | Á spjaldi hverrar einingar stendur hve margir textabútar eru afgreiddir, þ.e. breyttir eða staðfestir.                                                                                                                  |
| The guide, the menu's lines (IR-23)                     | **Leiðbeiningar** — Þessar leiðbeiningar                                                                                                                                                                                |

**My calls, for you to correct.** "Kafli 9 — Gös" on Heim is the form the chapter menu uses today. The unit "Lýsigögn
kafla" keeps its name, and its heading in the editor gets the same one. The preview does not get the missing parts or the
reader site's styles before the study.

## 7. For the builder

Read from the code at `d966748d0`. Two readers traced each card, and the second tried to refute the first. Their full
texts are kept off-repo (`~/.cache/namsbokasafn-audit/2026-12-13-interface-design-3/trace.json`; IR-30 in
`…-design-2/trace2.md`). **Checked again by a second look at the code or the files:** the missing Icelandic section titles
(0 of 135 in chemistry's data file), the six chapter titles, the four theme pages, the two timed pages, the unescaped
section names on Heim, and that nothing calls `submitModuleForReview`. The other numbers are the readers'. The chapter
box was measured in a small model of the page, not in the page.

1. **IR-22** (`assignments.js`). The buttons' space is always reserved (`visibility`), so nothing moves and Tab skips
   them. Unsaved choices: a row's own entry goes on its save, a refusal or "Hætta við"; the others are put back after the
   redraw only if that chapter's holder is unchanged and the chosen line is not disabled; a change of book clears them.
   `loadAssignments` ignores an answer, and an error, for a book no longer chosen. `replaced` is a plain list here, not
   the shape Stjórnandi reads. Focus returns to the same row's box. `assignments.spec.js`'s `choose()` presses "Vista".
2. **IR-26** (`segment-editor.js`, the book box's `change`). One counter; each run takes its number just after
   `currentBook = bookSelect.value`, before the check for an empty book. `editorSessionIdBodies.test.js` pins the two
   lines above as neighbours. An older run stops after its wait, also after a failed request. Not in `bookSelector.js`.
3. **IR-21 and IR-19** (`dashboardReadModel.js`, `my-work.js`, `my-work.html`), one branch.
   - One read function without a limit: the reader's rejected and discussed edits, less the rejected ones whose segment
     has an active confirmation. The author is compared by id (`isSameAuthor`). Used by both routes, with `slice(1)`.
   - The counts come from `getUserHeadlineCounts`. The number to decide is the sum of `pendingCount` from
     `getModulesWithPendingEdits({ books, excludeOwnFor })`. `books` is null for an admin (every book, as Yfirlestrar
     has it); for a head editor it is `headedBooks(user)` held to the books open to editors. `readyToApplyCount` is held
     to the same books.
   - Yfirlestrar lists every book you work in, and Heim counts those you head. Write the difference in the code and test it.
   - "Vel gert" and the card below it use one answer, from `buildEmptyTaskMessage`, which also learns whether answers
     wait (it takes no such input today). It never celebrates while answers wait, or when the numbers could not be read.
   - Question 2 compares edits with `isNewer` (`editRecency.js`). Question 3 compares replies, by time and id, and is
     never built without IR-19's list. A head editor can ask a question on their own edit (`markForDiscussion` has no
     author check), so when the asker is the author the row stays on their Heim as today; otherwise it would be on
     nobody's.
   - The answers' list: the newest edit on its segment, asked by the reader and written by someone else, with a reply made
     at or after `reviewed_at`, the newest of them not the reader's. An older reply belongs to an earlier question, because
     "Opna aftur" keeps the replies. The page must also work without the new field: the browser tests stub this route.
4. **IR-30** (`routes/segment-editor.js` only; the renderer is not touched).
   - A read-only address beside the preview, with the preview's four guards, and one plain file name (.jpg, .jpeg, .png or
     .svg; parentheses allowed, no slash). It looks in `books/<book>/media/`, then in the chapter's published picture
     folder (`appendices` for -1), and sends the file by name from a fixed folder, as the figure picture is sent. It never
     looks in `01-source/`.
   - The preview's picture addresses are replaced by their pattern. Book, chapter and unit come from the request, never
     from the page. One style line, `img{max-width:100%;height:auto}`.
   - The request limit is shared with saving, and the heaviest unit has 77 pictures. They already load on scroll
     (`loading="lazy"`); the browser may also keep them for a few minutes.
5. **IR-28, the numbers** (`status.js`, `status.html`, `segmentEditorService.js`). Reviewed = an approved edit or an
   active confirmation, as the badge has it today. Each unit's `segmentsApproved` becomes that number. A new
   `segmentsHandled` gives "Yfirfarnir", and "í vinnslu" is handled less reviewed. A percentage stops at 99 (99.9 where the
   server sends a decimal) until every row is done.
6. **IR-24** (the same count, one function beside `getReviewedSegmentsByModule`).
   - The unit list waits on the way of every link from Heim, so a failed count must leave the list whole: a `try` of its
     own, and the two fields left out. On Heim a `try` inside the loop, or one failure empties the whole chapter list.
   - Handled is never above the total: an edited row can be gone from the English file. The card's tooltip still starts
     with the unit's id, because many browser tests find the card by it.
   - An unopened unit can show more than 0, where "Beita víðar" has written. No test may assume 0.
7. **IR-28, the names** (`segmentParser.js`, `bookDataLoader.js`, and the pages).
   - The title is read from the reviewed file if there is one, else from the Fable layer, for books served from it. It
     never throws, and never reads pure MT. `enrichModules` gets the chapter, and the title step comes before its early
     return. Its loop writes `m.titleIs = meta.titleIs || null`, and no chemistry section has a `titleIs`, so the loop
     must not overwrite a title already found (or the title is filled in after it). Framvinda stops adding "K9: " before
     each line, because the label now carries the chapter.
   - 🔴 **Every page escapes the label, in the same commit that first shows a title.** Heim and Framvinda put the section
     into the page unescaped today. That was safe for an id. A title is text that editors change.
   - The 21 chapter-metadata units keep "Lýsigögn kafla" on the card, and the heading follows the card. The card stops
     printing the word "intro". `reviewedCountPerChapter.test.js` expects the English lines and changes.
   - The number in the unit's heading goes in with IR-14, if that is built.
8. **IR-25** ("Til baka" in `segment-editor.js`). Read whether the address is this unit's own review address first, then
   keep today's order (`clearDraft()` before `leaveModule()`, pinned). Then the address `/editor?view=reviews`, the chapter
   box emptied without a `change` event, `highlightActiveNav()` and `renderReviewList()`. `#modules-list` is hidden.
   After a successful fetch, `loadModule` removes the list; it removes the banner and sets the filter back to "all" only
   when the address is not this unit's own review address. Today all three stay over the next unit. Removing the banner
   on a unit opened from the list would break "Til baka", because `renderReviewList` returns early without it, and two
   tests expect the filter to stay (`unit-review.spec.js`, `unsaved-text.spec.js`).
9. **IR-29.** The `theme.js` line goes after `layout.js` on three pages, and is added to `status.html`. A card becomes a
   `<button type="button">`, not a link: the page's click handler never stops a link, so it would open the unit and leave
   the page. It needs its own focus ring. The grey: light `#6f675e`, dark `#97928b`, in `common.css` and on the two pages
   with their own copy (`login.html`, `404.html`). Under the mouse in dark it stays at about 4.05.
10. **IR-27** (`my-work.html`, `status.js`, `layout.js`). A native `<details>`, open for admins. Its `toggle` event loads
    the data and starts the two-minute refresh, and closing stops it. Only own books: the chapter loop, "Í bið" (the same
    count as IR-21's), the questions, and "Tilbúið til úthlutunar" (`readyForAssignment`, which is `getReadyToApply()`:
    units with approved edits waiting to be written to files). The activity line drops the chapter when it is -1
    (`my-work.html`, `' kafla ' + activity.chapter`; compare as a number). `discussEditsCount.test.js`'s empty user becomes
    an admin, and `ux-phase2.spec.js` gets a planted row, since it passes on an empty panel.
11. **IR-23** (`layout.js`). No `data-paths`. Hidden until someone is signed in, because `/feedback` is open to everyone
    and draws the same menu. Both guides list the menu, so both get a line.

Every test is written first and seen to fail.

**Found on the way, not part of this design:**

- The unit's own progress bar turns green one row too early, for the same reason as Framvinda's: it rounds first. The
  second design's IR-14 takes it.
- Framvinda lists the preface as a chapter, with a link that leads nowhere. The second design reports the same gap.
- In Stjórnandi's user dialog, one click on "×" takes a chapter from its holder without a question. Only admins reach it.
- The Icelandic guide says that "Þarfnast skoðunar" on Framvinda lists units that wait for review. New work no longer
  shows there. Yfirlestrar is the page for it.
