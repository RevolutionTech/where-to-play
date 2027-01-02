# Source Kinds

How to recognize each source kind, and how to find the values of its `sourceConfig`. The config types are `SourceConfigByKind` in `server/src/db/schema.ts`. The fetchers are in `server/src/importer/sources/`. Read a fetcher when this file does not answer a question.

| Source kind | Recognize it by | BGG IDs |
|---|---|---|
| `bgg_collection` | `boardgamegeek.com/collection/user/<username>` | Yes |
| `cardboard_connect` | A library on Cardboard Connect; requests to `api.cardboardconnect.com` | Yes, for most games |
| `tabletop_events` | A library on `tabletop.events`; requests to `tabletop.events/api/library/...` | Yes, for most games |
| `airtable_shared_page` | `airtable.com/app.../shr...` | No |
| `framer_page` | A Framer page: `curl` shows a `<script type="framer/handover">`, and the HTML alone cannot select the right games | No |
| `page_script` | The HTML from `curl` has only part of the list, and a script of the page has all of it in `JSON.parse('...')` | Only with `bggIdPath` |
| `google_sheet` | `docs.google.com/spreadsheets/d/<id>` | No |
| `csv` | A CSV file; a Google Sheet link with `/d/e/2PACX-...` and `output=csv`, often seen in network requests | Only with `bggIdColumn` |
| `json_api` | Any page that loads the list in one JSON response, or in pages that a page number selects; a WordPress REST API (`/wp-json/wp/v2/`) | Only with `bggIdPath` |
| `graphql` | A page that loads the list with POST requests to a GraphQL API (`graphql` or `graphql.json` in the address) | Only with `bggIdPath` |
| `notion_database` | A `notion.site` page, or an `/ebd/` iframe; requests to `/api/v3/queryCollection` | No |
| `pdf` | A link to a `.pdf` file whose text you can select, with one game name on each line | No |
| `web_page` | A page (or a list of pages with "next" links or page numbers) whose HTML from `curl` has the game names in it; a "load more" list that gets HTML, as text or inside JSON | No |

## bgg_collection

```json
{ "username": "Thegameparlour" }
```

- The username is the path segment after `/collection/user/`.
- The importer reads the games that the user marks as owned, and leaves out expansions. The query string of the link (`?own=1&subtype=boardgame`) has no effect. If the location uses a different filter on BGG (for example "for trade" for its library), tell the user that the importer reads owned games only.
- BGG gives stats with the collection. The importer uses them to refresh the details of the games.

## cardboard_connect

```json
{ "instanceId": "mbfrivpj" }
```

- Open the library in a browser, and read the network requests. The requests to `api.cardboardconnect.com` have the instance ID in the `cbc-instance` header.
- The importer reads all games, including games that are checked out.

## tabletop_events

```json
{ "username": "board-game-adventures", "libraryId": "3C08058E-31AC-11EE-83FD-F1B1818EEC5D" }
```

- `libraryId` is the ID in the requests to `tabletop.events/api/library/<libraryId>/librarygames`. Read it from the network requests of the library page, or from the Tabletop.Events API (`tabletop.events/api/...`).
- `username` is the convention organizer's handle in the Tabletop.Events URLs. The importer does not use it. It is there for people who read the config.

## airtable_shared_page

```json
{ "url": "https://airtable.com/appXXXXXXXXXXXXXX/shrXXXXXXXXXXXXXX" }
```

- Use the shared link or the embed link. The URL must contain both the `app...` ID and the `shr...` ID.
- The importer reads the primary column of each table that the page shows. If the game name is not the primary column, this source does not fit.
- Airtable has no public API for shared pages. The importer uses the request that the page makes in a browser.

## framer_page

```json
{
  "url": "https://fortress.games/boardgames",
  "nameField": "M4o2GfOtzMXCVVkm4QCWZHW",
  "where": [{ "field": "e7GnGd3ht", "endsWith": "-syd" }]
}
```

See `docs/decisions/0020-framer-page-source.md`.

- Try `web_page` first. Use `framer_page` when the HTML elements cannot select the right games. A page that filters the list in the browser (for example a control for each city) is a clue: the data tells the games apart, but the HTML does not.
- The data is in `<script type="framer/handover" id="__framer__handoverData">`. It is one JSON array. An object in the array is a record. Its keys are field IDs, and its values are indexes into the array. The value at an index can be `{"type": 6, "value": <index>}`, which points to the text.
- To find the field IDs, choose a game that you see on the page. Find the index of its title in the array, then the index of the `{"type": 6, ...}` object that points to the title. The key with that index in a record is `nameField`. Then follow the other fields of the same record to find the field that tells the games apart, such as a slug.
- `where` is optional. A record must meet every condition. `endsWith` compares the end of the text exactly.
- Do not use a slug as the name. `nameField` must hold the title that the location shows.
- Compare the count for each value of the condition with the page. The counts of all locations must add up to the number of games on the page.

## page_script

```json
{ "url": "https://boardgames.mbgcafe.com.au/", "namePath": "name" }
```

See `docs/decisions/0021-page-script-source.md`.

- Try `web_page` and `json_api` first. Use `page_script` when the HTML has only the first games, and the browser shows more games without a request for data. A Next.js or webpack site often does this.
- To recognize it, choose a game that the HTML from `curl` does not have. Then search for its name in the scripts that the page loads (the browser's network requests, or each `<script src>`). The list fits when the script has it as `JSON.parse('[...]')`.
- `url` is the page, not the script. The name of the script changes at each site build.
- The source fails when the scripts have more than one list with text at `namePath`. Choose a `namePath` that only the list of games has. If there is no such path, the source does not fit.
- A list that is written as plain JavaScript objects (`[{name:"Azul"}]`) does not fit.
- `namePath`, `bggIdPath`, and `where` work as for `json_api`.
- Compare the count of the games with the count that the page shows.

## google_sheet

```json
{ "url": "https://docs.google.com/spreadsheets/d/<id>/edit", "sheetName": "Games" }
```

- The importer reads column A, under one header row. If the names are in another column, or the sheet has more than one header row, this source does not fit as it is.
- `sheetName` is the name of the tab. Leave it out to read the first visible tab.
- The sheet must be viewable by anyone with the link, because the importer reads it with an API key, not with an account.
- A sheet that the website embeds (`/pubhtml`, or an `iframe`) has the spreadsheet ID in its URL. A `/d/e/2PACX-...` link is a "publish to the web" link, and its ID is not the spreadsheet ID. Use `csv` with the published link and `output=csv`.

## csv

```json
{
  "url": "https://docs.google.com/spreadsheets/d/e/2PACX-.../pub?gid=0&single=true&output=csv",
  "nameColumn": "Game",
  "bggIdColumn": "URL",
  "where": [{ "column": "Hidden?", "equals": "FALSE" }]
}
```

See `docs/decisions/0010-csv-source.md`.

- Use it for a Google Sheet that is published to the web (a `/d/e/2PACX-...` link). For a published sheet, set `output=csv` in the link. Prefer `google_sheet` only when the sheet has the normal `/d/<id>` link and the names are in column A with no BGG IDs.
- Columns are the header names in the first row, exactly as written.
- `bggIdColumn` can hold a BGG ID or a link to the game on BoardGameGeek.
- Use `where` to leave out rows that the location does not have for play, as for `json_api`. Each condition compares the cell text exactly, for example `"FALSE"`.

## json_api

```json
{
  "url": "https://www.tabletoplibrary.com/api/catalog",
  "itemsPath": "games",
  "namePath": "title",
  "bggIdPath": "bgg_id",
  "where": [{ "path": "copies_in_library", "greaterThan": 0 }]
}
```

See `docs/decisions/0008-json-api-source.md`.

- Find the request in the browser's network requests: a JSON response that holds the list of games. Then fetch it with `curl`, to make sure that it works with no cookies or special headers.
- `itemsPath` is the path to the array of items. Leave it out when the response is the array.
- Paths are object keys joined by dots (`shelf.code`). They have no array indexes or wildcards.
- Use `where` to leave out items that the location does not have for play, for example games that it only sells, or games that it sold or lost. Look for a field such as a copy count or a status. Keep games that are archived, in storage, or checked out: the location still owns them, and a player can ask for them.
- A `greaterThan` condition keeps an item only when its value is a larger number. A `notContains` condition, such as `{ "path": "flags", "notContains": "Missing" }`, leaves out an item when its text or array contains the value. It keeps an item with no value.
- A `some` condition, such as `{ "path": "acf.shelves", "some": { "path": "shelf.branch", "equals": "North" } }`, keeps an item when the array at `path` has an element with exactly this value at the inner path. It leaves out an item when the value is not an array. Use it when one API has the games of more than one location.
- Use `form` when the API returns the list only to a POST with form fields, for example `{ "post": "location_id=1&search=" }`. Copy the fields from the request in the browser's network requests. With `form`, the source sends a POST.
- Use `jsonBody` when the API takes a POST with a JSON body, for example `{ "query": { "paging": { "limit": 1000 } } }`. The source sends it with `content-type: application/json`. Use `form` or `jsonBody`, not both. With neither, the source sends a GET.
- Use `tokenRequest` when the API needs a token that the site gives to each visitor, for example `{ "url": "https://cafe.example/token", "tokenPath": "access.token", "header": "authorization" }`. The source sends a GET to `url`, reads the text at `tokenPath`, and sends it in `header` on each request for the list. It gets a new token for each import. Use it only for a public token. Never put a token or another secret in the config, because other apps can read it. See `docs/decisions/0031-json-api-token-request.md`.
- `bggIdPath` can hold a BGG ID or a link to the game on BoardGameGeek.
- Use `pagination` when the API returns a few items for each request and takes a page number in the query string, for example `{ "param": "page", "start": 0 }`. The source requests the URL with `param` set to `start`, then `start + 1`, and so on. It stops at the first page with no items. It waits 1 second between requests. It fails after 500 pages. Set `start` to the first page number that the API accepts (0 or 1). `url` can have other query parameters. The source keeps them.
- Set `totalPagesHeader` in `pagination` when the API gives the number of pages in a response header, and answers an error for a page after the last one. The source then stops after the last page. It fails when the header is missing.
- Set `totalItemsPath` in `pagination` when the body of each page gives the total number of items, for example `{ "count": 471, "results": [...] }` with `"totalItemsPath": "count"`. Use it when the API answers an error, such as HTTP 404, for a page after the last one. The source then stops when it has read that number of items. It fails when the value is missing or is not a number, or when a page is empty before the total. Use `totalItemsPath` or `totalPagesHeader`, not both. See `docs/decisions/0032-json-api-total-items.md`.
- Use `"nameFormat": "html"` when the names are HTML text, for example `Tic &#038; Toe`.
- A site with `/wp-json/` in its network requests or page links uses WordPress. Its lists are at `/wp-json/wp/v2/<type>`, and `/wp-json/wp/v2/types` shows the types. Use `per_page=100` (the maximum), `orderby=id&order=asc`, and `_fields` to get only the fields that you need. The config usually has `"namePath": "title.rendered"`, `"nameFormat": "html"`, and `"pagination": { "param": "page", "start": 1, "totalPagesHeader": "X-WP-TotalPages" }`. See `docs/decisions/0029-wordpress-rest-api.md`.
- Without `pagination`, the source makes one request. It has no fixed request headers, and no conditions other than `greaterThan`, `notContains`, and `some`. If the API needs one of these, see "When no source kind fits" in `SKILL.md`. Before you decide that the API has pages, try parameters that return everything, for example `?per_page=1000`, `?limit=10000`, or `?all=1`.

### Wix

A Wix site can keep its game list in a data collection.

- To recognize it, read the network requests of the page. A request to `https://www.wixapis.com/wix-data/v2/items/query` gets the list. Its JSON body has the `dataCollectionId`.
- The request needs a visitor token in the `authorization` header. `https://<site>/_api/v1/access-tokens` gives the tokens, and lists the apps of the site by their `appDefId`. The token is at `apps.<appDefId>.instance`. Use the app whose token gets the list.
- Use a `limit` of 1000, the maximum for one request, and sort by `_id`. The source cannot read the next 1000 items, and it gives no error. Make sure that the list has fewer than 1000 items.

```json
{
  "url": "https://www.wixapis.com/wix-data/v2/items/query",
  "tokenRequest": {
    "url": "https://www.boardgamegaia.pt/_api/v1/access-tokens",
    "tokenPath": "apps.017cce79-a135-40cb-bb57-796f5d375e6b.instance",
    "header": "authorization"
  },
  "jsonBody": {
    "dataCollectionId": "CatalogoCompletoPublicoBGG",
    "query": { "sort": [{ "fieldName": "_id", "order": "ASC" }], "paging": { "limit": 1000, "offset": 0 } }
  },
  "itemsPath": "dataItems",
  "namePath": "data.title",
  "bggIdPath": "data.bggId"
}
```

## graphql

```json
{
  "url": "https://library.example/api/graphql.json",
  "query": "query($cursor:String){games(first:250,after:$cursor){nodes{title bggId} pageInfo{hasNextPage endCursor}}}",
  "headers": { "X-Access-Token": "<public token>" },
  "itemsPath": "data.games.nodes",
  "namePath": "title",
  "bggIdPath": "bggId",
  "pageInfoPath": "data.games.pageInfo"
}
```

See `docs/decisions/0019-graphql-source.md`.

- Find the request in the browser's network requests: a POST with a `query` field in its JSON body. Copy the address and the query. Then send it with `curl`, to make sure that it works with no cookies.
- Some APIs need a token in a request header, for example `X-Shopify-Storefront-Access-Token`. Find the token in the request headers, or in the page HTML (for Shopify, the `data-storefront-token` attribute).
- Put only public values in `headers`: values that the website sends to every visitor. Other apps can read the config. Do not commit a token.
- `itemsPath`, `namePath`, `bggIdPath`, and `where` work as for `json_api`. Use query aliases to give each value a stable path.
- Use `pageInfoPath` when the API returns pages. The query must declare `$cursor`, pass it to `after`, and select `pageInfo{hasNextPage endCursor}`. Without `pageInfoPath`, the source makes one request.

## web_page

```json
{
  "url": "https://www.adventurersguildcafe.com/games",
  "scraperRules": [
    { "element": "div", "attributes": { "role": "tabpanel", "aria-label": "BOARD GAMES" } },
    { "element": "div", "attributes": { "class": "menu-item-option" } }
  ]
}
```

- The importer reads the HTML that the server sends, with a browser User-Agent. It does not run JavaScript. If `curl` does not show the names, this source does not fit.
- Each rule selects elements inside the elements that the rule before it selected. The text of each element that the last rule selects is one game name. So the last rule must select elements that contain only the name: no price, no description, no player count. If the extra text is in a child element, use `removeRule` instead (see below).
- An attribute must match its whole value, except `class`, which matches one class of the element. A list of values matches any one of them, for example `{ "class": ["game", "expansion"] }`.
- `element` accepts any CSS selector, including pseudo-classes such as `:not()` and `:has()`, for example `p:has(> strong)` or `li:not(.sold-out)`.
- Prefer attributes that describe the content (`role`, `aria-label`, semantic class names) to generated class names (`css-1x2y3z`), which change when the site is built again.
- If the element with the name also holds extra text in a child element (a shelf code, a price), set `removeRule` to a scraper rule that selects that child, for example `{ "element": "strong" }`. The source removes the matches before it reads the name. See `docs/decisions/0017-web-page-remove-rule.md`.
- If the list has more than one page, add a `nextPageRule` that selects the link to the next page, for example `{ "element": "a", "attributes": { "rel": "next" } }`. The source follows that link, with 1 second between pages, until a page has none. A list that loads more games with JavaScript ("load more") fits when the request gives HTML, as text or inside JSON. Find the request in the browser's network requests, and use `pagination`, `form`, and `htmlPath` (see below).
- If the pages have no "next" link, but the URL takes a page number, use `pagination`, for example `{ "param": "page", "start": 1 }`. The source requests the URL with `param` set to `start`, then `start + 1`, and so on. It keeps the other query parameters of `url`. It stops at the first page on which `scraperRules` select no element. It waits 1 second between requests, and fails after 200 pages. Make sure that a page after the last one has no element that the rules select. Use `nextPageRule` or `pagination`, not both. See `docs/decisions/0030-web-page-page-numbers.md`.
- If the list pages by offset (0, 50, 100), set `step` in `pagination` to the number of items on a page. The default is 1.
- Use `form` when the list comes from a POST with form fields. Copy the fields from the request. With `form`, the pagination parameter is a form field, not a query parameter. Do not use `form` with `nextPageRule`.
- Use `htmlPath` when the response is JSON that holds the HTML in a string, for example `"item-info"`. Join object keys with dots. The import fails when there is no string at the path. See `docs/decisions/0033-web-page-form-and-json-html.md`.

A Libib library (`libib.com/u/<username>`):

```json
{
  "url": "https://www.libib.com/u/example/get-account-items",
  "form": { "library_id": "1234567" },
  "htmlPath": "item-info",
  "scraperRules": [{ "element": "div", "attributes": { "class": "item-title" } }],
  "pagination": { "param": "offset", "start": 0, "step": 50 }
}
```

To find the ID, open the library page in a browser, and read the network requests. The `get-account-items` request has the ID in its `library_id` form field.

## notion_database

```json
{ "url": "https://example.notion.site/ebd/27623f06b11e4d868d6827184cd38a2a?v=227524856b9f8060ab4b000c31bbf8a7" }
```

See `docs/decisions/0016-notion-database-source.md`.

- The link must have `?v=<view id>`. Open the right view tab in the browser: the `v=` value in the address is the view ID.
- The importer reads exactly the rows that the view's filters allow. Pick a view that shows only games. If every view shows other items too (for example video games), the source does not fit as it is.
- The name of a game is the title property of its row.

## pdf

```json
{ "url": "https://example.com/game-library.pdf", "fontSize": { "min": 10.2, "max": 10.8 } }
```

See `docs/decisions/0015-pdf-source.md`.

- Each line of text is one game name. A PDF with player counts or prices on the same line as the name does not fit as it is.
- A scanned PDF (an image of text) does not fit. Try to select text in the PDF: if you cannot, skip it.
- `fontSize` is optional. It keeps only the lines whose font size, in points, is in the range. Use it to leave out headings and notes.
- To find the sizes, run `pnpm exec tsx scripts/preview-sources.ts <list.json> --names` without `fontSize`. Headings and notes show in the list. Then read the font sizes of the names and of the headings with `unpdf` (`getTextContent()` gives each item's `transform`; the font size is `Math.hypot(transform[2], transform[3])`), and set a range that holds only the names.
