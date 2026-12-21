# 0012: BGG User Sync

Status: accepted (2026-12-20)

## Context

bg-shortlist reads the `bgg` schema ([0011](0011-shared-bgg-schema.md)). The tables for game details, a user's collection, and a user's plays were empty. The weekly importer fills only the games of the public collections.

BGG gives the data through its XML API. The collection of one user needs two requests, because BGG splits games and expansions. A user's plays come in pages of 100. Private collection fields (inventory location and acquisition date) need a signed-in session. The API token alone does not give them. BGG refuses logins from GitHub-hosted runners ([0007](0007-bgg-tag-sync.md)).

## Decision

- **Three jobs, in this order:** `collection`, `plays`, and `things`. `pnpm bgg:sync` runs them. Each job writes a row to `bgg.sync_runs`: `running` at the start, then `succeeded` after its data is committed, or `failed` with a short error message. A failed job does not stop the others.
- **The `collection` and `plays` jobs replace the user's rows.** They read all data first, with no open transaction. They then write in one transaction: upsert the rows, and delete the rows that left BGG. A failure rolls back, so the old rows stay. Both jobs also check the number of items against the total that BGG states, so a partial answer never replaces the stored rows.
- **A job adds the games that it needs.** A collection item or a play of a game that the database lacks first saves the game with its details and names. BGG IDs that BGG does not return as a game, such as accessories, cannot be stored. The job skips them and lists their IDs.
- **The `things` job refreshes game details.** It takes the games in the user's collection or plays: first the games with no details, then the oldest `details_synced_at`. It saves each request of 20 games in its own transaction, up to a limit (2,000 by default).
- **All code that saves a game saves its details.** `saveThings` writes weight, image, mechanics, families, and the player count poll, so the weekly importer also fills them from the responses it already has. The poll rows hold the raw votes. A reader computes "best" and "recommended".
- **Private info only from a signed-in run.** When `BGG_USERNAME` and `BGG_PASSWORD` are set, the `collection` job signs in and writes the private columns. Without them, the job leaves those columns as they are.
- **BGG answers 500, 502, 503, and 504 with a retry.** The client retries these with the same backoff as 202 and 429. BGG gives these answers when it is busy.
- **One workflow runs both syncs.** `.github/workflows/bgg-sync.yml` runs `pnpm bgg:sync` each night, and the collection import each week.

## Consequences

- bg-shortlist sees the collection and plays of one BGG user (`BGG_SYNC_USERNAME`), at most one day old.
- The nightly run never has private info, because the runner cannot sign in. Run `pnpm bgg:sync --job collection` with `BGG_USERNAME` and `BGG_PASSWORD` from a machine where BGG allows the login. The nightly runs keep that data.
- Games outside the user's collection and plays get details only when the weekly importer adds them. A full backfill of all games is a later task.
- Tags are not synced yet. `bgg.game_tags` stays empty until a later change.
- A run reads the whole collection and all plays each time. With a 2 second gap between requests, the plays of 3,500 entries take about 70 seconds.

## How to run a job by hand

- Locally, from `server/`: `pnpm bgg:sync --job collection`, `--job plays`, or `--job things --limit 500`. Repeat `--job` to run more. With no `--job`, all three run. It needs `DATABASE_URL`, `BGG_API_TOKEN`, and `BGG_SYNC_USERNAME`.
- In CI: open the "BGG sync" workflow in the Actions tab. Set `run` to `bgg-sync`, and write the job names in `jobs` (for example `plays things`).
