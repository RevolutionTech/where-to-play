---
name: research-collections
description: "Researches a list of board game cafes or conventions from one source (for example the BGG \"Board Game Cafes\" wiki page, a list of conventions, or \"all cafes in a region\"), finds which ones still operate and publish a game library that the importer can read, and then adds the approved ones to Where to Play in one batch. It checks each place for duplicates, finds its website, its game library or a BGG account, and leads such as a new cafe at the same address or a renamed convention. Then it uses the add-collection and unmatched-name-review skills for all approved collections together. Use this skill whenever the user gives a page or a region with many cafes, game bars, game libraries, or conventions and wants to add them, review them, or find which ones can be added, even if they do not say \"collection\". For one location, use add-collection instead."
---

# Research Collections

This skill adds many collections from one source. A source is a page or a request that names many places: for example, the BGG wiki page "Board Game Cafes", a list of conventions in a region, or "the cafes in Canada on this page". Most places on such a list are closed, moved, or have no public game library. So the skill has two phases:

1. **Research.** Find the state of each place, and report it. Then stop.
2. **Add.** Add the places that the user chooses, in one batch.

This skill does not repeat the rules of the `add-collection` skill. Read `.claude/skills/add-collection/SKILL.md` and `references/source-kinds.md` before you start. This skill refers to their steps by number.

## Environment

- The environment rules of `add-collection` apply: run scripts from `server/`, use the absolute path of `.env.production` in the main checkout, and never print its values.
- Keep all research files (candidate lists, subagent results, proposals, previews) in your scratchpad directory, not in the repo. They can name individuals.
- Never commit a collection list. Git ignores `server/collections.*.json`.
- Read `.claude/skills/add-collection/references/tracker-sheet.md`. The tracker sheet is the durable record of the research. Scratchpad files are not.

## Step 1: Get the candidates

1. Read the source. Get each place that matches the user's filter (for example, a country or a region). For each place, record the name, the city, the link that the source gives, and whether it is a cafe or a convention (Step 3 of `add-collection` defines `kind`).
2. Run `list-collections.ts`. Mark each candidate that is already in Where to Play: the same website, a similar name, or the same source. Also mark a place that another collection's source already covers. For example, a sheet for a group of cafes can have one column for each location.
3. Read the tracker sheet. Mark each candidate that has a row in "Not added", and use the earlier result. Do not research a place with the status "Closed" again. For each other marked place, start from the "Next step" of its row, and check only what can have changed.
4. Show the user the number of candidates, the number that are already in Where to Play, and the number that have a row in "Not added".

## Step 2: Research each candidate

For a list of more than about 10 candidates, split them into groups (for example, by region) and give each group to a subagent. Each subagent writes its results as JSON to the scratchpad. A web subagent cannot do the BGG user search (Step 3), so leave that step to yourself.

For each candidate, find:

- **Is it still in operation?** Look for evidence with a date: recent posts, reviews, or news. Search for "closed", "closing", or "last day".
  - A cafe is open if there is evidence from the last 12 months. Record the closing date of a closed cafe.
  - A convention is in operation if it has an edition planned, or an edition in the last 18 months. A convention that skipped one or two years is not closed. Record the date of the last or the next edition.
- **The website.** The link in the source is often old. Find the current site. For a franchise, find the page for each location.
- **The game library.** Does the website link to a full list of games? Look at the menu, the "Games" or "Library" page, and the footer. Find the source kind that can read it (`references/source-kinds.md`).
  - For a convention, the library is often on a platform: Tabletop.Events, Cardboard Connect, Airtable, a Google Sheet, or the BGG account of the convention or of its library team.
  - A convention library can belong to a lending library that serves many conventions. Record this. The collection must list only the games of this convention, or the user must agree that the shared library is correct for it.
  - Make sure that the library is for the current edition and the source will stay current. A link with a year in it (for example, an event page for 2024) often stops at that edition.
- **Leads.** Record any of these, and research them the same way:
  - A new cafe at the address of a closed cafe.
  - A new cafe or convention from the same owner or organizer.
  - A convention that changed its name, or joined another convention.
  - Other locations of the same business.

Do not research other places proactively. Research only the candidates and the leads that you find.

## Step 3: Search BGG for collections

If a place is open but its website has no game list, look for a BGG account that has its collection.

- **The BGG user search works only in the user's real Chrome** (Claude in Chrome tools). Cloudflare blocks curl, subagents, and the built-in browser with a "Verify you are human" check. Open `boardgamegeek.com` in a new Chrome tab, and run the search there:
  ```js
  await fetch('/search/user?q=<name>&showcount=50', {headers: {Accept: 'application/json'}}).then(r => r.json())
  ```
  Try a few short forms of the name, and the owner's or organizer's name if the website gives it.
- **Never complete a CAPTCHA or a "Verify you are human" check.** Ask the user to fix it in Chrome, and wait.
- **Check each possible account with the BGG XML API** (with `BGG_API_TOKEN`, loaded without printing it):
  - `xmlapi2/user?name=<username>`: the real name, the location, the web address, and the last login.
  - `xmlapi2/collection?username=<username>&own=1&brief=1`: the number of games owned. The API can answer 202 at first. Wait and try again.
- **A strong account** has the place's name or web address, the right region, and a game count that fits the place. A last login from years ago is a weak sign: the list can be old. An account with 0 games owned, or in another region, is not a match.

## Step 4: Report the research, and stop

Show one table. Put each candidate in one group:

| Group | Meaning |
|---|---|
| Strong collection | A current library that a source kind can read: on the website, or a strong BGG account |
| Weak collection | A library exists, but it may be old or not belong to this place. Say why |
| Open, no public list | In operation, but no library was found |
| Closed or probably closed | Give the date or the evidence |
| Already in Where to Play | Give the slug |
| Not a cafe or a convention | For example, a game store with no play area |

List the leads with their group too.

Then record the results in the tracker sheet. Record each candidate and lead that is not in the "Strong collection" or "Already in Where to Play" group. Also record a place that another collection's source covers. The user does not need to approve a write to the sheet.

| Group or case | "Status" in the sheet |
|---|---|
| Weak collection | List weak or old |
| A list that no source kind can read | List not usable |
| Open, no public list | Open with no list, or Not open yet |
| Closed or probably closed | Closed, Probably closed, or Unclear if open |
| Covered by another collection's source | Covered elsewhere |
| Not a cafe or a convention | Not a game cafe |

Then ask the user which places to add. Do not write to production before the user chooses. After the user chooses, record each "Strong collection" or "Weak collection" place that the user declines, with the user's reason. For a declined "Strong collection" place, use the status "List not usable".

## Step 5: Propose the collections

For each place that the user chose, follow Steps 3 to 5 of `add-collection`: find the metadata, choose the source kind, and preview the source. Put all rows in one JSON array in the scratchpad. Run `preview-sources.ts` once on the whole array, and then with `--names`.

Some extra rules for a batch:

- **More than one location.** If one library serves more than one location, and the website does not say which, give the collection to the main location. Usually that is the original or the largest location. Ask the user if that is not clear.
- **Only confirmed locations.** Add a location only if its own website confirms it. Do not add a location that you know only from an old list.
- **A convention.** Use the convention's name without a year, so the slug and the BGG tag stay correct for each edition. Use the city and the country of the venue.

Then show the proposal as in Step 6 of `add-collection`: one table with a row for each collection, the source config of each, and the preview counts. Wait for the user to approve it.

## Step 6: Add and import the collections

After the user approves:

1. Save each approved row as `server/collections.<slug>.json` in the main checkout (a one-item array). These files are a record of what you added.
2. Run `upsert-collections.ts` on each file.
3. Run one dry run for all the collections: `import-collections.ts --collection <slug> --collection <slug> ... --dry-run`. Check that each outcome is `imported`, and that each source game count is the same as in the preview. A large batch can take more than 10 minutes, so run it in the background.
4. Run the same import without `--dry-run`, in the background. Show the user the summary table.
5. If any collection has "Tag failures" or "Tags pending" more than 0, run `sync-bgg-tags.ts --collection <slug>` for it (Step 8 of `add-collection`).
6. Move each imported place to "Added" in the tracker sheet. Do this now, so the sheet is correct if the work stops before Step 8.

## Step 7: Review the unmatched names once

Use the `unmatched-name-review` skill once, for all the new collections together. Tell the user first that it reviews all pending names, not only the names of these collections.

A batch often gives a large queue. To find the BGG matches faster, split the names into batches of about 50, and give each batch to a subagent. Each subagent uses the BGG XML API search and writes its results to the scratchpad, with the decision (match, guess, ignore, or no match) and a note. If a subagent fails, for example because of a usage limit, match its batch yourself. Then merge the results, check a sample of the matches, and continue with Step 3 of `unmatched-name-review`.

After the review, run `import-collections.ts` again for the collections that got new matches.

## Step 8: Final report

First, finish the tracker sheet:

- Make sure that each place that you did not add has a row in "Not added".
- Set the row of the source in "To research" to `Done`. Add each part of the source that you did not research as a new row.

End with:

1. A table of the added collections: the name, the city, the country, the source, and the number of games in the collection now.
2. The tag status, and the number of names that are still pending.
3. Each candidate that you did not add, with the reason, grouped as in Step 4.
4. The collections that were already in Where to Play.
5. A link to the tracker sheet.
