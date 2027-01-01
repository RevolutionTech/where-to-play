import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { validator } from "hono/validator";
import type { AccessTokenVerifier } from "../auth/access-token";
import { isAdmin } from "../auth/admin-user-ids";
import { createSignedInOnly } from "../auth/signed-in-only";
import { toDigitalImplementations } from "../bgg/client";
import type { Database } from "../db/client";
import { type CollectionVisibility, visibleCollections } from "../db/collection-visibility";
import { collections, families, favoriteCollections, favoriteDigitalPlatforms } from "../db/schema";
import { privateNoStore } from "../private-no-store";

export type FavoritesDependencies = {
  db: Database;
  verifyAccessToken: AccessTokenVerifier;
  adminUserIds: ReadonlySet<string>;
};

/** The largest value of a Postgres "integer". */
const MAX_FAMILY_ID = 2_147_483_647;

const familyIdValidator = validator("param", (params, c) => {
  const bggFamilyId = Number(params.bggFamilyId);
  if (!Number.isInteger(bggFamilyId) || bggFamilyId < 1 || bggFamilyId > MAX_FAMILY_ID) {
    return c.json({ error: "Digital platform not found." as const }, 404);
  }
  return { bggFamilyId };
});

// Every query must filter by the user ID from the verified token. The server connects as the
// table owner, so row level security does not do this.
export function createFavoritesRoutes({
  db,
  verifyAccessToken,
  adminUserIds,
}: FavoritesDependencies) {
  // No cache keeps these answers, so they can depend on the user.
  const visibilityFor = (userId: string): CollectionVisibility =>
    isAdmin(adminUserIds, userId) ? "all" : "public";

  return new Hono()
    .use(privateNoStore)
    .use(createSignedInOnly(verifyAccessToken))
    .get("/", async (c) => {
      const userId = c.get("userId");
      const favoritedCollections = await db
        .select({ slug: collections.slug })
        .from(favoriteCollections)
        .innerJoin(collections, eq(collections.id, favoriteCollections.collectionId))
        // A collection can become private after a user made it a favorite.
        .where(
          and(eq(favoriteCollections.userId, userId), visibleCollections(visibilityFor(userId))),
        )
        .orderBy(asc(collections.slug));
      const favoritedPlatforms = await db
        .select({ bggFamilyId: favoriteDigitalPlatforms.bggFamilyId })
        .from(favoriteDigitalPlatforms)
        .where(eq(favoriteDigitalPlatforms.userId, userId))
        .orderBy(asc(favoriteDigitalPlatforms.bggFamilyId));
      return c.json(
        {
          collectionSlugs: favoritedCollections.map((collection) => collection.slug),
          digitalPlatformIds: favoritedPlatforms.map((platform) => platform.bggFamilyId),
        },
        200,
      );
    })
    .put("/collections/:slug", async (c) => {
      const userId = c.get("userId");
      const collectionId = await findCollectionId(db, c.req.param("slug"), visibilityFor(userId));
      // The same answer for a hidden collection, so that it does not reveal that one exists.
      if (collectionId === undefined) {
        return c.json({ error: "Collection not found." as const }, 404);
      }
      await db.insert(favoriteCollections).values({ userId, collectionId }).onConflictDoNothing();
      return c.body(null, 204);
    })
    .delete("/collections/:slug", async (c) => {
      // This includes a collection that became private. The answer is the same for every slug,
      // so it does not reveal that a private collection exists.
      const collectionsWithSlug = db
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.slug, c.req.param("slug")));
      await db
        .delete(favoriteCollections)
        .where(
          and(
            eq(favoriteCollections.userId, c.get("userId")),
            inArray(favoriteCollections.collectionId, collectionsWithSlug),
          ),
        );
      return c.body(null, 204);
    })
    .put("/digital-platforms/:bggFamilyId", familyIdValidator, async (c) => {
      const { bggFamilyId } = c.req.valid("param");
      const storedFamilies = await db.select().from(families).where(eq(families.id, bggFamilyId));
      if (toDigitalImplementations(storedFamilies).length === 0) {
        return c.json({ error: "Digital platform not found." as const }, 404);
      }
      await db
        .insert(favoriteDigitalPlatforms)
        .values({ userId: c.get("userId"), bggFamilyId })
        .onConflictDoNothing();
      return c.body(null, 204);
    })
    .delete("/digital-platforms/:bggFamilyId", familyIdValidator, async (c) => {
      const { bggFamilyId } = c.req.valid("param");
      await db
        .delete(favoriteDigitalPlatforms)
        .where(
          and(
            eq(favoriteDigitalPlatforms.userId, c.get("userId")),
            eq(favoriteDigitalPlatforms.bggFamilyId, bggFamilyId),
          ),
        );
      return c.body(null, 204);
    });
}

async function findCollectionId(db: Database, slug: string, visibility: CollectionVisibility) {
  const [collection] = await db
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.slug, slug), visibleCollections(visibility)));
  return collection?.id;
}
