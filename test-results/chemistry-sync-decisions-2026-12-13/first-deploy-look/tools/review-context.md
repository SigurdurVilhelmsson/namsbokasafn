# What the first deploy changes in the reader (for the visual review)

Each image is one pair: LEFT is live's code (vefur main `6e3112d`, whose stylesheets are byte-identical to
namsbokasafn.is), RIGHT is the candidate. Both builds serve the SAME text: live's own content, fetched from the
server on 2026-12-13. So any difference between left and right is the website code, never the text.

The candidate for screen pairs is #471's head `434d396` (it contains #470). For the viewer pairs (#474) the right
side is the first deploy's tree (#471's head with #474 merged), and the left side is named in the pair's label.

Intended changes, by commit (from the commit messages):

- **464da2c (#470)** keep wide maths in the column; carry settings to chapter-end pages:
  - paragraphs, definitions, captions holding maths, and lists of maths become sideways scroll boxes instead of
    being cut at the column edge; the reading area breaks long words (`overflow-wrap: break-word`), so a long word
    or web address now wraps (a word may break mid-word with no hyphen) instead of running past the edge;
  - from 1280 px, a display equation inside such a box stays in the column (it used to grow into the margin);
  - chapter-end pages (summary, exercises, key terms/equations, review questions) take the reader's chosen face:
    Literata by default (live shows a different serif there), OpenDyslexic when chosen; lines re-wrap;
  - table and caption text follows the text size setting (same at the default size, larger at xlarge);
  - dark theme: answer-key boxes get a readable dark ground; their drawings get a white card.
- **e589fb7 (#470)** room for the focus ring: each such scroll box gets 6 px padding at its sides with an equal
  negative margin (text stays where it was); chapter-end tables scroll.
- **07ccee5 (#470, decision 9 / A2)** inside a worked example the 6 px room is padding alone: in 8 boxes the text
  moves in (5 lists 6 px narrower, 3 captions 12 px narrower, 6 px each side). Ruled to stay so.
- **a900f17 (#471)** the answer key had two nested reading areas (a narrower column); now one, the same column as
  every other page.
- **7eac6ef, 74fd7ad, a2f21cf (#471)** print only (Ctrl+P): formulas print, tables wrap, three wide tables print in
  smaller type. Not visible on screen.
- **f2c2d22 (#471)** dark theme: drawings between paragraphs (`.media-inline`) get the white card (8 px padding).
- **d4f3c66, a57536a (#471)** light theme: figure images and drawings between paragraphs sit on white (a
  background on the image's own box; nothing moves). Visible only where a picture is transparent.
- **f713710 (#471)** translated figures that are SVG fill the column (width 100%); raster figures keep their size.
- **#474 (`9e0e533`, `5891d7b`)** the figure viewer: a drawing opens when drawn more than 100 px wide and more than
  35 px high, or drawn narrower than its own picture (picture over 100 px wide); the zoom cursor now matches; an
  opened drawing sits on a white ground.

Known and NOT a regression (same on both sides): drawings inside paragraphs (`span.scaled-down` or directly in a
`<p>`) get no white card in the dark theme, because the card's rule names `.media-inline` only.

A **defect** for this review is something on the RIGHT that a reader would see as wrong and that the left does not
show: text or maths cut off or overlapping, a box poking past its container's border, a picture missing, squashed
or blurred, unreadable contrast, a broken layout, lost content. An intended change that looks odd (a mid-word break,
a narrower box, a taller page) is not a defect, but say so if it reads badly.
