import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { bggTagRemovals, collectionGames, collections, gameNames, games } from "../db/schema";
import { testDatabaseUrl } from "../test/database";
import { fakeWeb, noSleep, type Route } from "../test/fake-web";
import { syncBggTags } from "./bgg-tags";
import { upsertCollections } from "./upsert-collections";

const db = createDatabase(testDatabaseUrl());

afterAll(async () => {
  await db.$client.end();
});

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE ${bggTagRemovals}, ${collectionGames}, ${collections}, ${gameNames}, ${games} RESTART IDENTITY CASCADE`,
  );
});

function collectionInput(slug: string, bggTag: string | null) {
  return {
    slug,
    name: slug,
    kind: "cafe" as const,
    bggTag,
    sourceKind: "bgg_collection" as const,
    sourceConfig: { username: `${slug}-bgg` },
  };
}

async function addTaggedGame(slug: string, bggId: number) {
  await db.insert(games).values({ name: `Game ${bggId}`, bggId });
  const [collection] = await db.select().from(collections).where(eq(collections.slug, slug));
  if (!collection) throw new Error(`No collection ${slug}.`);
  await db
    .insert(collectionGames)
    .values({ collectionId: collection.id, bggId, bggTaggedAt: new Date() });
}

async function taggedAtBySlug() {
  const rows = await db
    .select({ slug: collections.slug, bggTaggedAt: collectionGames.bggTaggedAt })
    .from(collectionGames)
    .innerJoin(collections, eq(collections.id, collectionGames.collectionId));
  return Object.fromEntries(rows.map((row) => [row.slug, row.bggTaggedAt]));
}

const bggLogin: Route = (url) =>
  url.pathname === "/login/api/v1"
    ? new Response(null, { status: 204, headers: { "Set-Cookie": "SessionID=abc; Path=/" } })
    : undefined;

const bggAddTag: Route = (url, init) =>
  url.pathname === "/api/tag" && init.method === "POST" ? Response.json({}) : undefined;

describe("upserting collections", () => {
  it("clears the tag state of a collection whose tag changes to null, and leaves others alone", async () => {
    await upsertCollections(db, [
      collectionInput("cafe-a", "Collection:-A"),
      collectionInput("cafe-b", "Collection:-B"),
    ]);
    await addTaggedGame("cafe-a", 1);
    await addTaggedGame("cafe-b", 2);
    await db.insert(bggTagRemovals).values([
      { bggTag: "Collection:-A", bggId: 10 },
      { bggTag: "Collection:-B", bggId: 20 },
    ]);

    await upsertCollections(db, [
      collectionInput("cafe-a", null),
      collectionInput("cafe-b", "Collection:-B"),
    ]);

    const taggedAt = await taggedAtBySlug();
    expect(taggedAt["cafe-a"]).toBeNull();
    expect(taggedAt["cafe-b"]).toBeInstanceOf(Date);
    const removals = await db.select().from(bggTagRemovals);
    expect(removals.map((removal) => removal.bggTag)).toEqual(["Collection:-B"]);
  });

  it("keeps the tag state when the tag stays the same", async () => {
    await upsertCollections(db, [collectionInput("cafe-a", "Collection:-A")]);
    await addTaggedGame("cafe-a", 1);
    const [before] = await db.select().from(collectionGames);
    await db.insert(bggTagRemovals).values({ bggTag: "Collection:-A", bggId: 10 });

    await upsertCollections(db, [collectionInput("cafe-a", "Collection:-A")]);

    const [after] = await db.select().from(collectionGames);
    expect(after?.bggTaggedAt).toEqual(before?.bggTaggedAt);
    expect(await db.select().from(bggTagRemovals)).toHaveLength(1);
  });

  it("makes the next tag sync add the tag to every game after a tag is set", async () => {
    await upsertCollections(db, [collectionInput("cafe-a", null)]);
    await addTaggedGame("cafe-a", 1);
    await addTaggedGame("cafe-a", 2);

    await upsertCollections(db, [collectionInput("cafe-a", "Collection:-A")]);

    const web = fakeWeb(bggLogin, bggAddTag);
    const bgg = new BggClient({
      apiToken: "test-token",
      credentials: { username: "importer", password: "secret" },
      fetch: web.fetch,
      sleep: noSleep,
      minRequestGapMs: 0,
    });
    const [report] = await syncBggTags(db, bgg);

    expect(report).toMatchObject({ slug: "cafe-a", addedTagCount: 2, pendingTagCount: 0 });
    const addedGameIds = web.requests
      .filter((request) => request.method === "POST" && request.url.pathname === "/api/tag")
      .map((request) => JSON.parse(request.body).objectid)
      .sort();
    expect(addedGameIds).toEqual([1, 2]);
  });

  it("saves the city and the country, and changes them on the next upsert", async () => {
    await upsertCollections(db, [
      { ...collectionInput("cafe-a", null), city: "Kitchener, ON", country: "Canada" },
    ]);
    await upsertCollections(db, [
      { ...collectionInput("cafe-a", null), city: "Oakland, CA", country: "USA" },
    ]);

    const [saved] = await db.select().from(collections);
    expect(saved).toMatchObject({
      city: "Oakland, CA",
      country: "USA",
      location: "Oakland, CA, USA",
    });
  });

  it("refuses a list with a location, and writes nothing", async () => {
    await upsertCollections(db, [
      { ...collectionInput("cafe-a", null), city: "Oakland, CA", country: "USA" },
    ]);
    // A list file is JSON, so no type check stops the old key.
    const oldList = [
      { ...collectionInput("cafe-a", null), location: "Oakland, CA" },
      collectionInput("cafe-b", null),
      { ...collectionInput("cafe-c", null), location: null },
    ];

    await expect(upsertCollections(db, oldList)).rejects.toThrow(
      /"city" and "country" in these collections: cafe-a, cafe-c\./,
    );

    const saved = await db.select().from(collections);
    expect(saved.map(({ slug, city, country }) => ({ slug, city, country }))).toEqual([
      { slug: "cafe-a", city: "Oakland, CA", country: "USA" },
    ]);
  });
});
