import type { BggClient, BggThing } from "../bgg/client";

export type BggMerge = { oldBggId: number; bggId: number };

export type MergedGames = {
  merges: BggMerge[];
  /** Current games that the database lacks. Save them before you use their IDs. */
  newThings: BggThing[];
  /** True when BGG did not answer for some ID, so that ID can be a merged one. */
  lookupFailed: boolean;
};

/**
 * Asks BGG which of the IDs that the thing API left out are games that it merged into other ones.
 * It never throws for a BGG failure. An ID without a merge stays as it was, and a later run asks
 * again.
 */
export async function findMergedGames(
  bgg: BggClient,
  omittedBggIds: number[],
  findStoredIds: (bggIds: number[]) => Promise<Set<number>>,
): Promise<MergedGames> {
  let lookupFailed = false;
  const foundMerges: BggMerge[] = [];
  for (const oldBggId of new Set(omittedBggIds)) {
    try {
      const bggId = await bgg.findCurrentBggId(oldBggId);
      if (bggId !== null) foundMerges.push({ oldBggId, bggId });
    } catch (error) {
      // The next lookup would likely fail in the same way.
      logFailure(`The merge lookup of BGG ID ${oldBggId} failed`, error);
      lookupFailed = true;
      break;
    }
  }

  const targetIds = [...new Set(foundMerges.map((merge) => merge.bggId))];
  const storedIds = await findStoredIds(targetIds);
  let newThings: BggThing[] = [];
  try {
    const things = await bgg.fetchThings(targetIds.filter((bggId) => !storedIds.has(bggId)));
    newThings = things.filter((thing) => !thing.isAccessory);
  } catch (error) {
    logFailure("The request for the current games of merged games failed", error);
    lookupFailed = true;
  }
  const availableIds = new Set([...storedIds, ...newThings.map((thing) => thing.bggId)]);
  const merges = foundMerges.filter((merge) => availableIds.has(merge.bggId));
  return { merges, newThings, lookupFailed };
}

function logFailure(what: string, error: unknown) {
  console.warn(`  ${what}: ${error instanceof Error ? error.message : String(error)}`);
}
