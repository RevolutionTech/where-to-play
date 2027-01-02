# 0030: Web Page Page Numbers

Status: accepted (2027-01-01)

## Context

Some sites give a list as plain HTML pages that take a page number, with no "next" link. K Fée des Jeux lists its games in this way: `http://www.kfeedesjeux.com/jeux_load.php?page=N` has 24 names on each page. It has 37 pages, and page 38 has no games. The `web_page` source could only follow a "next" link ([0009](0009-web-page-pagination.md)).

## Decision

- **An optional `pagination` setting counts pages with a query parameter.** It is `{ "param": "page", "start": 1 }`, as for `json_api` ([0008](0008-json-api-source.md)). The source requests the URL with `param` set to `start`, then `start + 1`, and so on. It keeps the other query parameters of the URL. [0033](0033-web-page-form-and-json-html.md) adds a step other than 1, and a parameter in a form body.
- **The source stops at the first page on which the scraper rules select no element.**
- **The source waits 1 second between pages, and fails after 200 pages.** A site that ignores the parameter cannot make the import loop.
- **A config has `pagination` or `nextPageRule`, not both.** The config type does not allow both.

K Fée des Jeux's config:

```json
{
  "url": "http://www.kfeedesjeux.com/jeux_load.php",
  "scraperRules": [{ "element": "span", "attributes": { "class": "card-title" } }],
  "pagination": { "param": "page", "start": 1 }
}
```

We did not use the `X-Has-More` response header of this site. An empty page is a more general sign, because it does not need a header from the site.

## Consequences

- The import requests one page more than the list has.
- A site that answers an HTTP error for a page after the last one does not fit. A site that repeats the last page does not fit either. Both imports fail.
