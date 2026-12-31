# 0018: Categories and Primary Publishers in `bgg`

Status: accepted (2026-12-30)

## Context

bg-shortlist needs to filter games by category and by primary publisher. It reads the `bgg` schema ([0011](0011-shared-bgg-schema.md)), which had neither.

BGG lists many publishers for a game. Most of them only distribute or translate it in one region. For example, Devir distributes Catan, but Devir is not a primary publisher of Catan.

The BGG XML API does not mark the primary publishers. BGG's website API does, but it is not documented, and it needs one request for each game.

## Decision

- **The sync saves categories** in `bgg.categories` and `bgg.game_categories`. They have the same shape as the tables for mechanics.
- **The primary publisher of a game is the first publisher in the BGG thing response.** `bgg.games.primary_publisher_id` holds it, and `bgg.publishers` holds its name. The other publishers are not saved.
- **This is an approximation, and it needs no extra BGG request.** We compared the first publisher with the mark in the website API for 64 games. The first publisher was a primary publisher for 62 of them.
- **Where to Play does not use this data.** Its search page and API have no category or publisher filter.

## Consequences

- A game can have two primary publishers. 10 of the 64 games had two. We keep only the first one.
- A game can have no primary publisher. UNO and Scrabble had none. We still keep the first publisher in the list, which can be a BGG placeholder such as "(Self-Published)".
- The data is incomplete at first. The nightly `things` job fills it, at most 3,000 games each night. A full pass takes about 6 nights.
- `primary_publisher_id` is null when BGG lists no publisher, and also until the first sync of the game after this change.
