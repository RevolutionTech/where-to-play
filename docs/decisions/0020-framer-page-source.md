# 0020: Framer Page Source

Status: accepted (2026-12-31)

## Context

Fortress has a venue in Melbourne and a venue in Sydney. One page, built with Framer, lists the games of both. The game cards in the HTML do not tell the venue. So `web_page` cannot separate the venues.

Framer puts the records of its content manager (CMS) in the HTML, in a script with the ID `__framer__handoverData`. Each Fortress record has the title and a slug (the name of the record in a web address) that ends in `-syd` or `-mel`.

We rejected new conditions for `web_page`, because the venue is not in the HTML elements. We rejected names that come from slugs, because a slug is not the title of a game.

## Decision

- **A `framer_page` source kind reads the handover data of a Framer page.** The source is named for the platform.
  - `url` is the page.
  - `nameField` is the CMS field ID of the game name.
  - `where` (optional) has conditions such as `{ "field": "<field ID>", "endsWith": "-syd" }`. A record must meet every condition.
- **The handover data is one JSON array.** A record is an object in the array. Its values are indexes into the array. The source follows an index to a text, through at most one `{ "type": 6, "value": <index> }` wrapper.
- **A change to the data fails the import.** The import fails when the page has no readable data, when no record has `nameField` or the field of a condition, and when no record meets the conditions. The collection keeps its games.

Fortress Sydney's config (Melbourne uses `-mel`):

```json
{
  "url": "https://fortress.games/boardgames",
  "nameField": "M4o2GfOtzMXCVVkm4QCWZHW",
  "where": [{ "field": "e7GnGd3ht", "endsWith": "-syd" }]
}
```

## Consequences

- Framer does not document this format. Framer can change it without notice.
- A new CMS field gets a new ID. If Fortress makes the field again, a person must update the config.
- If Fortress changes the slug format for some games only, those games leave the collection. The importer stops only when a source loses more than half of its games.
- The source reads every object that has `nameField`. A page with two CMS collections that share a field ID needs a condition.
- The source gives no BGG IDs.
