# 0031: JSON API Token Request

Status: accepted (2027-01-01)

## Context

Board Game Gaia, a cafe, has a website that Wix hosts. The page gets the list of games from `https://www.wixapis.com/wix-data/v2/items/query`. The `json_api` source ([0008](0008-json-api-source.md)) could not read it:

- The API takes only a POST with a JSON body.
- The request needs a token in the `authorization` header. The site gives this token to each visitor at `/_api/v1/access-tokens`. The token expires after 4 hours, so a config cannot hold it.

## Decision

The `json_api` source gets two optional settings. Neither is special to Wix.

- **`jsonBody`**: the source sends a POST with this value as a JSON body, with `content-type: application/json`. A config has `form` or `jsonBody`, not both. The database does not keep the order of the keys, so the API must not depend on that order.
- **`tokenRequest`**: `{ "url": "...", "tokenPath": "...", "header": "..." }`. The source first sends a GET to `url`. It reads the string at `tokenPath` and sends it in the request header `header`, on each request for the list. It gets one token for each import. If there is no usable text at `tokenPath`, the import fails. The source does not log or save the token, and the error does not show the token or the response body.

A Wix source kind is the other option. We did not add one. It would repeat `json_api`, and a new source kind needs a database migration. These two settings also work for other APIs that give a public token to each visitor.

A config for a Wix site:

```json
{
  "url": "https://www.wixapis.com/wix-data/v2/items/query",
  "tokenRequest": {
    "url": "https://cafe.example/_api/v1/access-tokens",
    "tokenPath": "apps.<appDefId>.instance",
    "header": "authorization"
  },
  "jsonBody": {
    "dataCollectionId": "Games",
    "query": {
      "sort": [{ "fieldName": "_id", "order": "ASC" }],
      "paging": { "limit": 1000, "offset": 0 }
    }
  },
  "itemsPath": "dataItems",
  "namePath": "data.title",
  "bggIdPath": "data.bggId"
}
```

## Consequences

- Wix gives at most 1,000 items for each request. `pagination` changes only the query string, not the body. So the source reads at most 1,000 games of a Wix list, and it loses the other games with no error. Add pagination in the body when a source needs it.
- `tokenPath` holds the ID of a Wix app. If the site removes that app, the import fails, and the saved games stay.
- Use `tokenRequest` only for a public token that each visitor gets. A config must never hold a secret, because other apps can read it.
