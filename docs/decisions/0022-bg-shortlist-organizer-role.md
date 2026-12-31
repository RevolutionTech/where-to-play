# 0022: A Role for the bg-shortlist Organizer

Status: accepted (2026-12-31)

## Context

bg-shortlist reads the `bgg` schema ([0011](0011-shared-bgg-schema.md)) and `where_to_play.collections` and `collection_games` ([0013](0013-shared-collections-read-access.md)) as the `authenticated` role. Soon the public will sign in to the Supabase project with Google. Each of those users gets the `authenticated` role.

Some of this data belongs to the organizer only: private collections ([0004](0004-private-collections.md)), and the plays, BGG collection, and tags of the organizer ([0012](0012-bgg-user-sync.md)). Public users must not read it.

## Decision

- **A `bg_shortlist_organizer` role reads what bg-shortlist needs.** It has `USAGE` on the `bgg` and `where_to_play` schemas, `SELECT` on each `bgg` table, `where_to_play.collections`, and `where_to_play.collection_games`, and a select policy on each of these tables (`<table>_select_bg_shortlist_organizer`). It has no write grant and no write policy. `bgg_tag_removals` and `unmatched_names` stay closed to it.
- **Only the server of bg-shortlist uses the role.** It switches to the role with `SET LOCAL ROLE`, for requests of the organizer only. The role has no login.
- **The migration creates the role when none exists,** because the migrations of bg-shortlist create it too. The migration grants the role to the migration user with `SET TRUE` and `INHERIT FALSE`. On Supabase the migration user is not a superuser, so it cannot switch to the role without this grant.

## Rollout

1. This repo adds the role and its read access, and keeps the access of `authenticated`.
2. bg-shortlist switches to `bg_shortlist_organizer`.
3. This repo removes the access of `authenticated`: its policies, its grants on tables, and its `USAGE` on the two schemas. Migration `0024_remove_authenticated_access` does this step.

## Consequences

- Public sign-up can open only after the migration of step 3 is in production. Until then, each `authenticated` user reads all the data above.
- A migration that adds a `bgg` table must also turn on row level security, add the select policy for `bg_shortlist_organizer`, and grant `SELECT` to it. It must give nothing to `authenticated`.
- Supabase's Data API cannot switch to this role, because the role is not granted to the `authenticator` role.
