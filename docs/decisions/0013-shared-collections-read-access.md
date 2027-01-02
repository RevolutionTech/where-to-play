# 0013: Read Access to Collections for bg-shortlist

Status: accepted (2026-12-20)

See [0022](0022-bg-shortlist-organizer-role.md): the `bg_shortlist_organizer` role reads these tables now. It replaced the access of `authenticated`, which can read nothing here.

## Context

bg-shortlist is a second app in the same Supabase project. Its organizer signs in with Supabase Auth, so the app uses the `authenticated` role. bg-shortlist has a "Collection" filter: it shows games that are in any of, or all of, some collections. For this filter it must read `where_to_play.collections` and `where_to_play.collection_games`.

Before this change, `authenticated` had no `USAGE` on the `where_to_play` schema and no grant on its tables. Row level security was off on every table in the schema.

## Decision

- **bg-shortlist reads two tables as `authenticated`.** `collections` and `collection_games` have row level security, one select policy for `authenticated` (`collections_select_authenticated`, `collection_games_select_authenticated`), and `SELECT` granted to `authenticated`. The migration also grants `USAGE` on the `where_to_play` schema. This follows [0011](0011-shared-bgg-schema.md).
- **`anon` gets nothing.** No role has a write policy or a write grant. bg-shortlist never writes to `where_to_play`, and it never changes this schema.
- **Other tables stay closed.** `USAGE` on the schema lets `authenticated` see that every table exists. So `bgg_tag_removals` and `unmatched_names` also get row level security, with no policy and no grant. `drizzle.__drizzle_migrations` gets it too.
- **This app connects as the table owner.** Row level security does not limit the owner, so the server, the importer, the sync, and the Drizzle migrator work as before. The tables are not set to `FORCE ROW LEVEL SECURITY`.
- **The migration creates empty `authenticated` and `anon` roles when none exist.** Supabase has both roles. Plain PostgreSQL, which local development and CI use, has neither. Tests use `anon` to check that it gets nothing.

## Consequences

- bg-shortlist depends on these columns: `collections.id`, `name`, `kind`, `location`, and `is_private`; and `collection_games.collection_id` and `bgg_id`. Do not rename, drop, or change the type of them before you coordinate with bg-shortlist. Add columns freely.
- `location` is now a generated column. See [0034](0034-city-and-country.md).
- Private collections name individuals ([0004](0004-private-collections.md)). Step 3 of [0022](0022-bg-shortlist-organizer-role.md) removes the access of `authenticated`. Public sign-up must stay off until that migration is in production. After it, `bg_shortlist_organizer` is the only one of these roles that reads them. This role replaces the rule that the organizer must be the only account.
- A new table in `where_to_play` must turn on row level security. `bg_shortlist_organizer` has `USAGE` on the schema, and a table without row level security would only depend on the absence of a grant.
