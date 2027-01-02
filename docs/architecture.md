# Architecture

## Overview

```
Browser ──> client (React SPA) ──/api──> server (Hono) ──> PostgreSQL
```

- **Client:** a static SPA. It holds filter and search state in the URL, so views can be shared and bookmarked.
- **Server:** a stateless JSON API under `/api`. The client calls it through Hono's typed RPC client, so API types flow from server to client with no code generation.
- **Database:** PostgreSQL. Local in development (Docker), Supabase in production. One `DATABASE_URL` selects the database. The server uses Drizzle ORM with postgres.js. The app's own tables are in the `where_to_play` schema, and BGG game data is in the `bgg` schema. See [0002](decisions/0002-database.md) and [0011](decisions/0011-shared-bgg-schema.md).

## Same Origin

The client and server share one origin. In development, the Vite dev server sends `/api` requests to the server. In production, Vercel serves both the static files and `/api`. This removes the need for CORS configuration.

## Sign-In and Favorites

```
Browser ──> Supabase Auth (Google)     only to sign in and get an access token
Browser ──/api/me/favorites + token──> server ──> PostgreSQL
```

The server checks the token and reads the favorites of that user only. No cache keeps these responses. The `/api/games` and `/api/places` responses are the same for every user, and a shared cache keeps them, except for the games of a collection (see below). See [0024](decisions/0024-sign-in-and-favorites.md).

An admin also sees private collections. The client asks `/api/me` whether the user is an admin, and then uses the routes under `/api/admin`. No cache keeps these responses. See [0025](decisions/0025-admin-private-collections.md).

## BoardGameGeek Account

A signed-in user can link a BoardGameGeek username, under `/api/me/bgg-account`. The server reads the "Want to Play" list of that username from BGG and stores a copy. The collection page can then keep only the games on that list. No cache keeps these responses. See [0027](decisions/0027-bgg-account-link.md).

## Deployment

Production runs on Vercel's free Hobby plan. Vercel serves `client/dist` and runs the server as one Node.js function. GitHub Actions migrates the database and deploys after CI passes on `main`. See [0006](decisions/0006-deployment.md) and [deployment.md](deployment.md).

## Portable Server

The server runs on a free serverless tier, and it must be able to move to another one. For this reason:

- `server/src/app.ts` builds the app with web-standard APIs only. Each runtime gets a thin entry file: `server/src/server.ts` for local Node, and `server/src/vercel.ts` for Vercel.
- The entry file creates the database client and passes it to `createApp`. No module creates a client at top level.
- postgres.js runs with prepared statements turned off, so it works through Supabase's transaction pooler.
- The server keeps no state in memory between requests and runs no background jobs.

## Game Search

The search page gets game data from the BGG API at request time, through the server. The server adds the collections that own each game from the database. These are public collections, except on the admin routes. See [0005](decisions/0005-live-bgg-search.md).

## Game Page

The game page reads a game from the database when the database has the full details of the game. It calls the BGG API only for other games. See [0023](decisions/0023-game-page-from-database.md).

## Places Page

The places page (`/places`) lists the public collections and the digital platforms from the database. For an admin, it also lists the private collections. A user adds and removes favorites there.

## Collection Page

The collection page (`/places/$slug`) shows one collection and the date of its last import. Signed-in users also get its games from the database, with a search, filters, a sort, and pages. The server needs a token for this list, and no cache keeps it. The footer of the page links to a Google Form to report old data. See [0026](decisions/0026-collection-page.md).

## Collection Importer

A GitHub Actions workflow (`.github/workflows/bgg-sync.yml`) runs `server/scripts/import-collections.ts` each week. It reads the source of each row in `collections`, matches the games to BGG, and updates `collection_games`. It is a separate process, so the server still runs no background jobs. See [0003](decisions/0003-collection-importer.md).

Each collection also has a BGG tag on each of its games. BGG refuses logins from GitHub-hosted runners, so the workflow leaves tag changes pending in the database, and `pnpm tags:sync` applies them from a machine that BGG allows. See [0007](decisions/0007-bgg-tag-sync.md).

## BGG User Sync

The same workflow runs `server/scripts/bgg-sync.ts` each night. It copies one BGG user's collection and plays into the `bgg` schema, adds the games that the database lacks, and refreshes the details of the user's games. Each job writes a row to `bgg.sync_runs`. See [0012](decisions/0012-bgg-user-sync.md).

## Merged Games

BGG sometimes merges one game into another. The importer and the `things` job find the current game of an old ID, and store only the current ID. See [0028](decisions/0028-merged-bgg-games.md).

## Shared `bgg` Schema

This repo owns the `bgg` schema and the sync that writes it. It holds BGG games, their names, and tables for BGG collections, plays, and tags. Another app, bg-shortlist, reads it. Row level security gives the `bg_shortlist_organizer` role read access and no write access. The `authenticated` role, which each signed-in user gets, has no access. See [0022](decisions/0022-bg-shortlist-organizer-role.md).

Keep each change to `bgg` compatible with bg-shortlist. Add columns and tables freely. Do not rename, drop, or change the type of a column or table before you coordinate with bg-shortlist. See [0011](decisions/0011-shared-bgg-schema.md).

bg-shortlist also reads two tables in the `where_to_play` schema: `collections` and `collection_games`. It uses the same two roles, and it needs only these columns: `collections.id`, `name`, `kind`, `location`, and `is_private`; and `collection_games.collection_id` and `bgg_id`. Do not rename, drop, or change the type of them before you coordinate with bg-shortlist. Every other table in `where_to_play` has row level security and no policy, so these roles cannot read it. Turn on row level security on each new table. See [0013](decisions/0013-shared-collections-read-access.md).

A collection has a `city` and a `country`. `location` is a generated column, `city, country`, that stays for bg-shortlist. See [0034](decisions/0034-city-and-country.md).
