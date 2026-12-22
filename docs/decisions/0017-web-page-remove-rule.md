# 0017: Web Page Remove Rule

Status: accepted (2026-12-21)

## Context

The `web_page` source reads the text of each element that the last scraper rule selects, as one game name. This fails when the element also holds other text.

Bard and Baker (Troy, NY) lists each game in a `<p>`. The shelf code of the game is in a child `<strong>`, for example `5 Minute Dungeon <strong>(R4)</strong>`. The codes vary: `(1B)`, `(I1 + W6)`. The `<p>` is the smallest element that holds the whole name, so the scraper rules cannot select the name alone.

## Decision

- **An optional `removeRule` is one scraper rule that the source applies inside each selected element.** The source removes the elements that it matches before it reads the text.
- **We rejected a regex pattern that strips text.** A pattern is harder to write and to review. The page markup already marks the extra text. A pattern can also cut real parentheses in a game name, such as "Catan (5-6 Player Extension)".
- **`element` goes to the CSS selector unchanged.** It accepts pseudo-classes such as `:not()` and `:has()`. Existing collections rely on this, and a test covers it.

Bard and Baker's config:

```json
{
  "url": "https://www.bardandbaker.com/games",
  "scraperRules": [
    { "element": "div", "attributes": { "class": "sqs-html-content" } },
    { "element": "p:has(> strong)" }
  ],
  "removeRule": { "element": "strong" }
}
```

## Consequences

- There is one remove rule only.
- The rule cannot remove plain text that has no element of its own.
- An intro paragraph that also matches the last rule becomes an unmatched name, or a blank name, which the importer drops.
