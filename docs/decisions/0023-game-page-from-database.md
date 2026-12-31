# 0023: Game Page From the Database

Status: accepted (2026-12-31)

## Context

The game page called the BGG thing API for every view (see [0005](0005-live-bgg-search.md)). So each view waited for BGG, and the page lost its image and digital implementations when BGG was down.

The database now holds the full details of nearly every stored game: the image, and the BGG families that record the digital implementations. A sync refreshes each game about once a week.

## Decision

- **`GET /api/games/:bggId` reads a game with stored details from the database.** A game has stored details when `bgg.games.details_synced_at` is set. The server sends no BGG request for it.
- **Other games still come from BGG.** These are the games that the database does not have, or has without details. The server does not save the BGG answer. The sync and the importer are the only writers of game data.
- **The database is the fallback for a BGG failure.** When a game is stored without details, the server answers with what the database knows. It does not allow a cache to keep this answer. It returns 502 only when the database does not have the game.
- **Each digital implementation has its BGG family ID and its name.** The ID does not change when BGG renames a family, so other features can refer to a platform by it.

## Consequences

- The data on a game page can be about a week old.
- The page of a game with stored details works when BGG is down.
- Search still needs BGG.
