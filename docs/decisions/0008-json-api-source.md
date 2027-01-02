# 0008: JSON API Source

Status: accepted (2026-11-12)

## Context

Tabletop Library (Berkeley) publishes its whole catalogue as one JSON document at `https://www.tabletoplibrary.com/api/catalog`. The site marks the feed as unstable: it can add, rename, or drop fields. Its browse pages render in the browser, so the `web_page` source cannot read them.

Tabletop Library is one collection, and its catalogue software is its own. A source kind for only this site would add a code change for each similar site. The Tabletop.Events and Cardboard Connect sources are also JSON APIs, but each needs features that one site does not justify yet.

## Decision

- **A `json_api` source kind reads one JSON response, or all pages of a paged API.** Its config says where the data is, not how to process it:
  - `url`: the address to fetch.
  - `itemsPath`: the path to the array of items. With no `itemsPath`, the response is the array.
  - `namePath`: the path to the game name in each item.
  - `bggIdPath` (optional): the path to the BGG ID in each item.
  - `where` (optional): conditions that each item must pass, such as `{ "path": "copies_in_library", "greaterThan": 0 }`. A `{ "path": "flags", "notContains": "Missing" }` condition leaves out an item when the text or array at the path contains the value.
  - `form` (optional): fields to send as a form body in a POST, for an API that returns the list only to a form. Snakes & Lattes needs this: a GET returns the games of all its locations, with no field that tells the location, and a POST with the location's form fields returns the games of one location.
  - `jsonBody` (optional): a value to send as a JSON body in a POST. A config has `form` or `jsonBody`, not both. See [0031](0031-json-api-token-request.md).
  - `tokenRequest` (optional): a request that gets a public token before the list, and the header that sends the token. See [0031](0031-json-api-token-request.md).
  - `pagination` (optional): `{ "param": "page", "start": 0 }`. The source requests the URL with the query parameter `param` set to `start`, then `start + 1`, and so on. It stops at the first page with no items. It can also stop at a page count ([0029](0029-wordpress-rest-api.md)) or an item count ([0032](0032-json-api-total-items.md)) that the API gives. It waits 1 second between requests. It fails after 500 pages, so an API that ignores the parameter cannot loop forever. The WordPress table plugin Tablesome needed this: its API gives 10 items for each page.
- **A path is a dot-separated list of object keys**, for example `shelf.code`. Paths have no array indexes or wildcards.
- **A BGG ID is a positive integer, a string that holds one, or a link to the game's BGG page.** Any other value means the game has no BGG ID. Sources use 0, null, or a blank string for this.
- **A missing items array fails the import.** A renamed name or BGG ID field does not fail it. The importer's shrink check ([0003](0003-collection-importer.md)) stops that import, because most items then have no name and no BGG ID.

Tabletop Library's config:

```json
{
  "url": "https://www.tabletoplibrary.com/api/catalog",
  "itemsPath": "games",
  "namePath": "title",
  "bggIdPath": "bgg_id",
  "where": [{ "path": "copies_in_library", "greaterThan": 0 }]
}
```

The condition leaves out games that the site catalogues but does not lend, such as games that it only sells.

## Consequences

The source does not support these features yet. Add each one as an optional config field when a source needs it, so existing configs keep working:

- **Other forms of pagination.** `pagination` counts pages with a query parameter. Tabletop.Events gives a total page count in the body, and Cardboard Connect gives a total item count. The source can read a total item count from the body. See [0032](0032-json-api-total-items.md). It can read a page count from a response header, not from the body. See [0029](0029-wordpress-rest-api.md).
- **Fixed request headers.** Cardboard Connect needs a custom header. The only header that a config can set holds a token from `tokenRequest`. See [0031](0031-json-api-token-request.md).
- **Errors in the body.** Cardboard Connect reports errors in a 200 response. `json_api` checks only the HTTP status.
- **Other conditions.** `where` supports only `greaterThan`, `notContains`, and `some`. See [0029](0029-wordpress-rest-api.md).

For a GraphQL API, use the `graphql` source. It sends headers and checks for errors in the body. See [0019](0019-graphql-source.md).
