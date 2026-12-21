# 0014: Opt-in BGG Tags

Status: accepted (2026-12-20)

## Context

The importer tagged every game in every collection on BGG ([0007](0007-bgg-tag-sync.md)). This costs many BGG requests, and a tag sync of a large collection takes hours. Most of these tags are not useful. Only some collections work as tags on the owner's BGG account.

## Decision

- **A null `bgg_tag` means "do not sync".** The tag sync, the import, and the tag audit skip a collection with no `bgg_tag`.
- **Today we tag these collections:** the conventions KublaCon, EBBG Con, DunDraCon, and PAX Unplugged; the cafes in the SF Bay Area and Southwestern Ontario; and the private collections.
- **A new collection has no tag.** The `add-collection` skill sets a tag only when the user asks for one.
- **An upsert that changes `bgg_tag` resets the tag state.** In one transaction, it sets `bgg_tagged_at` to null on the rows of the collection, and it deletes the `bgg_tag_removals` rows of the old tag. BGG must match the database. When sync is off, no stale state stays in the database. When sync is on, or the tag has a new name, the next sync adds the tag to every game.

## Consequences

- The sync does not remove the old tags from BGG. A person removes them with BGG's tag deletion page: https://boardgamegeek.com/tags/delete.
- `pnpm tags:audit` lists these old tags under other tags, until a person removes them.
- An upsert that keeps the same `bgg_tag` changes no tag state.
