# 0015: PDF Source

Status: accepted (2026-12-21)

## Context

Some game cafes publish their library only as a PDF menu. A design tool such as Canva often exports it. The PDF has one game name on each line, in a few columns, with headings between the groups.

No existing source kind reads it:

- `web_page` reads HTML, and `json_api` reads JSON.
- `csv` and `google_sheet` read tables. A PDF has only text at positions on a page.

## Decision

- **A `pdf` source kind reads the text of one PDF file. One line of text is one game name.** Its config:
  - `url`: the address of the file.
  - `fontSize` (optional): the range `{ "min", "max" }` of font sizes, in points. The importer keeps only the lines in this range.
- **The importer joins the pieces of text that are on one baseline.** Design tools split one word into several pieces, for example "T" and "icket to Ride". Pieces of one row can differ in baseline by a fraction of a point, so the importer allows a small difference.
- **A large gap starts a new name.** Columns are far apart. The importer joins a piece to the one before it only when the gap is less than half a font size.
- **The font-size range leaves out headings and notes.** Game names in a PDF usually have one font size, and headings have other sizes. Font names do not help, because tools give them internal IDs that change on each page.
- **The `unpdf` package reads the file.** It is pdf.js built as pure JavaScript. It runs in Node and in serverless runtimes, and it gives the position and the size of each piece of text.
- **The importer sends a browser User-Agent**, as `web_page` does, because some sites refuse other clients.

Config example:

```json
{ "url": "https://example.com/game-library.pdf", "fontSize": { "min": 10.2, "max": 10.8 } }
```

## Consequences

- A name that wraps to a second line becomes two names.
- A note in the same font size as the names is read as a name. The unmatched-name review ignores it once, and ignored names stay ignored.
- A new export of the PDF can change the font sizes. Names then stop matching the range. The importer's guard against a source that loses half of its games catches this.
- A scanned PDF has no text, so it does not work. The source needs a PDF with text that a person can select.
- A PDF that puts player counts or prices on the same line as the name does not fit.
