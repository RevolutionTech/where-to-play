import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { BggClient, BggThing } from "../bgg/client";
import { THINGS_PER_REQUEST } from "../bgg/client";
import { chunk } from "../chunk";
import type { Database } from "../db/client";
import { collectionItems, games, plays, users } from "../db/schema";
import { saveThings, storedBggIds } from "../importer/import-collections";
import { runSyncJob, type SyncJobName, type SyncJobOutcome, type SyncJobReport } from "./run-job";

export const ALL_SYNC_JOBS: SyncJobName[] = ["collection", "plays", "things"];

export const DEFAULT_THINGS_LIMIT = 2000;

export type BggSyncOptions = {
  db: Database;
  bgg: BggClient;
  /** The BGG user whose collection and plays the sync reads. */
  username: string;
  /** True when the BGG client has credentials, so the collection has private info. */
  privateInfo: boolean;
  /** Values that an error message must never hold, such as the API token and the password. */
  secrets?: string[];
  /** The most games that the `things` job refreshes in one run. */
  thingsLimit?: number;
  jobs?: SyncJobName[];
};

const ROWS_PER_STATEMENT = 500;

/** Runs the jobs in a fixed order, because later jobs use the games that earlier jobs add. */
export async function syncBgg(options: BggSyncOptions): Promise<SyncJobReport[]> {
  const requestedJobs = options.jobs ?? ALL_SYNC_JOBS;
  const reports: SyncJobReport[] = [];
  for (const job of ALL_SYNC_JOBS.filter((name) => requestedJobs.includes(name))) {
    reports.push(
      await runSyncJob(options.db, job, options.secrets ?? [], () => jobs[job](options)),
    );
  }
  return reports;
}

const jobs: Record<SyncJobName, (options: BggSyncOptions) => Promise<SyncJobOutcome>> = {
  collection: syncCollection,
  plays: syncPlays,
  things: syncThings,
};

async function syncCollection({ db, bgg, username, privateInfo }: BggSyncOptions) {
  // Read everything first, so no transaction waits for BGG.
  const fetchedItems = await bgg.fetchUserCollection(username, { privateInfo });
  const storedIds = await addMissingGames(
    db,
    bgg,
    fetchedItems.map((item) => item.bggId),
  );
  const items = fetchedItems.filter((item) => storedIds.has(item.bggId));
  const skippedBggIds = unique(
    fetchedItems.filter((item) => !storedIds.has(item.bggId)).map((item) => item.bggId),
  );
  logSkipped("collection items", skippedBggIds);

  const rows = items.map((item) => ({
    collectionItemId: item.collectionItemId,
    username,
    bggId: item.bggId,
    own: item.own,
    prevOwned: item.prevOwned,
    forTrade: item.forTrade,
    want: item.want,
    wantToPlay: item.wantToPlay,
    wantToBuy: item.wantToBuy,
    wishlist: item.wishlist,
    preordered: item.preordered,
    userRating: item.userRating,
    inventoryLocation: item.inventoryLocation,
    acquisitionDate: item.acquisitionDate,
  }));
  const statusColumns = {
    bggId: sql`excluded.bgg_id`,
    own: sql`excluded.own`,
    prevOwned: sql`excluded.prev_owned`,
    forTrade: sql`excluded.for_trade`,
    want: sql`excluded.want`,
    wantToPlay: sql`excluded.want_to_play`,
    wantToBuy: sql`excluded.want_to_buy`,
    wishlist: sql`excluded.wishlist`,
    preordered: sql`excluded.preordered`,
    userRating: sql`excluded.user_rating`,
  };
  // Without a sign-in, BGG sends no private info. That must not erase what an earlier
  // signed-in run saved.
  const privateColumns = {
    inventoryLocation: sql`excluded.inventory_location`,
    acquisitionDate: sql`excluded.acquisition_date`,
  };

  const removedItemCount = await db.transaction(async (tx) => {
    await tx.insert(users).values({ username }).onConflictDoNothing();
    const keptIds = rows.map((row) => row.collectionItemId);
    const removed = await tx
      .delete(collectionItems)
      .where(
        and(
          eq(collectionItems.username, username),
          keptIds.length > 0 ? notInArray(collectionItems.collectionItemId, keptIds) : undefined,
        ),
      )
      .returning({ id: collectionItems.collectionItemId });
    for (const batch of chunk(rows, ROWS_PER_STATEMENT)) {
      await tx
        .insert(collectionItems)
        .values(batch)
        .onConflictDoUpdate({
          target: collectionItems.collectionItemId,
          set: privateInfo ? { ...statusColumns, ...privateColumns } : statusColumns,
        });
    }
    await tx.update(users).set({ syncedAt: sql`now()` }).where(eq(users.username, username));
    return removed.length;
  });

  return {
    counts: { items: rows.length, removedItems: removedItemCount },
    skippedBggIds,
  };
}

async function syncPlays({ db, bgg, username }: BggSyncOptions) {
  const fetchedPlays = await bgg.fetchPlays(username);
  const storedIds = await addMissingGames(
    db,
    bgg,
    fetchedPlays.map((play) => play.bggId),
  );
  const savedPlays = fetchedPlays.filter((play) => storedIds.has(play.bggId));
  const skippedBggIds = unique(
    fetchedPlays.filter((play) => !storedIds.has(play.bggId)).map((play) => play.bggId),
  );
  logSkipped("plays", skippedBggIds);

  const removedPlayCount = await db.transaction(async (tx) => {
    await tx.insert(users).values({ username }).onConflictDoNothing();
    const keptIds = savedPlays.map((play) => play.playId);
    const removed = await tx
      .delete(plays)
      .where(
        and(
          eq(plays.username, username),
          keptIds.length > 0 ? notInArray(plays.playId, keptIds) : undefined,
        ),
      )
      .returning({ id: plays.playId });
    for (const batch of chunk(savedPlays, ROWS_PER_STATEMENT)) {
      await tx
        .insert(plays)
        .values(batch.map((play) => ({ ...play, username })))
        .onConflictDoUpdate({
          target: plays.playId,
          set: {
            bggId: sql`excluded.bgg_id`,
            playedOn: sql`excluded.played_on`,
            quantity: sql`excluded.quantity`,
            location: sql`excluded.location`,
          },
        });
    }
    return removed.length;
  });

  return {
    counts: { plays: savedPlays.length, removedPlays: removedPlayCount },
    skippedBggIds,
  };
}

/** Refreshes the games of the user's collection and plays: games with no details first. */
async function syncThings({ db, bgg, username, thingsLimit }: BggSyncOptions) {
  const rows = await db
    .select({ bggId: games.bggId })
    .from(games)
    .where(
      or(
        inArray(
          games.bggId,
          db
            .select({ bggId: collectionItems.bggId })
            .from(collectionItems)
            .where(eq(collectionItems.username, username)),
        ),
        inArray(
          games.bggId,
          db.select({ bggId: plays.bggId }).from(plays).where(eq(plays.username, username)),
        ),
      ),
    )
    .orderBy(sql`${games.detailsSyncedAt} asc nulls first`, games.bggId)
    .limit(thingsLimit ?? DEFAULT_THINGS_LIMIT);

  let savedCount = 0;
  const skippedBggIds: number[] = [];
  for (const batch of chunk(
    rows.map((row) => row.bggId),
    THINGS_PER_REQUEST,
  )) {
    const savedIds = await fetchAndSaveGames(db, bgg, batch);
    savedCount += savedIds.length;
    skippedBggIds.push(...batch.filter((bggId) => !savedIds.includes(bggId)));
  }
  logSkipped("games", skippedBggIds);
  return { counts: { games: savedCount }, skippedBggIds };
}

/**
 * Saves the games that the database lacks, each request on its own, so a failure keeps the games
 * that were saved before it. Returns the BGG IDs, out of these, of games that the database has.
 */
async function addMissingGames(db: Database, bgg: BggClient, bggIds: number[]) {
  const wantedIds = unique(bggIds);
  const knownIds = await storedBggIds(db, wantedIds);
  const missingIds = wantedIds.filter((bggId) => !knownIds.has(bggId));
  for (const batch of chunk(missingIds, THINGS_PER_REQUEST)) {
    await fetchAndSaveGames(db, bgg, batch);
  }
  return storedBggIds(db, wantedIds);
}

/** Returns the BGG IDs of the games that it saved. */
async function fetchAndSaveGames(db: Database, bgg: BggClient, bggIds: number[]) {
  const things = (await bgg.fetchThings(bggIds)).filter((thing: BggThing) => !thing.isAccessory);
  await db.transaction((tx) => saveThings(tx, things));
  return things.map((thing) => thing.bggId);
}

function unique(values: number[]) {
  return [...new Set(values)];
}

function logSkipped(label: string, bggIds: number[]) {
  if (bggIds.length > 0) {
    console.log(`  Skipped ${label} of BGG IDs that are not games: ${bggIds.join(", ")}`);
  }
}
