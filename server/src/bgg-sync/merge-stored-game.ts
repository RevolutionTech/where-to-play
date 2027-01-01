import { eq, sql } from "drizzle-orm";
import type { BggThing } from "../bgg/client";
import { collectionItems, gameNames, games, plays, wantToPlayGames } from "../db/schema";
import { type DatabaseOrTransaction, saveThings } from "../importer/import-collections";
import type { BggMerge } from "../importer/merged-games";

/**
 * Moves everything of a stored game to the game that BGG merged it into, and deletes it. Call it
 * in a transaction. `currentThing` is the current game, when the database lacks it.
 */
export async function mergeStoredGame(
  db: DatabaseOrTransaction,
  merge: BggMerge,
  currentThing: BggThing | undefined,
) {
  const { oldBggId, bggId } = merge;
  if (currentThing) await saveThings(db, [currentThing]);

  // The new rows are untagged, so the next tag sync tags the current game.
  await db.execute(sql`
    INSERT INTO where_to_play.collection_games (collection_id, bgg_id)
    SELECT collection_id, ${bggId}::integer FROM where_to_play.collection_games
    WHERE bgg_id = ${oldBggId}
    ON CONFLICT DO NOTHING
  `);
  // A pending removal would take the tag from a game that is in the collection again. The old
  // game gets no removal, because BGG can apply it to the current game.
  await db.execute(sql`
    DELETE FROM where_to_play.bgg_tag_removals
    WHERE bgg_id = ${bggId}
      AND bgg_tag IN (
        SELECT collections.bgg_tag FROM where_to_play.collections
        JOIN where_to_play.collection_games ON collection_games.collection_id = collections.id
        WHERE collection_games.bgg_id = ${oldBggId}
      )
  `);
  await db.update(gameNames).set({ bggId }).where(eq(gameNames.bggId, oldBggId));
  await db.update(collectionItems).set({ bggId }).where(eq(collectionItems.bggId, oldBggId));
  await db.update(plays).set({ bggId }).where(eq(plays.bggId, oldBggId));
  await db.execute(sql`
    INSERT INTO bgg.game_tags (username, bgg_id, tag)
    SELECT username, ${bggId}::integer, tag FROM bgg.game_tags WHERE bgg_id = ${oldBggId}
    ON CONFLICT DO NOTHING
  `);
  await db.execute(sql`
    INSERT INTO where_to_play.want_to_play_games (user_id, bgg_id)
    SELECT user_id, ${bggId}::integer FROM where_to_play.want_to_play_games
    WHERE bgg_id = ${oldBggId}
    ON CONFLICT DO NOTHING
  `);
  // This table has no foreign key to the games, so the delete below does not reach it.
  await db.delete(wantToPlayGames).where(eq(wantToPlayGames.bggId, oldBggId));

  // The delete also removes the rows that still have the old ID, such as its mechanics.
  await db.delete(games).where(eq(games.bggId, oldBggId));
}
