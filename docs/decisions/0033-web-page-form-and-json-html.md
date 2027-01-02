# 0033: Web Page Form Posts and HTML in JSON

Status: accepted (2027-01-01)

## Context

Some sites show the first games of a list, and load more with JavaScript. Libib is one. Its library page sends a POST with the form fields `library_id` and `offset`. The answer is JSON, and one string in it holds the HTML of the next 50 items:

```json
{ "outcome": "success", "item-info": "<div class=\"item-title\">5 Minute Dungeon</div>..." }
```

The source does not need to run JavaScript to read this list. The `web_page` source could only send a GET, read an HTML response, and count pages by 1 ([0030](0030-web-page-page-numbers.md)).

## Decision

The `web_page` source gets three optional settings:

- **`form` sends a POST with these fields as a form body**, as for `json_api` ([0008](0008-json-api-source.md)). With `pagination`, the parameter goes in the form body, not in the URL. A config has `form` or `nextPageRule`, not both, because a link is a GET.
- **`htmlPath` reads the HTML from a JSON response.** It is the dot-separated path to a string. The import fails when there is no string at the path. An error answer must not look like an empty last page, because the source would then import only a part of the list. An empty string is a page with no games.
- **`pagination.step` is the amount that the parameter grows for each page.** It is 1 by default.

A config for a Libib library:

```json
{
  "url": "https://www.libib.com/u/example/get-account-items",
  "form": { "library_id": "1234567" },
  "htmlPath": "item-info",
  "scraperRules": [{ "element": "div", "attributes": { "class": "item-title" } }],
  "pagination": { "param": "offset", "start": 0, "step": 50 }
}
```

We did not add a `libib` source kind. Each setting is general, and no database migration is necessary. We did not use a headless browser. It is slower and heavier, and it needs rules for each site to load the full list.

## Consequences

- If Libib changes its requests, each Libib config needs an update.
- The import makes one request more than the list has pages.
