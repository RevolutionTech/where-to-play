# AGENTS.md

## Project Overview

Where to Play is a hobby web app. It helps gamers find public places where they can play a specific board game. A user searches for a board game by name. The app then lists the conventions and board game cafes that have that game in their collection.

Today, each cafe or convention publishes its collection in a different place: a spreadsheet, an Airtable page, a Tabletop.Events or Cardboard Connect library, a JSON API, a custom web page, or a BoardGameGeek (BGG) collection. Where to Play brings these sources together in one search.

The app has a React SPA (`client/`) and an API server (`server/`). The server reads from PostgreSQL: a local database in development, Supabase in production. See `docs/architecture.md` for how the parts fit together.

## Repo Structure

- `client/`: React SPA (Vite).
  - `src/routes/`: file-based routes (TanStack Router). `src/routeTree.gen.ts` is generated. Do not edit it.
  - `src/components/ui/`: shadcn/ui components. Add new ones with `pnpm dlx shadcn@latest add <name>` from `client/`.
  - `src/lib/api.ts`: typed API client (Hono RPC). It imports `AppType` from the server.
  - `src/lib/collection.ts`: reads one collection, for its page and for the footer of that page.
  - `src/lib/admin.ts`: tells the pages to use the admin routes. It also has the rules for the query keys of admin data, so that this data leaves the screen on sign-out.
  - `src/lib/bgg-account.ts`: the linked BoardGameGeek account. It asks the server again while BGG prepares a list.
  - `src/lib/auth.ts`: sign-in with Supabase Auth. It returns null when the `VITE_SUPABASE_` variables in `client/.env.example` are not set, and the site then has no sign-in. Tests pass a fake (`src/test/fake-auth.ts`). See `docs/decisions/0024-sign-in-and-favorites.md`.
- `server/`: Hono API server. All routes are under `/api`.
  - `src/app.ts`: `createApp({ db, bgg, verifyAccessToken, adminUserIds })` builds the app. It must not use Node-only APIs, so it can run on serverless runtimes. Each entry point creates the database client, the BGG client, and the token check, reads the admin user IDs, and passes them in, so tests can control them.
  - `src/games/routes.ts`: game search and game details. Search calls BGG at request time (`docs/decisions/0005-live-bgg-search.md`). Game details come from the database, and from BGG only when the database has no full details of the game (`docs/decisions/0023-game-page-from-database.md`).
  - `src/auth/`: checks Supabase access tokens, and checks for an admin.
  - `src/admin/routes.ts`: the games and places routes under `/api/admin`, which include private collections. `src/me/routes.ts` tells the client whether the user is an admin. The public routes must never show a private collection, whatever the token, because a shared cache keeps their responses. `createGamesRoutes` and `createPlacesRoutes` need a `visibility` setting. See `docs/decisions/0025-admin-private-collections.md`.
  - `src/favorites/routes.ts`: the favorites of the signed-in user, under `/api/me/favorites`. Filter every query by the user ID from the token. Never add user data to `/api/games`, because a shared cache keeps those responses. See `docs/decisions/0024-sign-in-and-favorites.md`.
  - `src/bgg-account/`: the BoardGameGeek account of the signed-in user and the copy of its "Want to Play" list, under `/api/me/bgg-account`. `routes.ts` asks BGG, and `accounts.ts` has the queries. Filter every query by the user ID from the token. Never put a username in a log. The `wantToPlay` filter is in `src/places/routes.ts`. See `docs/decisions/0027-bgg-account-link.md`.
  - `src/places/routes.ts`: the list of collections and digital platforms, each collection, and the games of a collection. The games route needs a token, and no cache keeps its answers. See `docs/decisions/0026-collection-page.md`.
  - `src/bgg/client.ts`: the BGG API client. The server and the importer both use it.
  - `src/server.ts`: Node entry point for local development.
  - `src/vercel.ts`: entry point for the Vercel function. `pnpm build` bundles it into `dist/vercel.js`, and the root `api/index.js` loads that bundle.
  - `src/db/schema.ts`: Drizzle schema. The app's tables are in the `where_to_play` Postgres schema. BGG game data (`games`, `game_names`, and more) is in the `bgg` schema, which bg-shortlist also reads. bg-shortlist reads it as the `bg_shortlist_organizer` role, so each new `bgg` table needs a policy and a grant for that role. Give the `authenticated` role nothing, because any user can get it; see `docs/decisions/0022-bg-shortlist-organizer-role.md`. Keep changes to `bgg` compatible with it; see `docs/decisions/0011-shared-bgg-schema.md`. `bgg.games.bgg_id` is the game key everywhere. bg-shortlist also reads `where_to_play.collections` and `where_to_play.collection_games`; do not rename, drop, or change the type of their columns before you coordinate with it, and turn on row level security on each new `where_to_play` table; see `docs/decisions/0013-shared-collections-read-access.md`. A collection has `city` and `country`. `location` is generated from them for bg-shortlist; see `docs/decisions/0034-city-and-country.md`.
  - `src/db/client.ts`: `createDatabase(url)`. Do not create a client at module top level.
  - `src/db/seed.ts`: sample data. `scripts/seed.ts` runs it, only against localhost.
  - `drizzle/`: SQL migrations. Generate them with `pnpm db:generate`. Do not edit `drizzle/meta/`.
  - `src/importer/`: the collection importer. `sources/` has one fetcher for each `source_kind`. `json_api` reads any JSON API that its config describes; see `docs/decisions/0008-json-api-source.md`. It can also read a WordPress REST API; see `docs/decisions/0029-wordpress-rest-api.md`. It can also send a JSON body, and get a public token before the list; see `docs/decisions/0031-json-api-token-request.md`. It can also stop at the total number of items that a paged API gives; see `docs/decisions/0032-json-api-total-items.md`. `graphql` sends a query to a GraphQL API, and can read all pages by cursor; see `docs/decisions/0019-graphql-source.md`. `framer_page` reads the CMS records that a Framer page embeds in its HTML; see `docs/decisions/0020-framer-page-source.md`. `page_script` reads a JSON list that a site bundles into one of its scripts; see `docs/decisions/0021-page-script-source.md`. `csv` reads any CSV file, for example a Google Sheet published to the web; see `docs/decisions/0010-csv-source.md`. `notion_database` reads a public Notion database view, with the rows that the view's filters allow; see `docs/decisions/0016-notion-database-source.md`. `pdf` reads the text of a PDF, one line for each game name; see `docs/decisions/0015-pdf-source.md`. `web_page` can follow "next page" links; see `docs/decisions/0009-web-page-pagination.md`. It can also read numbered pages; see `docs/decisions/0030-web-page-page-numbers.md`. It can also send a form POST, and read HTML from a JSON response, for "load more" lists; see `docs/decisions/0033-web-page-form-and-json-html.md`. It can also remove child elements, such as a shelf code, from each name; see `docs/decisions/0017-web-page-remove-rule.md`. `scripts/import-collections.ts` runs it.
  - `src/importer/merged-games.ts`: finds the games that BGG merged into other games. The importer and the `things` job use it. `src/bgg-sync/merge-stored-game.ts` moves a stored old game to the current game. See `docs/decisions/0028-merged-bgg-games.md`.
  - `src/bgg-sync/`: the BGG user sync. `sync-bgg.ts` has the `collection`, `plays`, and `things` jobs (`things` refreshes all games), `sync-user-tags.ts` has the `tags` job, and `run-job.ts` records each job in `bgg.sync_runs`. `scripts/bgg-sync.ts` runs it. `scripts/export-bgg-user-tags.browser.js` reads the user's tags in a browser, and `--job tags --file` imports its result. See `docs/decisions/0012-bgg-user-sync.md`.
  - `src/importer/bgg-tags.ts`: applies pending BGG tag changes. `scripts/sync-bgg-tags.ts` runs it. See `docs/decisions/0007-bgg-tag-sync.md`. Only collections with a `bgg_tag` get tags; see `docs/decisions/0014-opt-in-bgg-tags.md`.
  - `src/importer/bgg-tag-audit.ts`: compares the tags on BGG with `collection_games`. `scripts/audit-bgg-tags.ts` runs it on a file that `scripts/export-bgg-tags.browser.js` downloads in a browser. Git ignores these `bgg-tags*.json` files, because tag names can name individuals.
  - `scripts/review-unmatched-names.ts`: lists pending names in `unmatched_names` and saves review decisions. The `unmatched-name-review` skill (`.claude/skills/`) uses it.
  - `scripts/upsert-collections.ts`: makes collections match a JSON list (`pnpm collections:upsert <file>`). It resets the tag state of a collection whose `bgg_tag` changes. `scripts/preview-sources.ts` reads the sources of such a list with no database (`pnpm collections:preview <file>`), and `scripts/list-collections.ts` prints the collections in the same format. The `add-collection` skill (`.claude/skills/`) uses all three. Keep lists in `server/collections.*.json`, which git ignores, because private collections name individuals. Never commit names of individuals or their BGG usernames. See `docs/decisions/0004-private-collections.md`.
  - `src/test/`: test setup. Vitest migrates the test database (`TEST_DATABASE_URL`) before tests run.
- `e2e/`: Playwright end-to-end tests. See `e2e/README.md` for how to run them and when to add test IDs.
- `docker-compose.yml`: local PostgreSQL 17 on port 54329, with `where_to_play`, `where_to_play_test`, and `where_to_play_e2e` databases.
- `docs/`: architecture notes and decision records (`docs/decisions/`).
- `.github/workflows/ci.yml`: lint, typecheck, test, build, and E2E tests on each push and PR.
- `.github/workflows/bgg-sync.yml`: runs `pnpm bgg:sync` each night, and imports all collections into production each week. Run it by hand from the Actions tab, with the `run` input, for a dry run, for some collections only, or for some sync jobs only. It leaves BGG tag changes pending, because BGG refuses logins from GitHub-hosted runners.
- `.github/workflows/deploy.yml`: after CI passes on `main`, migrates the production database and deploys to Vercel.
- `.github/workflows/health-check.yml`: calls `/api/health` in production each day.
- `vercel.json`: Vercel build and routing settings. See `docs/deployment.md` for the one-time setup.

Stack: TypeScript, React 19, Vite, TanStack Router, TanStack Query, Tailwind CSS v4, shadcn/ui, Hono, Drizzle ORM, postgres.js, PostgreSQL, Vitest, Playwright, Biome. Package manager: pnpm workspaces.

## Key Commands

Run from the repo root:

```bash
pnpm install      # install dependencies
pnpm db:setup     # start the local database, apply migrations, and load sample data
pnpm dev          # client on :5173 and server on :3000, with hot reload
pnpm build        # production build of the client, and the server bundle for Vercel
pnpm typecheck    # TypeScript check of all packages
pnpm test         # Vitest in all packages (server tests need the local database)
pnpm test:e2e     # Playwright E2E tests (need the local database and Chromium; see e2e/README.md)
pnpm lint         # Biome lint and format check (use lint:fix to auto-fix)

pnpm db:up        # start the local database (Docker)
pnpm db:down      # stop the local database and keep its data
pnpm db:reset     # delete the local database, then run db:setup
pnpm db:generate  # generate a migration from changes to src/db/schema.ts
pnpm db:migrate   # apply migrations to DATABASE_URL
pnpm db:seed      # replace all data in DATABASE_URL with sample data (localhost only)
```

Game search needs `BGG_API_TOKEN` in `server/.env`. Run the collection importer from `server/`. It needs the BGG and Google Sheets variables in `server/.env.example`:

```bash
pnpm import:collections --dry-run                  # show the changes, save nothing
pnpm import:collections --collection kublacon      # import one collection (repeat for more)
pnpm import:collections --force                    # import even when a source lost half its games
pnpm import:collections --skip-tags                # import, and leave BGG tag changes pending
pnpm bgg:sync                                      # sync the BGG user's collection, plays, and game details (needs BGG_SYNC_USERNAME)
pnpm bgg:sync --job plays                          # run one job (repeat --job for more): collection, plays, things
pnpm bgg:sync --job things --limit 500             # refresh at most 500 games (3,000 by default)
pnpm bgg:sync --job tags --file bgg-tags-user.json # import the user's BGG tags from a browser export (needs DATABASE_URL and BGG_SYNC_USERNAME)
pnpm tags:sync                                     # apply pending BGG tag changes (needs BGG_USERNAME and BGG_PASSWORD)
pnpm tags:audit bgg-tags.json                      # compare an export of the tags on BGG with the database
pnpm tags:audit bgg-tags.json --apply              # also make the pending tag changes match BGG
```

Run one package's script with `pnpm --filter @where-to-play/<client|server> <script>`.
