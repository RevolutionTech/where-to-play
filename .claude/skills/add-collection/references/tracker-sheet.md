# Tracker Sheet

The tracker sheet records every researched place. It tells why a place is not in Where to Play, and what to try next.

## Find the sheet

- The sheet is named "Where to Play: researched collections". It is in the user's Google Drive.
- Find it by title with the search of the Google Drive connector. Read and edit it with the Google Sheets connector.
- Use the `google-workspace` skill first, if it is available.
- If a connector is missing, or you do not find the sheet, tell the user and continue without it. Give the rows in the final report. Do not create a second sheet.

## Rules

- Never put a private collection or the name of an individual in the sheet.
- Do not change who can see the sheet.
- The repo is public. Never put the link or the ID of the sheet in a file of the repo.

## Tabs

**"Not added"**: one row for each place. The columns, in order: Place, City, Country, Status, Why it was not added, Next step, Priority, Games in the list, Library link, Website or source, Notes, Last checked.

- "Country" is `USA`, `UK`, or the full name of the country.
- "Games in the list" is a number that you counted from a real list. Put a number that the place only claims in "Notes".
- "Last checked" is a date (`YYYY-MM-DD`).
- Do not link to an old domain that now has spam.

"Status" is a dropdown. Use the exact text:

| Status | Meaning |
|---|---|
| List not usable | A list exists, but we cannot read it or use it yet, or the user chose to leave the place out |
| List weak or old | The list is old, short, or not confirmed |
| Open with no list | The place is open, but no list was found |
| Not open yet | The place did not open yet |
| Unclear if open | The evidence does not show if the place is open |
| Covered elsewhere | Another collection already covers the place |
| Not a game cafe | A store, an arcade, or a game group |
| Probably closed | Several sources say so, with no official notice |
| Closed | The place is closed |

"Priority" has these values:

| Priority | Meaning |
|---|---|
| High | A good library, or one step that can add a large library or several places |
| Medium | Worth one message or one check |
| Low | Small, uncertain, or not mainly a board game cafe |
| None | There is no next step |

**"Added"**: public collections only. The columns: Place, Location, Kind, Source kind, Known problem, Next step, Website. "Location" is `city, country`, as in the `location` column of the database. "Kind" is `Cafe` or `Convention`. When there is no problem, "Known problem" and "Next step" stay empty.

**"To research"**: places that nobody checked. The columns: Country, Places (a number), What to check, Source link, Status (`Not started`, `In progress`, `Done`), Notes.

**"Summary"**: formulas only. Do not edit it.

## How to update

1. Read the tab again immediately before you write. The user can sort or edit it.
2. Find the row by place **and** city, because some names occur in two cities.
3. If the place has a row, update that row and its "Last checked" date. Otherwise, add a row after the last one.
4. When you add a place to Where to Play, add its row to "Added", and delete its row from "Not added". Keep a known problem that remains.
5. Keep the user's edits to "Priority" and "Notes", unless new facts make them wrong.
6. Read the changed rows again to check them.
