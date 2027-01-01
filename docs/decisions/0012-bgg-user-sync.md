# 0012: BGG User Sync

Status: accepted (2026-12-20)

## Context

bg-shortlist reads the `bgg` schema ([0011](0011-shared-bgg-schema.md)). The tables for game details, a user's collection, and a user's plays were empty. The weekly importer fills only the games of the public collections.

BGG gives the data through its XML API. The collection of one user needs two requests, because BGG splits games and expansions. A user's plays come in pages of 100. Each play stores `player_count`, the number of players in its list (the user who logged it included). It is null when BGG sends no player list, which means unknown. The plays job rewrites it on each run, so one run also fills it for old plays. Private collection fields (inventory location and acquisition date) need a signed-in session. The API token alone does not give them. BGG refuses logins from GitHub-hosted runners ([0007](0007-bgg-tag-sync.md)).

## Decision

- **Three jobs, in this order:** `collection`, `plays`, and `things`. `pnpm bgg:sync` runs them. Each job writes a row to `bgg.sync_runs`: `running` at the start, then `succeeded` after its data is committed, or `failed` with a short error message. A failed job does not stop the others.
- **The `collection` and `plays` jobs replace the user's rows.** They read all data first, with no open transaction. They then write in one transaction: upsert the rows, and delete the rows that left BGG. A failure rolls back, so the old rows stay. Both jobs also check the number of items against the total that BGG states, so a partial answer never replaces the stored rows.
- **A job adds the games that it needs.** A collection item or a play of a game that the database lacks first saves the game with its details and names. BGG IDs that BGG does not return as a game, such as accessories, cannot be stored. The job skips them and lists their IDs.
- **The `things` job refreshes game details for all games in `bgg.games`.** It takes first the games with no details, then the oldest `details_synced_at`. It saves each request of 20 games in its own transaction, up to a limit (3,000 by default).
- **All code that saves a game saves its details.** `saveThings` writes weight, image, thumbnail, mechanics, families, categories, the primary publisher ([0018](0018-categories-and-primary-publishers.md)), and the player count poll, so the weekly importer also fills them from the responses it already has. The poll rows hold the raw votes. A reader computes "best" and "recommended".
- **Private info only from a signed-in run.** When `BGG_USERNAME` and `BGG_PASSWORD` are set, the `collection` job signs in and writes the private columns. Without them, the job leaves those columns as they are.
- **BGG answers 500, 502, 503, and 504 with a retry.** The client retries these with the same backoff as 202 and 429. BGG gives these answers when it is busy.
- **A longer gap between requests.** `pnpm bgg:sync` waits 5 seconds between requests. The nightly run got 429 answers at 2 seconds. After each 429 answer, the client makes its gap 1.5 times longer, up to 15 seconds, for the rest of the run. Only 429 does this. The live server keeps the 2 second default.
- **The `tags` job imports a file from a browser.** See "The tags job" below. It is not a default job.
- **One workflow runs both syncs.** `.github/workflows/bgg-sync.yml` runs `pnpm bgg:sync` each night, and the collection import each week.

## Consequences

- bg-shortlist sees the collection and plays of one BGG user (`BGG_SYNC_USERNAME`), at most one day old.
- The nightly run never has private info, because the runner cannot sign in. Run `pnpm bgg:sync --job collection` with `BGG_USERNAME` and `BGG_PASSWORD` from a machine where BGG allows the login. The nightly runs keep that data.
- Every game gets details. At 3,000 games a night, the first backfill of the about 15,900 games with no details takes about 6 nights. After that, each of the about 17,600 games is refreshed about every 6 days.
- A night of 3,000 games is 150 requests. At 5 seconds each, they take about 12 minutes, and more when the gap grows.
- A run reads the whole collection and all plays each time. With a 2 second gap between requests, the plays of 3,500 entries take about 70 seconds.

## The tags job

BGG has no API that lists a user's tags. The tag pages are behind Cloudflare, which serves them only to real browsers. A GitHub runner cannot read them.

- **A browser script reads the pages.** `server/scripts/export-bgg-user-tags.browser.js` runs in a signed-in BGG tab on `https://boardgamegeek.com/tags/user/<username>`. It reads the tag bar and reads the pages of each tag. The caller can set `window.bggUserTagExportSkipTags` to a list of tags to skip, for example the `bgg_tag` values from `where_to_play.collections`. This only saves time, because each page takes 2 seconds. It checks that the number of games it found for each tag equals the number in the tag bar.
- **The script makes a file, and the job imports it.** The result is `{ exportedAt, username, tags: [{ tag, bggIds }], sha256 }`. A weekly Claude scheduled task on the user's Mac runs the script and saves the text, for example as `server/bgg-tags-user.json`. Git ignores this name, because tags can name individuals. Then `pnpm bgg:sync --job tags --file bgg-tags-user.json` imports it. The job makes no request to BGG.
- **The job checks the file before it writes.** The username must equal `BGG_SYNC_USERNAME` (case ignored). The `sha256` must match `JSON.stringify({ username, tags })`, so a damaged copy fails. A bad file changes nothing.
- **The job replaces the user's rows in one transaction.** It keeps the tag text as BGG wrote it. It skips BGG IDs that are not in `bgg.games`, and lists them. It drops each tag that equals (case ignored) the `bgg_tag` of a collection, because Where to Play owns these tags and they are in `where_to_play.collection_games`. It keeps other tags, also `Collection:-` tags that no collection uses. It reads the `bgg_tag` values in the same transaction. It records a `tags` row in `bgg.sync_runs`.
- **The collection rule runs only at sync time.** If a collection's `bgg_tag` changes, or a collection is deleted, `bgg.game_tags` stays out of date until the next tag sync.
- **The tag pages list all tagged games.** So `bgg.game_tags` also has tags on games outside the user's collection and plays.
- **The nightly run never runs this job.** `--job tags` requires `--file`, and `--file` requires `--job tags`. It needs `DATABASE_URL` and `BGG_SYNC_USERNAME`, but not `BGG_API_TOKEN`.

## How to run a job by hand

- Locally, from `server/`: `pnpm bgg:sync --job collection`, `--job plays`, or `--job things --limit 500`. Repeat `--job` to run more. With no `--job`, `collection`, `plays`, and `things` run. It needs `DATABASE_URL`, `BGG_API_TOKEN`, and `BGG_SYNC_USERNAME`.
- In CI: open the "BGG sync" workflow in the Actions tab. Set `run` to `bgg-sync`, and write the job names in `jobs` (for example `plays things`).
