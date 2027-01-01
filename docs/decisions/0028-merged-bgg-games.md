# 0028: Follow Games That BGG Merges

Status: accepted (2026-12-31)

## Context

BoardGameGeek (BGG) sometimes merges one game into another. The XML API then leaves the old ID out of its answer, and does not say where the game went. A stored game with the old ID never gets its details. A source that still sends the old ID loses the game from its collection.

The BGG website uses a JSON API, `api.geekdo.com/api/geekitems`. BGG does not document it. For a merged ID, it redirects to the current item. It needs no sign-in.

## Options Considered

- **Keep a table of merges.** Imports ask BGG less, and old links to game pages can work. It saves only about 14 requests each week, and it adds a shared table to maintain.
- **Look up in memory, and store only the current ID.** Each import asks BGG again about each old ID.

## Decision

- **The app asks the geekitems API about each ID that the XML API leaves out.** It sends no API token and no cookie there. A current item that is not a board game or an expansion does not count.
- **The app stores only the current ID.** The importer puts the current game in the collection.
- **The `things` job moves a stored old game.** It moves the collections, names, BGG collection items, plays, tags, and "Want to Play" entries to the current game, and deletes the old game.
- **The merge adds no BGG tag removal for the old ID.** BGG can apply that removal to the current game. The tag sync tags the current game again.
- **A failed lookup removes no game.** The import of that collection adds games, and removes none, because the old ID can stand for a game that the collection has.

## Consequences

- The lookups repeat at each import.
- After a failed lookup, games that left a source stay until an import with no failed lookup.
- If BGG closes the address and answers with an error, merges stop being found. The affected collections then remove no games until someone acts. If it answers 404, the app reads that as "no merge", and the games leave their collections.
- The page of a merged game's old ID shows "not found".
- The tables of bg-shortlist can keep old IDs.
- The game ID of a row in `where_to_play.collection_games`, `bgg.plays`, and other tables can change.
