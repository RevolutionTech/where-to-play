# 0021: Page Script Source

Status: accepted (2026-12-31)

## Context

Marché is a board game cafe in Melbourne. Its library page is built with Next.js. The HTML of the page has only the first games of the list. The full list is in a script of the page, as `JSON.parse('[...]')`. Bundlers (the tools that build the scripts of a site, such as webpack) often write imported JSON this way. The name of the script changes at each site build.

So `web_page` cannot read the full list. `json_api` calls an API, and the page does not use one. `framer_page` reads JSON that is in the HTML, in one Framer format where records refer to each other by index. A script holds JSON inside a JavaScript string, so it needs a different reader.

We rejected a config that points at the script, because the next site build would break it. We rejected running the script, because the importer must never run the code of a site.

## Decision

- **A `page_script` source kind reads a JSON list from the scripts of a page.** The source is named for the technique, not for a platform.
  - `url` is the page.
  - `namePath`, `bggIdPath` (optional), and `where` (optional) work as for `json_api`.
- **The source reads each script from the same origin as the page.** It finds each `JSON.parse` of a string literal, decodes the string escapes, and parses the JSON. It does not run any code.
- **The list is the array with text at `namePath`.** The import fails when no array or more than one array has it. The importer must not guess.
- **A problem fails the import.** The import also fails when a script does not load, and when no item meets the conditions. The collection keeps its games.

Marché's config:

```json
{ "url": "https://boardgames.mbgcafe.com.au/", "namePath": "name" }
```

## Consequences

- The source does not read a list that is written as plain JavaScript objects. That needs a JavaScript parser.
- The source does not read inline scripts, scripts from another origin, or scripts that the page loads only after a user action.
- A site build can change how the list is written. Then the import fails.
- If the site adds a second list with the same `namePath`, the import fails until the config can tell the lists apart.
- Each import requests every script of the page, one after another.
