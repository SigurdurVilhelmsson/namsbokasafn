# vefur → efni: reader links, answer pages and repeated ids (2026-12-21)

This comes from vefur's SEO work of 2026-12-21: vefur's decision `docs/decisions/2026-12-21-seo-one-address-heads-and-sitemap.md` and its PR #488 on answer links. It has four content findings. Each was measured again for this file on efni `origin/main` at `a4ac94149`, from the HTML committed under `books/*/05-publication/mt-preview/chapters/`, the only layer with chapter pages on `main`.

- **Chemistry** is the published book. The chemistry readers have today is efni `190a78642` (vefur's sync of 2026-12-15). Its `books/efnafraedi-2e/05-publication/` is the same as `main`'s (`git diff --quiet 190a78642 a4ac94149 -- books/efnafraedi-2e/05-publication`), so every chemistry count below is also what readers get.
- **Physics** (`edlisfraedi-2e`), **biology** (`liffraedi-2e`) and **microbiology** (`orverufraedi`) are paused.
  - vefur still serves their pages, from an older sync, at their addresses. It no longer lists them in its sitemap.
  - Their served pages change only when that book is synced again.
  - Where their served pages differ from `main`, this file says so.

The detector is at the end of this file. Run it from efni's root, and send its output back with any reply. This file assigns no register number and records no ruling.

## 1. Links without the trailing slash: 270 and 69

vefur serves every reader page at its address with a slash (`trailingSlash: 'always'`), and nginx answers the address without it with a 301. So a link without the slash costs a crawler, or a reader who opens it in a new tab, a redirect before the page.

**The renderer already writes the slash.** `22fca7140` (PR #1051) ends every address that `buildCrossModuleHref` and `appendixLandingHref` build in a slash, and the periodic-table page's two `/lotukerfi` links too. What remains is in the committed pages, which change when each book is rendered again:

| Book | Links to reader pages | Without the slash | To `/kafli/` | To `/vidauki/` | Other |
| --- | ---: | ---: | ---: | ---: | ---: |
| `efnafraedi-2e` | 280 | 280 | 209 | 69 | 2 (`/lotukerfi`) |
| `edlisfraedi-2e` | 16 | 16 | 16 | 0 | 0 |
| `liffraedi-2e` | 21 | 21 | 21 | 0 | 0 |
| `orverufraedi` | 22 | 22 | 22 | 0 | 0 |
| **All four** | **339** | **339** | **268** | **69** | **2** |

The paused books' served pages carry the same counts.

A link to a reader page is an `<a href>` that starts with `/` and has no dot in its last segment. That is the rule of vefur's own link check, `scripts/lib/internal-links.js`.

How the numbers in vefur's decision map onto this table:
- Its **270** is chemistry's 211 links to `/kafli/` and `/lotukerfi`, plus the 59 in the three paused books.
- Its **69** is chemistry's links to `/vidauki/`.
- They were measured on vefur's deploy build, which holds every book.

Chemistry's 69 appendix links by letter: A 2, B 3, E 2, G 35, H 4, I 2, J 10, K 2, L 7, M 2.

In chemistry, `/vidauki/A/` is a redirect page to the periodic table, `/efnafraedi-2e/lotukerfi/`. So one of the two links to A, `/efnafraedi-2e/vidauki/A#fs-idm379479808`, cannot reach the element it names. That is vefur's routing, not a request.

**What vefur asks:** nothing more of the renderer. After the next chemistry render, the detector's `links` should read 0 without the slash for chemistry. vefur will measure its own build again after that sync.

## 2. Answer entries should name the page of their exercise

Each `.answer-entry` carries `id`, `data-exercise-id` and `data-exercise-number`. None of the 1,049 entries in the 26 answer keys says which page renders its exercise.

vefur's answer key links each answer to `/<book>/kafli/<NN>/<page>/#<data-exercise-id>`. The page is the first `exercises` section of the chapter in vefur's table of contents, which vefur generates from the synced files. When a chapter spreads its exercises over several pages, an answer whose exercise is on another page lands at the top of the wrong page:

| Chapter | vefur's first exercises page | Answers | Exercise on that page | Elsewhere |
| --- | --- | ---: | ---: | --- |
| chemistry 11 | `11-exercises` | 38 | 38 | 4 of them also on §11.1's page (3a) |
| physics 4 | `4-conceptual-questions` | 59 | 0 | 34 on `4-ap-test-prep`; 18 on `4-problems-exercises`; 6 on both §4.3's page and `4-problems-exercises`; 1 only on §4.2's page |
| microbiology 1 | `1-multiple-choice` | 25 | 14 | 10 on `1-fill-in-the-blank`; 1 on both `1-fill-in-the-blank` and `1-short-answer` (two different exercises, 3b) |
| microbiology 5 | `5-multiple-choice` | 23 | 14 | 9 on `5-fill-in-the-blank` |

In the other 22 answer keys (chemistry's other 20 chapters, and biology's 3 and 5), every answered exercise is on the chapter's one exercises page.

What readers meet today:
- **Chemistry:** every answer lands.
- **Microbiology:** the served pages are the same as `main`. A reader who reaches chapter 1's answer key meets 11 answers that land on the wrong page, and 9 in chapter 5.
- **Physics:** the served answer key for chapter 4, from an older render, has 1 answer. Its exercise is on the chapter's second exercises page, `4-problems-exercises`.

vefur cannot work out the page itself. It tried in its PR #488 and dropped the attempt, for two reasons:
- **Size.** vefur prerenders the answer-key page, so every exercises page it read to find the ids was inlined into the answer key's HTML. Physics chapter 4's grew from 42,647 to 381,036 bytes.
- **Ids.** An id does not name one element in a chapter (item 3), so a search by id can find the wrong page.

**What vefur asks (a proposal: the names and the form are efni's to choose):** on each `.answer-entry`, the page that renders its exercise. Give the page's file name without `.html`, in the same chapter folder, for example:

```html
<div class="answer-entry" id="…" data-exercise-id="…" data-exercise-number="18" data-exercise-page="1-fill-in-the-blank">
```

The data puts two constraints on it:
- **One page per answer.** Some exercises render on two pages (chemistry 11 and physics 4; see 3a). efni decides which page the answer names, or renders the exercise once. vefur would suggest the chapter-end page.
- **A section page's file name can change.** It comes from the section's title, and a review that corrects the title renames the file. The faithful overlay can then publish a machine-translated answer key that names a file that is no longer there.
  - One answer has its exercise only on a section page: physics 4, exercise 7, on §4.2 (module `m42130`). For that case, name the module too, for example `data-exercise-module="m42130"`.
  - vefur's `toc.json` carries no module ids today (none in chemistry's); vefur would add them to resolve it.
  - The chapter-end pages' names do not come from titles. In `tools/cnxml-render.js` they are `${chapter}-exercises`, or the book config's exercise class (`multiple-choice` and the like).

On vefur's side, once the attribute is in a synced build, `answerLinks.ts` reads it. Where it is missing, vefur keeps today's link to the first exercises page. Nothing in vefur waits for it otherwise.

## 3. Ids used more than once

There are four different cases. They are kept apart because only some of them are defects.

### 3a. One exercise rendered on two pages

The same exercise, with the same number, on two pages. This counts every exercise, answered or not.

| Chapter | Exercises | Pages | Served pages |
| --- | --- | --- | --- |
| chemistry 11 | 8 (4 answered) | §11.1's page (`11-1-upplausnarferlid`) and `11-exercises` | the same (live) |
| physics 4 | 24 (6 answered) | §4.3's page, and `4-conceptual-questions` (10) or `4-problems-exercises` (14) | not there: the older render has none |

**Chemistry 11 is the one readers see.** §11.1's page ends with its module's summary and its "Chemistry End of Chapter Exercises" section, rendered as "Efnafræði – verkefni í lok kafla". Its 8 exercises are also on `11-exercises`, and `11-summary` shows the summary too.
- Its source module, `m68778`, has the same structure as its four siblings, `m68781` to `m68784`: one `summary` section and one `exercises` section each. The siblings' pages carry neither section.
- §11.1 is the only chemistry section page with an `exercises` section.
- **vefur asks** efni to find out why §11.1 keeps these sections, and to render it like its siblings.

Physics §4.3's page (module `m42073`) keeps its conceptual questions and problems in the same way, and §4.2's page (`m42130`) keeps its one problem. Physics' served pages, from an older render, have none of these, so they came with a later render.

### 3b. Two different exercises sharing one id

Different numbers, one id. The served pages are the same as `main`.

| Chapter | Id | Exercises |
| --- | --- | --- |
| biology 3 | `fs-idm71000707` | 26 and 33, both on `3-exercises`, both answered |
| biology 3 | `fs-id1787868` | 20 and 34, both on `3-exercises`, both answered |
| microbiology 1 | `fs-id1171359056517` | 20 on `1-fill-in-the-blank` (answered) and 9 on `1-short-answer` (not answered) |

- In biology 3 the two answers share the id too, so the answer to 33 links to exercise 26, and 34's to 20.
- `fs-idm71000707` is in two source modules, `m66442` and `m66443`, which `3-exercises` gathers onto one page.

### 3c. An answered exercise's id on another element of another page

There are 9 such ids, all in paused books: 5 in biology 3 and 5, and 4 in microbiology 1 and 5.
- **Example:** microbiology 1's `fs-id1171360225534` is exercise 18 on `1-fill-in-the-blank` and a `<p>` on `1-multiple-choice`. In the source the id is in two modules, `m58781` and `m58782`.
- **No single page is wrong.** OpenStax keeps ids unique within a module, not across a book.
- This is why vefur cannot find an exercise's page by its id. Item 2 makes that unnecessary. **No request.**

### 3d. One id twice on one page

This is on 12 pages, one of them in chemistry (`16-exercises`, live too):

| Page | Ids used twice |
| --- | ---: |
| chemistry `16-exercises` | 12 |
| physics §4.3, §4.5, §4.6 | 4, 4, 2 |
| physics `4-answer-key` | 3 |
| biology `3-exercises`, `3-answer-key`, `3-key-terms` | 7, 4, 1 |
| biology `5-answer-key`, `5-key-terms` | 1, 1 |
| microbiology `1-multiple-choice`, `1-short-answer` | 1, 1 |

The served pages are the same, except physics: its older render has 82 ids twice on five section pages.

There are two causes, each checked against the source for the ids named here:
- **A chapter-end page gathers two modules that use the same ids.**
  - In chemistry `16-exercises`, exercises 28 and 33 share 6 `<p>` ids, and exercises 29 and 34 share another 6. These are their parts (a), (b), (c) and so on. `fs-idm370443200` (28 and 33) and `fs-idm249306432` (29 and 34) are each once in `m68818` and once in `m68819`.
  - Biology 3's `fs-idm71000707` (3b) is the same case.
- **The renderer writes one element twice.** On physics §4.3 and §4.5, some equations appear twice on the page, although their id is once in the module in every CNXML layer efni keeps (`01-source` and `03-translated/mt-preview`). Examples: `eip-id1628753` in `m42073`, and `eip-id1553388` in `m42075`.

A repeated id is invalid HTML, and a link to it goes to the first copy.

**vefur asks** the page builder to make ids unique on each page it writes:
- **Where one copy is an exercise or an answer entry, it keeps the id** and the other element changes, because links point at exercises and answers. This also fixes links that land on the wrong element today, all in biology:
  - on `3-exercises`, the link to exercise 35 (`fs-id1596510`) lands on an `<ol>` with the same id earlier on the page;
  - the links to answer 31 in `3-answer-key` (`fs-id2024549`) and answer 23 in `5-answer-key` (`fs-id1768681`) land on a `<p>` with the same id earlier on the page.
- **Where two exercises share the id (3b),** one of them needs a new id, and its answer entry the same new id.
- **Elsewhere, keep the first copy's id and change only the later copies**, so nothing that resolves today moves.
- vefur also keys a student's stored practice result by the id of its `aside.check-knowledge-answer`. None of the repeated ids is one of those asides.

## The detector

Run it from efni's root with `node vefur-content-checks.mjs .` (Node 22, no dependencies). It reads `books/*/05-publication/*/chapters/*/*.html` and prints JSON with six keys:

| Key | Item | What it holds |
| --- | --- | --- |
| `links` | 1 | Counts per book and layer |
| `answerPages` | 2 | Each chapter whose answers' exercises are on more than one page, with how many are on each page |
| `exercisesOnTwoPages` | 3a | Ids used by exercises with the same number on more than one page |
| `exercisesSharingAnId` | 3b | Ids used by exercises with different numbers |
| `answeredIdsReused` | 3c | Answered exercise ids also used by another element on another page |
| `samePageDuplicates` | 3d | Pages with an id used twice |

The first exercises page vefur uses is not in efni; item 2's table gives it for each chapter.

```js
// vefur's content checks over efni's published HTML (handoff 2026-12-21). No dependencies.
// Run from efni's root: node vefur-content-checks.mjs [root]
// (root holds books/<book>/05-publication/<track>/chapters/<NN>/*.html)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const dirs = (p) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const exerciseOn = (h, id) => h.includes('<div id="' + id + '" class="eoc-exercise"');
const report = { links: {}, answerPages: {}, exercisesOnTwoPages: {}, exercisesSharingAnId: {}, answeredIdsReused: [], samePageDuplicates: {} };

for (const book of dirs(join(root, 'books'))) {
	const pub = join(root, 'books', book, '05-publication');
	if (!existsSync(pub)) continue;
	for (const track of dirs(pub)) {
		const chapters = join(pub, track, 'chapters');
		if (!existsSync(chapters)) continue;
		const links = (report.links[book + ' ' + track] = { pages: 0, noSlash: 0, kafli: 0, vidauki: 0, other: 0 });
		for (const ch of dirs(chapters)) {
			const dir = join(chapters, ch);
			const html = Object.fromEntries(
				readdirSync(dir).filter((f) => f.endsWith('.html')).sort().map((f) => [f.slice(0, -5), readFileSync(join(dir, f), 'utf8')])
			);
			for (const [page, h] of Object.entries(html)) {
				// 1, 2: a root-relative link with no dot in its last segment is a reader page and ends in a slash
				for (const m of h.matchAll(/<a\b[^>]*\shref="(\/[^"]*)"/g)) {
					const path = m[1].split(/[?#]/)[0];
					if (/\.[a-z0-9]+$/i.test(path)) continue;
					links.pages++;
					if (path.endsWith('/')) continue;
					links.noSlash++;
					if (/\/kafli\//.test(path)) links.kafli++;
					else if (/\/vidauki\//.test(path)) links.vidauki++;
					else links.other++;
				}
				// 3d: an id used more than once on one page
				const ids = [...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
				const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
				if (twice.length) report.samePageDuplicates[book + '/' + ch + '/' + page] = twice.length;
			}
			// 3a, 3b: every exercise (answered or not) whose id more than one exercise uses:
			// the same number each time is one exercise on several pages (3a), different numbers are
			// different exercises sharing an id (3b)
			const exById = {};
			for (const [page, h] of Object.entries(html))
				for (const m of h.matchAll(/<div id="([^"]+)" class="eoc-exercise"[^>]*data-exercise-number="([^"]*)" data-has-answer="(true|false)"/g))
					(exById[m[1]] ||= []).push({ page, number: m[2], answered: m[3] === 'true' });
			for (const [id, list] of Object.entries(exById)) {
				if (list.length < 2) continue;
				const kind = new Set(list.map((e) => e.number)).size === 1 ? 'exercisesOnTwoPages' : 'exercisesSharingAnId';
				(report[kind][book + '/' + ch] ||= []).push(id + ': ' + list.map((e) => e.page + ' #' + e.number + (e.answered ? ' (answered)' : '')).join(', '));
			}
			// 2, 3c: each answered exercise, by the pages that render it
			const key = Object.keys(html).find((p) => p.endsWith('-answer-key'));
			if (!key) continue;
			const answered = [...html[key].matchAll(/class="answer-entry"[^>]*data-exercise-id="([^"]+)"/g)].map((m) => m[1]);
			const byPages = {};
			for (const id of answered) {
				const pages = Object.keys(html).filter((p) => p !== key && exerciseOn(html[p], id));
				const k = pages.join(' + ') || '(on no page)';
				byPages[k] = (byPages[k] || 0) + 1;
				const elsewhere = Object.keys(html).filter((p) => p !== key && !pages.includes(p) && new RegExp('\\sid="' + id + '"').test(html[p]));
				if (elsewhere.length) report.answeredIdsReused.push(book + '/' + ch + ' ' + id + ': exercise on ' + (pages.join(', ') || 'no page') + '; another element on ' + elsewhere.join(', '));
			}
			if (Object.keys(byPages).length > 1) report.answerPages[book + '/' + ch] = byPages;
		}
	}
}
console.log(JSON.stringify(report, null, 1));
```
