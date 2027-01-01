import { asc, eq, like } from "drizzle-orm";
import { Hono } from "hono";
import { DIGITAL_IMPLEMENTATION_PREFIX, toDigitalImplementations } from "../bgg/client";
import type { Database } from "../db/client";
import { collections, families } from "../db/schema";
import { PUBLIC_CACHE_CONTROL } from "../public-cache-control";

export function createPlacesRoutes({ db }: { db: Database }) {
  return new Hono().get("/", async (c) => {
    const publicCollections = await db
      .select({
        slug: collections.slug,
        name: collections.name,
        kind: collections.kind,
        websiteUrl: collections.websiteUrl,
        location: collections.location,
      })
      .from(collections)
      .where(eq(collections.isPrivate, false))
      .orderBy(asc(collections.name));
    // Most families are not digital platforms, so leave them in the database.
    const platformFamilies = await db
      .select({ id: families.id, name: families.name })
      .from(families)
      .where(like(families.name, `${DIGITAL_IMPLEMENTATION_PREFIX}%`));

    c.header("Cache-Control", PUBLIC_CACHE_CONTROL);
    return c.json(
      {
        collections: publicCollections,
        digitalPlatforms: toDigitalImplementations(platformFamilies),
      },
      200,
    );
  });
}
