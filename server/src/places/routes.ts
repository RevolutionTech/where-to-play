import { asc, like } from "drizzle-orm";
import { Hono } from "hono";
import { DIGITAL_IMPLEMENTATION_PREFIX, toDigitalImplementations } from "../bgg/client";
import type { Database } from "../db/client";
import { type CollectionVisibility, visibleCollections } from "../db/collection-visibility";
import { collections, families } from "../db/schema";
import { PUBLIC_CACHE_CONTROL } from "../public-cache-control";

export type PlacesDependencies = {
  db: Database;
  visibility: CollectionVisibility;
};

export function createPlacesRoutes({ db, visibility }: PlacesDependencies) {
  return new Hono().get("/", async (c) => {
    const listedCollections = await db
      .select({
        slug: collections.slug,
        name: collections.name,
        kind: collections.kind,
        websiteUrl: collections.websiteUrl,
        location: collections.location,
        isPrivate: collections.isPrivate,
      })
      .from(collections)
      .where(visibleCollections(visibility))
      .orderBy(asc(collections.name));
    // Most families are not digital platforms, so leave them in the database.
    const platformFamilies = await db
      .select({ id: families.id, name: families.name })
      .from(families)
      .where(like(families.name, `${DIGITAL_IMPLEMENTATION_PREFIX}%`));

    c.header("Cache-Control", PUBLIC_CACHE_CONTROL);
    return c.json(
      {
        collections: listedCollections,
        digitalPlatforms: toDigitalImplementations(platformFamilies),
      },
      200,
    );
  });
}
