# 0029: WordPress REST API

Status: accepted (2027-01-01)

## Context

Many cafe websites use WordPress. WordPress has a REST API at `/wp-json/wp/v2/` that can give the list of games as JSON. The `json_api` source ([0008](0008-json-api-source.md)) could not read it correctly:

- A custom field can hold a list, for example the locations that have a game. One API then has the games of all locations. No condition could test the elements of a list.
- The API gives at most 100 items for each page. It answers HTTP 400 for a page after the last one, not an empty page.
- The title of an item is HTML text, for example `Tic &#038; Toe`.

## Decision

The `json_api` source gets three optional settings. None of them is special to WordPress. A separate source kind would repeat most of `json_api`.

- **A `some` condition** in `where`: `{ "path": "...", "some": { "path": "...", "equals": "..." } }`. It keeps an item when the value at `path` is an array with at least one element that has exactly `equals` at the inner path. A value that is not an array does not match, because WordPress gives `false` or null for an empty list. The `graphql` and `page_script` sources have this condition too.
- **`pagination.totalPagesHeader`**: the name of the response header that holds the number of pages. WordPress uses `X-WP-TotalPages`. The source stops after that number of pages, counted from `start`. It still stops at an empty page. A missing header, or a value that is not a whole number, fails the import. A silent fallback could read only a part of the list.
- **`nameFormat: "html"`**: the source removes the markup from each name and decodes the character references.

A config for a WordPress site:

```json
{
  "url": "https://cafe.example/wp-json/wp/v2/games?per_page=100&orderby=id&order=asc&_fields=title,acf",
  "namePath": "title.rendered",
  "nameFormat": "html",
  "pagination": { "param": "page", "start": 1, "totalPagesHeader": "X-WP-TotalPages" },
  "where": [{ "path": "acf.shelves", "some": { "path": "shelf.branch", "equals": "North" } }]
}
```

## Consequences

- Each collection of a site with more than one location reads all pages of the API.
- A `some` condition tests one value in each element. It cannot test two values of the same element.
