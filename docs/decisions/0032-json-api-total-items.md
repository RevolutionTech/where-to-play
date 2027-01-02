# 0032: JSON API Total Items

Status: accepted (2027-01-01)

## Context

Some paged APIs answer HTTP 404 for a page after the last one. The Django REST Framework does this by default. The `json_api` source ([0008](0008-json-api-source.md)) requests pages until a page is empty, so the 404 fails the import. These APIs give the total number of items in the body of each page:

```json
{ "count": 471, "next": "...", "results": [] }
```

## Decision

`pagination` gets an optional `totalItemsPath`: the path to the total number of items in the body.

- The source stops when the number of items that it read is at least the total. It then makes no more requests. It counts all items, before the `where` conditions.
- A missing value, or a value that is not a whole JSON number of 0 or more, fails the import.
- A page that is empty before the total fails the import. A silent stop could import only a part of the list.
- A config has `totalItemsPath` or `totalPagesHeader`, not both.

A config:

```json
{
  "url": "https://cafe.example/api/games/?page_size=100",
  "itemsPath": "results",
  "namePath": "title",
  "pagination": { "param": "page", "start": 1, "totalItemsPath": "count" }
}
```

## Consequences

- The source reads the total from each page. If the total changes during an import, the newest value applies.
- The source does not follow the `next` link.
