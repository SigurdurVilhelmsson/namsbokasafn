# Chapter 17's re-cut: the free rehearsal (2026-12-14)

Before any commit of the re-cut, the real sequence ran once in a throwaway worktree, detached at `4fb7a63e5`, on the committed runs. Nothing was sent and nothing was pushed. The sequence: the three `segments` entries, promote, the freeze manifest, inject and render. `PREDICTIONS.md` was written before it ran, and `RESULT.md` records what each prediction met.

The same sequence was then committed on `feat/ch17-subscript-rerequest`: `043b043be`, `522dbe0d7`, `ae28eda71` and `af8ab11f3`. Every file it wrote is byte for byte the rehearsal's, apart from the commit that `writtenBy` and `baseCommit` name, and the generators' timestamps.

## The instruments

Each takes a worktree path, and none reads anything outside it.

| File                                          | What it does                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build-entries.py <worktree> <out.json>`      | Builds the three entries from the runs' own answers (`fe`). It checks each answer by sha256 against the acceptance records in `../`, and 17.2's answer against its approved target.                                                                                               |
| `insert-entries.py <worktree> <entries.json>` | Writes the entries into `layer-sources.json`, with their reasons, in key order. Prettier then formats the file.                                                                                                                                                                   |
| `control.mjs <worktree>`                      | Runs promote's dry run on the committed sources with three variants: one `expect` cut by one character (must refuse), one `expect` equal to the machine translation (must refuse), and the sources unchanged (must pass).                                                         |
| `occ-diff.py <worktree>`                      | Diffs the three units' segments files occurrence by occurrence, `HEAD` against the working tree, and checks each changed occurrence against `expect`. It also shows what the second copies of a repeated id hold.                                                                 |
| `elemcheck.py <worktree>`                     | Checks the rendered chapter 17 pages, keyed on element id. It compares each named segment's element with its accepted text, allowing for resolved cross-references and the rendered English gloss. It also lists every changed id that is not one of the 11. It uses `iddiff.py`. |
| `iddiff.py`                                   | Parses a page's HTML into element id → text. It is also the instrument of the first, mock rehearsal.                                                                                                                                                                              |

**Known blind spots:**

- `elemcheck.py` strips the English gloss with a regex that does not handle nested brackets. On the key-terms entry, _(e. cell potential (E<sub>cell</sub>))_, it leaves a stray ")", and the second pass reports that entry as DIFF. The page itself is right; its diff shows the only change is _ker_ to _cell_.
- The key-equations table cell (`auto-80`) has no id, so it was checked by its diff.

The census of the rendered chapter is `census-rendered.py`, in `test-results/chemistry-sync-decisions-2026-12-13/d23-census/`.
