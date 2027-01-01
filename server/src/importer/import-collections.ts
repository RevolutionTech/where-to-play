import { and, asc, eq, inArray, sql, TransactionRollbackError } from "drizzle-orm";
import type { BggLabel, BggStats, BggThing } from "../bgg/client";
import { chunk } from "../chunk";
import type { Database } from "../db/client";
import {
  bggTagRemovals,
  categories,
  collectionGames,
  collections,
  families,
  gameCategories,
  gameFamilies,
  gameMechanics,
  gameNames,
  games,
  mechanics,
  normalizeGameName,
  playerCountVotes,
  publishers,
  unmatchedNames,
} from "../db/schema";
import { countPendingTagChanges, syncCollectionTags, type TagSyncResult } from "./bgg-tags";
import { findMergedGames } from "./merged-games";
import { fetchSourceGames, type SourceContext } from "./sources";

export type ImportOptions = {
  /** Import only the collections with these slugs. All collections when empty. */
  slugs?: string[];
  /** Read sources and BGG, but write nothing to the database or to BGG. */
  dryRun?: boolean;
  /** Import collections even when their source shrinks a lot. */
  force?: boolean;
  /** Save the import, but leave BGG tag changes pending for a later tag sync. */
  skipTags?: boolean;
};

export type CollectionReport = {
  slug: string;
  outcome: "imported" | "skipped" | "failed";
  /** Why the collection was skipped or failed. */
  reason?: string;
  sourceGameCount: number;
  addedGameCount: number;
  removedGameCount: number;
  newGameCount: number;
  /** Games already in the database whose details the source's BGG stats updated. */
  refreshedGameCount: number;
  unmatchedNames: string[];
  /**
   * Games that the source does not have, but that stay in the collection because a BGG lookup
   * failed. One of them can be the current game of an old ID in the source.
   */
  keptAfterFailedLookupCount: number;
  /** BGG IDs that a source gives, but that BGG knows as neither a game nor an accessory. */
  unknownBggIds: number[];
  tags: TagSyncResult;
};

type Collection = typeof collections.$inferSelect;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DatabaseOrTransaction = Database | Transaction;

// A source with less than this share of the collection's current games is probably broken.
const MIN_SHARE_OF_CURRENT_GAMES = 0.5;

class SkipCollection extends Error {}

export async function importCollections(
  db: Database,
  context: SourceContext,
  options: ImportOptions = {},
): Promise<CollectionReport[]> {
  const selectedCollections = await db
    .select()
    .from(collections)
    .where(options.slugs?.length ? inArray(collections.slug, options.slugs) : undefined)
    .orderBy(asc(collections.slug));
  const missingSlugs = (options.slugs ?? []).filter(
    (slug) => !selectedCollections.some((collection) => collection.slug === slug),
  );
  if (missingSlugs.length > 0)
    throw new Error(`No collection has slug ${missingSlugs.join(", ")}.`);

  const reports: CollectionReport[] = [];
  for (const collection of selectedCollections) {
    console.log(`Importing ${collection.slug} (${collection.sourceKind})...`);
    const report = emptyReport(collection.slug);
    try {
      await importCollection(db, collection, context, options, report);
      report.outcome = "imported";
    } catch (error) {
      report.outcome = error instanceof SkipCollection ? "skipped" : "failed";
      report.reason = error instanceof Error ? error.message : String(error);
      if (report.outcome === "failed") console.error(error);
    }
    reports.push(report);
  }
  return reports;
}

async function importCollection(
  db: Database,
  collection: Collection,
  context: SourceContext,
  options: ImportOptions,
  report: CollectionReport,
) {
  // Phase 1: read the source and BGG, with no open transaction.
  const sourceGames = await fetchSourceGames(collection, context);
  report.sourceGameCount = sourceGames.length;
  const sourceNames = sourceGames.filter((game) => game.bggId === null).map((game) => game.name);

  const namesToSearch = (await lookUpNames(db, sourceNames))
    .filter((match) => match.bggId === null && !match.ignored)
    .map((match) => match.name);
  const bggIdBySearchedName = new Map<string, number>();
  for (const name of namesToSearch) {
    const bggId = await context.bgg.search(name);
    if (bggId !== null) bggIdBySearchedName.set(name, bggId);
  }

  const givenBggIds = [
    ...new Set([
      ...sourceGames.flatMap((game) => (game.bggId === null ? [] : [game.bggId])),
      ...bggIdBySearchedName.values(),
    ]),
  ];
  const knownBggIds = await storedBggIds(db, givenBggIds);
  const fetchedThings = await context.bgg.fetchThings(
    givenBggIds.filter((bggId) => !knownBggIds.has(bggId)),
  );
  // Accessories are not games, so collections leave them out.
  const newThings = fetchedThings.filter((thing) => !thing.isAccessory);
  const accessoryBggIds = new Set(
    fetchedThings.filter((thing) => thing.isAccessory).map((thing) => thing.bggId),
  );

  // A source can keep the ID of a game that BGG merged into another one.
  const fetchedBggIds = new Set(fetchedThings.map((thing) => thing.bggId));
  const merged = await findMergedGames(
    context.bgg,
    givenBggIds.filter((bggId) => !knownBggIds.has(bggId) && !fetchedBggIds.has(bggId)),
    (bggIds) => storedBggIds(db, bggIds),
  );
  const currentIdByOldId = new Map(merged.merges.map((merge) => [merge.oldBggId, merge.bggId]));
  const currentId = (bggId: number) => currentIdByOldId.get(bggId) ?? bggId;
  const wantedBggIds = [...new Set(givenBggIds.map(currentId))];
  const sourceBggIds = [
    ...new Set(sourceGames.flatMap(({ bggId }) => (bggId === null ? [] : [currentId(bggId)]))),
  ];
  const savedThings = [...newThings, ...merged.newThings];
  const savedBggIds = new Set(savedThings.map((thing) => thing.bggId));

  // Phase 2: write everything for this collection in one short transaction.
  try {
    await db.transaction(async (db) => {
      report.newGameCount = await saveThings(db, savedThings);
      report.refreshedGameCount = await refreshStats(
        db,
        sourceGames.flatMap(({ bggId, bggStats }) =>
          bggId !== null && bggStats && !savedBggIds.has(currentId(bggId))
            ? [{ bggId: currentId(bggId), ...bggStats }]
            : [],
        ),
      );

      const storedIds = await storedBggIds(db, wantedBggIds);
      const searchedNames = [...bggIdBySearchedName].flatMap(([name, bggId]) =>
        storedIds.has(currentId(bggId)) ? [{ bggId: currentId(bggId), name }] : [],
      );
      // The next run then finds the name in the database, with no BGG search.
      if (searchedNames.length > 0) {
        await db.insert(gameNames).values(searchedNames).onConflictDoNothing();
      }

      const nameMatches = await lookUpNames(db, sourceNames);
      report.unmatchedNames = nameMatches
        .filter((match) => match.bggId === null && !match.ignored)
        .map((match) => match.name);
      if (report.unmatchedNames.length > 0) {
        await db
          .insert(unmatchedNames)
          .values(report.unmatchedNames.map((name) => ({ name })))
          .onConflictDoNothing();
      }
      await deleteResolvedUnmatchedNames(db);

      report.unknownBggIds = sourceBggIds.filter(
        (bggId) => !storedIds.has(bggId) && !accessoryBggIds.has(bggId),
      );
      const collectionBggIdsToKeep = new Set([
        ...nameMatches.flatMap((match) => (match.bggId === null ? [] : [match.bggId])),
        ...sourceBggIds.filter((bggId) => storedIds.has(bggId)),
      ]);
      const currentBggIds = new Set(
        (
          await db
            .select({ bggId: collectionGames.bggId })
            .from(collectionGames)
            .where(eq(collectionGames.collectionId, collection.id))
        ).map((row) => row.bggId),
      );
      checkSourceIsTrusted(collectionBggIdsToKeep.size, currentBggIds.size, options.force ?? false);

      const addedBggIds = [...collectionBggIdsToKeep].filter((bggId) => !currentBggIds.has(bggId));
      const missingBggIds = [...currentBggIds].filter(
        (bggId) => !collectionBggIdsToKeep.has(bggId),
      );
      // An old ID that BGG did not answer for can stand for any of the missing games.
      const removedBggIds = merged.lookupFailed ? [] : missingBggIds;
      report.keptAfterFailedLookupCount = missingBggIds.length - removedBggIds.length;
      report.addedGameCount = addedBggIds.length;
      report.removedGameCount = removedBggIds.length;
      if (addedBggIds.length > 0) {
        await db
          .insert(collectionGames)
          .values(addedBggIds.map((bggId) => ({ collectionId: collection.id, bggId })));
      }
      if (removedBggIds.length > 0) {
        await db
          .delete(collectionGames)
          .where(
            and(
              eq(collectionGames.collectionId, collection.id),
              inArray(collectionGames.bggId, removedBggIds),
            ),
          );
      }

      await db
        .update(collections)
        .set({ lastImportedAt: sql`now()` })
        .where(eq(collections.id, collection.id));

      if (collection.bggTag) {
        await recordTagRemovals(db, collection.bggTag, removedBggIds, addedBggIds);
      }
      if (options.dryRun) db.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }

  // Phase 3: BGG tags follow the committed change. A failed tag change stays pending.
  report.tags =
    options.dryRun || options.skipTags
      ? { ...report.tags, pendingTagCount: await countPendingTagChanges(db, collection) }
      : await syncCollectionTags(db, context.bgg, collection);
}

/**
 * Removed games need their tag removed. A game that came back keeps its tag, so its pending
 * removal is cancelled; its new row is untagged, and the next sync adds the tag again.
 */
async function recordTagRemovals(
  db: DatabaseOrTransaction,
  bggTag: string,
  removedBggIds: number[],
  addedBggIds: number[],
) {
  if (removedBggIds.length > 0) {
    await db
      .insert(bggTagRemovals)
      .values(removedBggIds.map((bggId) => ({ bggTag, bggId })))
      .onConflictDoNothing();
  }
  if (addedBggIds.length > 0) {
    await db
      .delete(bggTagRemovals)
      .where(and(eq(bggTagRemovals.bggTag, bggTag), inArray(bggTagRemovals.bggId, addedBggIds)));
  }
}

function emptyReport(slug: string): CollectionReport {
  return {
    slug,
    outcome: "failed",
    sourceGameCount: 0,
    addedGameCount: 0,
    removedGameCount: 0,
    newGameCount: 0,
    refreshedGameCount: 0,
    unmatchedNames: [],
    keptAfterFailedLookupCount: 0,
    unknownBggIds: [],
    tags: { addedTagCount: 0, removedTagCount: 0, failedTagCount: 0, pendingTagCount: 0 },
  };
}

function checkSourceIsTrusted(wantedCount: number, currentCount: number, force: boolean) {
  if (force) return;
  if (wantedCount === 0) {
    throw new SkipCollection("The source gave no games that match a game. Use --force to import.");
  }
  if (wantedCount < currentCount * MIN_SHARE_OF_CURRENT_GAMES) {
    throw new SkipCollection(
      `The source matched ${wantedCount} games, but the collection has ${currentCount}. Use --force to import.`,
    );
  }
}

type NameMatch = { name: string; bggId: number | null; ignored: boolean };

async function lookUpNames(db: DatabaseOrTransaction, names: string[]): Promise<NameMatch[]> {
  if (names.length === 0) return [];
  const normalizedInput = normalizeGameName(sql`input.name`);
  const rows = await db.execute<{ name: string; bgg_id: number | null; ignored: boolean }>(sql`
    SELECT input.name, game_names.bgg_id, coalesce(unmatched_names.status = 'ignored', false) AS ignored
    FROM json_array_elements_text(${JSON.stringify(names)}::json) AS input(name)
    LEFT JOIN bgg.game_names ON game_names.name_normalized = ${normalizedInput}
    LEFT JOIN where_to_play.unmatched_names ON unmatched_names.name_normalized = ${normalizedInput}
  `);
  return rows.map((row) => ({ name: row.name, bggId: row.bgg_id, ignored: row.ignored }));
}

/** Returns the BGG IDs, out of these, of games that the database has. */
export async function storedBggIds(db: DatabaseOrTransaction, bggIds: number[]) {
  if (bggIds.length === 0) return new Set<number>();
  const rows = await db
    .select({ bggId: games.bggId })
    .from(games)
    .where(inArray(games.bggId, bggIds));
  return new Set(rows.map((row) => row.bggId));
}

// Each saved thing adds a few dozen rows, and PostgreSQL limits one statement to 65,535 values.
const THINGS_PER_STATEMENT = 100;

/**
 * Saves the games with their names and details: weight, mechanics, families, categories, the
 * primary publisher, and the player count poll. Returns the number of games that it saved.
 */
export async function saveThings(db: DatabaseOrTransaction, things: BggThing[]) {
  const uniqueThings = [...new Map(things.map((thing) => [thing.bggId, thing])).values()];
  for (const batch of chunk(uniqueThings, THINGS_PER_STATEMENT)) {
    await saveThingBatch(db, batch);
  }
  return uniqueThings.length;
}

async function saveThingBatch(db: DatabaseOrTransaction, things: BggThing[]) {
  // Games refer to publishers, so the publishers go first.
  await saveLabels(
    db,
    publishers,
    things.flatMap((thing) => thing.primaryPublisher ?? []),
  );
  await db
    .insert(games)
    .values(
      things.map((thing) => ({
        bggId: thing.bggId,
        name: thing.name,
        type: thing.isExpansion ? ("expansion" as const) : ("base_game" as const),
        description: thing.description,
        imageUrl: thing.imageUrl,
        thumbnailUrl: thing.thumbnailUrl,
        weight: thing.weight,
        yearPublished: thing.yearPublished,
        minPlayers: thing.minPlayers,
        maxPlayers: thing.maxPlayers,
        minPlaytimeMinutes: thing.minPlaytimeMinutes,
        maxPlaytimeMinutes: thing.maxPlaytimeMinutes,
        bggRating: thing.bggRating,
        bggRank: thing.bggRank,
        primaryPublisherId: thing.primaryPublisher?.id ?? null,
        detailsSyncedAt: sql`now()`,
      })),
    )
    .onConflictDoUpdate({
      target: games.bggId,
      set: {
        name: sql`excluded.name`,
        type: sql`excluded.type`,
        description: sql`excluded.description`,
        imageUrl: sql`excluded.image_url`,
        thumbnailUrl: sql`excluded.thumbnail_url`,
        weight: sql`excluded.weight`,
        yearPublished: sql`excluded.year_published`,
        minPlayers: sql`excluded.min_players`,
        maxPlayers: sql`excluded.max_players`,
        minPlaytimeMinutes: sql`excluded.min_playtime_minutes`,
        maxPlaytimeMinutes: sql`excluded.max_playtime_minutes`,
        bggRating: sql`excluded.bgg_rating`,
        bggRank: sql`excluded.bgg_rank`,
        primaryPublisherId: sql`excluded.primary_publisher_id`,
        detailsSyncedAt: sql`excluded.details_synced_at`,
      },
    });

  const bggIds = things.map((thing) => thing.bggId);
  const names = things.flatMap((thing) =>
    [thing.name, ...thing.alternateNames].map((name) => ({ bggId: thing.bggId, name })),
  );
  await db.insert(gameNames).values(names).onConflictDoNothing();

  // A sync replaces these rows, so a mechanic that BGG removed from a game does not stay.
  await db.delete(gameMechanics).where(inArray(gameMechanics.bggId, bggIds));
  await db.delete(gameFamilies).where(inArray(gameFamilies.bggId, bggIds));
  await db.delete(gameCategories).where(inArray(gameCategories.bggId, bggIds));
  await db.delete(playerCountVotes).where(inArray(playerCountVotes.bggId, bggIds));

  await saveLabels(
    db,
    mechanics,
    things.flatMap((thing) => thing.mechanics),
  );
  await saveLabels(
    db,
    families,
    things.flatMap((thing) => thing.families),
  );
  await saveLabels(
    db,
    categories,
    things.flatMap((thing) => thing.categories),
  );
  const links = (select: (thing: BggThing) => BggLabel[]) =>
    things.flatMap((thing) =>
      [...new Set(select(thing).map((label) => label.id))].map((id) => ({
        bggId: thing.bggId,
        id,
      })),
    );
  const mechanicLinks = links((thing) => thing.mechanics);
  if (mechanicLinks.length > 0) {
    await db
      .insert(gameMechanics)
      .values(mechanicLinks.map(({ bggId, id }) => ({ bggId, mechanicId: id })));
  }
  const familyLinks = links((thing) => thing.families);
  if (familyLinks.length > 0) {
    await db
      .insert(gameFamilies)
      .values(familyLinks.map(({ bggId, id }) => ({ bggId, familyId: id })));
  }
  const categoryLinks = links((thing) => thing.categories);
  if (categoryLinks.length > 0) {
    await db
      .insert(gameCategories)
      .values(categoryLinks.map(({ bggId, id }) => ({ bggId, categoryId: id })));
  }
  const votes = things.flatMap((thing) =>
    thing.playerCountVotes.map((vote) => ({ bggId: thing.bggId, ...vote })),
  );
  if (votes.length > 0) {
    await db.insert(playerCountVotes).values(votes).onConflictDoNothing();
  }
}

async function saveLabels(
  db: DatabaseOrTransaction,
  table: typeof mechanics | typeof families | typeof categories | typeof publishers,
  labels: BggLabel[],
) {
  const uniqueLabels = [...new Map(labels.map((label) => [label.id, label])).values()];
  if (uniqueLabels.length === 0) return;
  await db
    .insert(table)
    .values(uniqueLabels)
    .onConflictDoUpdate({ target: table.id, set: { name: sql`excluded.name` } });
}

/** Returns the number of games that it updated. */
async function refreshStats(db: DatabaseOrTransaction, stats: (BggStats & { bggId: number })[]) {
  if (stats.length === 0) return 0;
  const updated = await db.execute(sql`
    UPDATE bgg.games
    SET year_published = fresh."yearPublished",
        min_players = fresh."minPlayers",
        max_players = fresh."maxPlayers",
        min_playtime_minutes = fresh."minPlaytimeMinutes",
        max_playtime_minutes = fresh."maxPlaytimeMinutes",
        bgg_rating = fresh."bggRating",
        bgg_rank = fresh."bggRank",
        updated_at = now()
    FROM json_to_recordset(${JSON.stringify(stats)}::json) AS fresh(
      "bggId" integer,
      "yearPublished" smallint,
      "minPlayers" smallint,
      "maxPlayers" smallint,
      "minPlaytimeMinutes" smallint,
      "maxPlaytimeMinutes" smallint,
      "bggRating" real,
      "bggRank" integer
    )
    WHERE games.bgg_id = fresh."bggId"
  `);
  return updated.count;
}

/** Deletes pending names that now resolve, for example after a person added the name. */
async function deleteResolvedUnmatchedNames(db: DatabaseOrTransaction) {
  await db.execute(sql`
    DELETE FROM where_to_play.unmatched_names
    WHERE status = 'pending'
      AND EXISTS (
        SELECT FROM bgg.game_names
        WHERE game_names.name_normalized = unmatched_names.name_normalized
      )
  `);
}
