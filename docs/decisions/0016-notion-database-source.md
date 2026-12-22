# 0016: Notion Database Source

Status: accepted (2026-12-21)

## Context

Some game cafes embed a public Notion database on their website. The database lists the games, and often other rows too, such as video games. The page loads its rows with JavaScript, so `web_page` sees no names. Notion has no public API for such a page.

No existing source kind reads it.

## Decision

- **A `notion_database` source kind reads one view of a public Notion database.** Its config is only `url`: a `notion.site` link, or an `/ebd/` embed link, with `?v=<view id>`.
- **The filters of the view choose the rows.** The importer sends them back to Notion unchanged. It does not interpret them. The owner of the page picks the view that shows only games.
- **The importer makes two requests that the page makes in a browser:**
  1. `syncRecordValuesMain` returns the view: its database and its filters.
  2. `queryCollection` returns the rows that pass those filters.
- **The name of a game is the title property of its row.** Deleted rows are left out.
- **The import fails when Notion says that there are more rows (`hasMore`).** A partial list would remove games from the collection.

Config example:

```json
{
  "url": "https://example.notion.site/ebd/27623f06b11e4d868d6827184cd38a2a?v=227524856b9f8060ab4b000c31bbf8a7"
}
```

## Consequences

- The requests are not a public API. Notion can change them without notice. The import then fails with an error, and the importer's guard keeps the old games.
- Cloudflare refuses the older `syncRecordValues` endpoint when a script calls it, so the importer uses `syncRecordValuesMain`.
- Only the title property is read. A database that keeps the game name in another property does not fit.
- The importer asks for up to 10,000 rows in one request. A larger database fails with the `hasMore` error.
