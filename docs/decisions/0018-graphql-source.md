# 0018: GraphQL Source

Status: accepted (2026-12-30)

## Context

The Dice Cup (Nottingham) loads its library in the browser from the Shopify Storefront API. That API uses GraphQL, a query language for APIs.

The `json_api` source cannot read it. It cannot send a JSON body or headers. It cannot follow a cursor (a mark that tells where the next page starts). It cannot detect errors in an HTTP 200 reply.

## Decision

- **A `graphql` source kind sends a query to a GraphQL API.** The source is named for the format, not for Shopify. The query says what is specific to Shopify.
  - `url`, `query`, and `headers` (optional) describe the request.
  - `itemsPath`, `namePath`, `bggIdPath`, and `where` work as in [0008](0008-json-api-source.md). Query aliases give each value a stable path.
  - `pageInfoPath` (optional) is the path to a `{ hasNextPage endCursor }` object. The query must then declare `$cursor`.
- **An `errors` list in the reply fails the import, also when the reply has data.** Shopify returns HTTP 200 with `errors` when the token is missing. It returns HTTP 401 when the token is wrong. The import fails in both cases, and the collection keeps its games.
- **`headers` must hold public values only.** bg-shortlist users can read `source_config` ([0013](0013-shared-collections-read-access.md)). Never commit a secret or store a secret there.
- **A person updates a changed token.** The person copies the new token from the `data-storefront-token` attribute of the page. Then the person runs `upsert-collections.ts` again. We rejected automatic reading of the token from the page. It adds a scraper for an event that may be rare.
- **A `notContains` condition leaves out items by a text.** The cafe's site hides the games with the flag Missing, and this condition does the same. An exact comparison fails on a list with two flags.

The Dice Cup's config:

```json
{
  "url": "https://the-dice-cup.myshopify.com/api/2025-01/graphql.json",
  "query": "query($cursor:String){metaobjects(type:\"game\",first:250,after:$cursor){nodes{title:field(key:\"title\"){value} bggId:field(key:\"bgg_id\"){value} flags:field(key:\"flags\"){value}} pageInfo{hasNextPage endCursor}}}",
  "headers": { "X-Shopify-Storefront-Access-Token": "<public token>" },
  "itemsPath": "data.metaobjects.nodes",
  "namePath": "title.value",
  "bggIdPath": "bggId.value",
  "where": [{ "path": "flags.value", "notContains": "Missing" }],
  "pageInfoPath": "data.metaobjects.pageInfo"
}
```

## Consequences

- If a site renames the field in a condition, the condition stops excluding items. There is no warning.
- Items that share a BGG ID become one game, for example "Codenames" and "Codenames: XL". So the import count is lower than the item count.
- Shopify serves a newer API version when it retires the version in the URL. If that version removes a field, the import fails with the GraphQL error.
- The source sends no variable other than `$cursor`.
