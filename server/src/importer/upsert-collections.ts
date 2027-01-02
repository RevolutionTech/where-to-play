import { eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { bggTagRemovals, collectionGames, collections } from "../db/schema";

export type CollectionInput = typeof collections.$inferInsert;

/**
 * Makes collections match a list, by slug, and leaves their games as they are. When a
 * collection's `bgg_tag` changes, its tag state resets in the same transaction, so BGG and the
 * database agree again after the next tag sync.
 */
export async function upsertCollections(db: Database, collectionList: CollectionInput[]) {
  refuseLocation(collectionList);
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: collections.id, slug: collections.slug, bggTag: collections.bggTag })
      .from(collections)
      .where(
        inArray(
          collections.slug,
          collectionList.map((collection) => collection.slug),
        ),
      );

    await tx
      .insert(collections)
      .values(collectionList)
      .onConflictDoUpdate({
        target: collections.slug,
        set: {
          name: sql`excluded.name`,
          kind: sql`excluded.kind`,
          isPrivate: sql`excluded.is_private`,
          websiteUrl: sql`excluded.website_url`,
          city: sql`excluded.city`,
          country: sql`excluded.country`,
          bggTag: sql`excluded.bgg_tag`,
          sourceKind: sql`excluded.source_kind`,
          sourceConfig: sql`excluded.source_config`,
        },
      });

    for (const before of existing) {
      const newTag = collectionList.find((collection) => collection.slug === before.slug)?.bggTag;
      if ((newTag ?? null) === before.bggTag) continue;
      await tx
        .update(collectionGames)
        .set({ bggTaggedAt: null })
        .where(eq(collectionGames.collectionId, before.id));
      if (before.bggTag)
        await tx.delete(bggTagRemovals).where(eq(bggTagRemovals.bggTag, before.bggTag));
    }
  });
}

// The insert ignores "location", so a list with it would erase the city and the country.
function refuseLocation(collectionList: CollectionInput[]) {
  const slugs = collectionList
    .filter((collection) => "location" in collection)
    .map((collection) => collection.slug);
  if (slugs.length === 0) return;
  throw new Error(
    `Replace "location" with "city" and "country" in these collections: ${slugs.join(", ")}.`,
  );
}
