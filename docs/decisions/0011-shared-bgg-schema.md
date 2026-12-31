# 0011: Shared `bgg` Schema

Status: accepted (2026-12-20)

See [0022](0022-bg-shortlist-organizer-role.md): the `bg_shortlist_organizer` role reads the `bgg` schema now. It replaced the access of `authenticated`, which can read nothing here. A new `bgg` table needs its policy and its grant for `bg_shortlist_organizer` only.

## Context

A second app, bg-shortlist, needs BGG game data too: games, names, a user's BGG collection, plays, and tags. Until now, this repo kept games in `where_to_play.games` and `where_to_play.game_names`, and the weekly importer wrote them. Two apps that each fetch and store the same BGG data would duplicate work and differ over time.

`where_to_play.games` had an internal ID as its primary key, because the first design expected games that are not on BGG ([0002](0002-database.md)). No such game ever existed. The internal ID only made each query join through `games` to get a BGG ID.

## Decision

- **A `bgg` Postgres schema holds the BGG data.** This repo owns it and the sync that writes it. bg-shortlist reads it.
- **`bgg_id` is the game key everywhere.** `bgg.games.bgg_id` is the primary key. `bgg.game_names`, `where_to_play.collection_games`, and every other table refer to it. The internal `games.id` and `game_names.id` are dropped.
- **`bgg.games` gets `type` (`base_game` or `expansion`), `weight`, and `image_url`.** The sync writes `type` and `image_url` from the BGG thing response. `weight` stays empty until a later change fills it.
- **New tables for later syncs:** `mechanics`, `game_mechanics`, `families`, `game_families`, `player_count_votes`, `users`, `collection_items`, `plays`, `game_tags`, and `sync_runs`. They start empty.
- **Read-only access through row level security.** Every `bgg` table has row level security, and one policy that lets the `authenticated` role select. No other role has a policy, and no role has a write policy. The migration also grants `USAGE` on the schema and `SELECT` on its tables to `authenticated`, because a policy alone gives no access.
- **The migration moves the data in one transaction.** It copies games and names into `bgg`, changes `collection_games` to use `bgg_id`, checks the row counts, and only then drops the old tables. A failed check rolls back everything. The migration also stops if a game has no `bgg_id`.
- **The migration creates an empty `authenticated` role when none exists.** Supabase has the role. Plain PostgreSQL, which local development and CI use, does not.

## Consequences

- bg-shortlist depends on the shape of `bgg`. Add columns and tables freely. Do not rename, drop, or change the type of a column or table before you coordinate with bg-shortlist.
- A migration that adds a `bgg` table must also turn on row level security, add the select policy, and grant `SELECT` to `authenticated`. The grant in this migration covers only the tables that exist now.
- This repo cannot store a game that is not on BGG. If that need comes back, it needs a new table or a new key.
- Seed data and tests that truncate `bgg.games` must use `CASCADE`, because other `bgg` tables refer to it.
- Code that read `where_to_play.games` must read `bgg.games`. The BGG ID is already the value that code needs, so the join through the internal ID is gone.
