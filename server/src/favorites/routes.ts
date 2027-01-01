import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { validator } from "hono/validator";
import type { AccessTokenVerifier } from "../auth/access-token";
import { createSignedInOnly } from "../auth/signed-in-only";
import { toDigitalImplementations } from "../bgg/client";
import type { Database } from "../db/client";
import { collections, families, favoriteCollections, favoriteDigitalPlatforms } from "../db/schema";

export type FavoritesDependencies = {
  db: Database;
  verifyAccessToken: AccessTokenVerifier;
};

// Each answer is for one user, so no cache must keep it, and this includes error answers.
const privateNoStore = createMiddleware(async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
});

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
export function createFavoritesRoutes({ db, verifyAccessToken }: FavoritesDependencies) {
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
        .where(and(eq(favoriteCollections.userId, userId), eq(collections.isPrivate, false)))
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
      const collectionId = await findPublicCollectionId(db, c.req.param("slug"));
      // The same answer for a private collection, so that it does not reveal that one exists.
      if (collectionId === undefined) {
        return c.json({ error: "Collection not found." as const }, 404);
      }
      await db
        .insert(favoriteCollections)
        .values({ userId: c.get("userId"), collectionId })
        .onConflictDoNothing();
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

async function findPublicCollectionId(db: Database, slug: string) {
  const [collection] = await db
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.slug, slug), eq(collections.isPrivate, false)));
  return collection?.id;
}
