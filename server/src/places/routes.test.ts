import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createAccessTokenVerifierFromEnvironment } from "../auth/access-token-from-environment";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { collections, families } from "../db/schema";
import { testDatabaseUrl } from "../test/database";

const db = createDatabase(testDatabaseUrl());
const app = createApp({
  db,
  bgg: new BggClient({ apiToken: "test-token" }),
  verifyAccessToken: createAccessTokenVerifierFromEnvironment({
    SUPABASE_JWT_SECRET: "test-secret-with-at-least-32-characters",
  }),
  adminUserIds: new Set(),
});

afterAll(async () => {
  await db.$client.end();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE ${collections}, ${families} RESTART IDENTITY CASCADE`);
  await db.insert(collections).values([
    {
      slug: "the-game-parlour",
      name: "The Game Parlour",
      kind: "cafe",
      websiteUrl: "https://gameparlour.example",
      city: "San Francisco, CA",
      country: "USA",
      sourceKind: "bgg_collection",
      sourceConfig: { username: "parlour" },
    },
    {
      slug: "kublacon",
      name: "KublaCon",
      kind: "convention",
      sourceKind: "bgg_collection",
      sourceConfig: { username: "kublacon" },
    },
    {
      slug: "secret-shelf",
      name: "Secret Shelf",
      kind: "individual",
      isPrivate: true,
      sourceKind: "bgg_collection",
      sourceConfig: { username: "secret" },
    },
  ]);
  await db.insert(families).values([
    { id: 77349, name: "Digital Implementations: Steam" },
    { id: 4000, name: "Animals: Sheep" },
    { id: 70360, name: "Digital Implementations: Board Game Arena" },
  ]);
});

async function listPlaces() {
  const response = await app.request("/api/places");
  expect(response.status).toBe(200);
  return response;
}

describe("GET /api/places", () => {
  it("lists the public collections in name order", async () => {
    const response = await listPlaces();

    expect(await response.json()).toMatchObject({
      collections: [
        {
          slug: "kublacon",
          name: "KublaCon",
          kind: "convention",
          websiteUrl: null,
          city: null,
          country: null,
          isPrivate: false,
        },
        {
          slug: "the-game-parlour",
          name: "The Game Parlour",
          kind: "cafe",
          websiteUrl: "https://gameparlour.example",
          city: "San Francisco, CA",
          country: "USA",
          isPrivate: false,
        },
      ],
    });
  });

  it("never includes a private collection", async () => {
    const response = await listPlaces();

    const body = await response.text();
    expect(body).not.toContain("secret-shelf");
    expect(body).not.toContain("Secret Shelf");
  });

  it("lists the digital platforms in name order, and no other family", async () => {
    const response = await listPlaces();

    expect(await response.json()).toMatchObject({
      digitalPlatforms: [
        { bggFamilyId: 70360, name: "Board Game Arena" },
        { bggFamilyId: 77349, name: "Steam" },
      ],
    });
  });

  it("lets a shared cache keep the answer", async () => {
    const response = await listPlaces();

    expect(response.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=3600");
  });
});
