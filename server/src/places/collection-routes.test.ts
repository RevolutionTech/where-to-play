import { eq, sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createAccessTokenVerifierFromEnvironment } from "../auth/access-token-from-environment";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import {
  bggAccounts,
  collectionGames,
  collections,
  gameNames,
  games,
  playerCountVotes,
  wantToPlayGames,
} from "../db/schema";
import { testDatabaseUrl } from "../test/database";

const db = createDatabase(testDatabaseUrl());

const JWT_SECRET = "test-secret-with-at-least-32-characters";
const ADMIN = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const ALICE = "11111111-1111-4111-8111-111111111111";

const PRIVATE_NO_STORE = "private, no-store";
const PUBLIC_CACHE = "public, max-age=300, s-maxage=3600";

/** Fails each request, so that a test fails when a route asks BGG. */
const noBgg = (async () => {
  throw new Error("The collection routes must not ask BGG.");
}) as typeof fetch;

const app = createApp({
  db,
  bgg: new BggClient({ apiToken: "test-token", fetch: noBgg }),
  verifyAccessToken: createAccessTokenVerifierFromEnvironment({ SUPABASE_JWT_SECRET: JWT_SECRET }),
  adminUserIds: new Set([ADMIN]),
});

async function asUser(userId: string) {
  const token = await new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setAudience("authenticated")
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(JWT_SECRET));
  return { headers: { Authorization: `Bearer ${token}` } };
}

afterAll(async () => {
  await db.$client.end();
});

const CATAN = 13;
const SEAFARERS = 325;
const AZUL = 230802;
const BRASS = 28720;
const MYSTERY = 500;

// The parlour owns all games. Nothing is known about "mystery game" but its name.
beforeEach(async () => {
  await db.execute(sql`TRUNCATE ${collections}, ${games} RESTART IDENTITY CASCADE`);
  await db.execute(sql`TRUNCATE ${bggAccounts} CASCADE`);
  const [parlour, , secretShelf] = await db
    .insert(collections)
    .values([
      {
        slug: "parlour",
        name: "The Game Parlour",
        kind: "cafe",
        websiteUrl: "https://gameparlour.example",
        city: "San Francisco, CA",
        country: "USA",
        lastImportedAt: new Date("2026-12-28T12:00:00Z"),
        sourceKind: "bgg_collection",
        sourceConfig: { username: "parlour" },
      },
      {
        slug: "empty-hall",
        name: "Empty Hall",
        kind: "convention",
        sourceKind: "bgg_collection",
        sourceConfig: { username: "hall" },
      },
      {
        slug: "secret-shelf",
        name: "Secret Shelf",
        kind: "individual",
        isPrivate: true,
        sourceKind: "bgg_collection",
        sourceConfig: { username: "secret" },
      },
    ])
    .returning();
  if (!parlour || !secretShelf) throw new Error("Could not add the collections.");
  await db.insert(games).values([
    {
      bggId: CATAN,
      name: "Catan",
      type: "base_game",
      yearPublished: 1995,
      thumbnailUrl: "https://images.example/catan.jpg",
      minPlayers: 3,
      maxPlayers: 4,
      minPlaytimeMinutes: 60,
      maxPlaytimeMinutes: 120,
      bggRating: 7.1,
      bggRank: 500,
      weight: 2.2791,
    },
    {
      bggId: SEAFARERS,
      name: "Catan: Seafarers",
      type: "expansion",
      minPlayers: 3,
      maxPlayers: 4,
      maxPlaytimeMinutes: 90,
      bggRating: 6.9,
    },
    {
      bggId: AZUL,
      name: "azul",
      type: "base_game",
      minPlayers: 2,
      maxPlayers: 4,
      maxPlaytimeMinutes: 45,
      bggRating: 7.7,
      bggRank: 80,
      yearPublished: 2017,
      weight: 1.76,
    },
    {
      bggId: BRASS,
      name: "Brass",
      type: "base_game",
      minPlayers: 2,
      maxPlayers: 4,
      maxPlaytimeMinutes: 180,
      bggRating: 7.7,
      bggRank: 20,
      yearPublished: 2007,
      weight: 3.86,
    },
    { bggId: MYSTERY, name: "Mystery Game" },
  ]);
  await db.insert(gameNames).values([
    { bggId: CATAN, name: "Catan" },
    { bggId: CATAN, name: "The Settlers of Catan" },
    { bggId: CATAN, name: "Die Siedler von Catan" },
    { bggId: SEAFARERS, name: "Catan: Seafarers" },
    { bggId: AZUL, name: "azul" },
    { bggId: BRASS, name: "Brass" },
  ]);
  await db.insert(collectionGames).values([
    ...[CATAN, SEAFARERS, AZUL, BRASS, MYSTERY].map((bggId) => ({
      collectionId: parlour.id,
      bggId,
    })),
    { collectionId: secretShelf.id, bggId: CATAN },
  ]);
});

async function listGames(query = "", slug = "parlour") {
  const response = await app.request(`/api/places/${slug}/games${query}`, await asUser(ALICE));
  expect(response.status).toBe(200);
  return (await response.json()) as { results: { bggId: number }[]; total: number };
}

async function listedIds(query = "") {
  const { results } = await listGames(query);
  return results.map((game) => game.bggId);
}

describe("GET /api/places/:slug", () => {
  it("gives the collection with its last import and its counts", async () => {
    const response = await app.request("/api/places/parlour");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(PUBLIC_CACHE);
    expect(await response.json()).toEqual({
      slug: "parlour",
      name: "The Game Parlour",
      kind: "cafe",
      websiteUrl: "https://gameparlour.example",
      city: "San Francisco, CA",
      country: "USA",
      isPrivate: false,
      lastImportedAt: "2026-12-28T12:00:00.000Z",
      gameCount: 4,
      expansionCount: 1,
    });
  });

  it("gives zero counts and no date for a collection that was never imported", async () => {
    const response = await app.request("/api/places/empty-hall");

    expect(await response.json()).toMatchObject({
      lastImportedAt: null,
      gameCount: 0,
      expansionCount: 0,
    });
  });

  it("answers the same for an unknown collection and a private one", async () => {
    const unknown = await app.request("/api/places/nowhere");
    const hidden = await app.request("/api/places/secret-shelf", await asUser(ADMIN));

    expect(unknown.status).toBe(404);
    expect(hidden.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "Collection not found." });
    expect(await hidden.json()).toEqual({ error: "Collection not found." });
    expect(unknown.headers.get("Cache-Control")).toBeNull();
    expect(hidden.headers.get("Cache-Control")).toBeNull();
  });
});

describe("GET /api/places/:slug/games", () => {
  it("refuses a request with no token", async () => {
    const response = await app.request("/api/places/parlour/games");

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.text()).not.toContain("Catan");
  });

  it("gives the games with their details, and lets no cache keep them", async () => {
    const response = await app.request("/api/places/parlour/games?q=siedler", await asUser(ALICE));

    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.json()).toEqual({
      total: 1,
      page: 1,
      pageSize: 20,
      results: [
        {
          bggId: CATAN,
          name: "Catan",
          yearPublished: 1995,
          isExpansion: false,
          thumbnailUrl: "https://images.example/catan.jpg",
          minPlayers: 3,
          maxPlayers: 4,
          minPlaytimeMinutes: 60,
          maxPlaytimeMinutes: 120,
          bggRating: 7.1,
          weight: 2.3,
        },
      ],
    });
  });

  it("answers the same for an unknown collection and a private one", async () => {
    const unknown = await app.request("/api/places/nowhere/games", await asUser(ALICE));
    const hidden = await app.request("/api/places/secret-shelf/games", await asUser(ALICE));

    expect(unknown.status).toBe(404);
    expect(hidden.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "Collection not found." });
    expect(await hidden.json()).toEqual({ error: "Collection not found." });
    expect(unknown.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(hidden.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });

  it("sorts by name without regard to capital letters, and leaves out expansions", async () => {
    expect(await listedIds()).toEqual([AZUL, BRASS, CATAN, MYSTERY]);
  });

  it("includes expansions when asked", async () => {
    const { results, total } = await listGames("?expansions=true");

    expect(total).toBe(5);
    expect(results).toMatchObject([
      { bggId: AZUL },
      { bggId: BRASS },
      { bggId: CATAN },
      { bggId: SEAFARERS, isExpansion: true },
      { bggId: MYSTERY, isExpansion: false },
    ]);
  });

  it("sorts by rating, with equal ratings by BGG ID and no rating last", async () => {
    expect(await listedIds("?sort=rating")).toEqual([BRASS, AZUL, CATAN, MYSTERY]);
  });

  it("sorts by BGG rank, with no rank last", async () => {
    expect(await listedIds("?sort=rank")).toEqual([BRASS, AZUL, CATAN, MYSTERY]);
  });

  it("sorts by the newest year, with no year last", async () => {
    expect(await listedIds("?sort=newest")).toEqual([AZUL, BRASS, CATAN, MYSTERY]);
  });

  it("sorts from the lightest game, with no weight last", async () => {
    expect(await listedIds("?sort=lightest")).toEqual([AZUL, CATAN, BRASS, MYSTERY]);
  });

  it("sorts from the heaviest game, with no weight last", async () => {
    expect(await listedIds("?sort=heaviest")).toEqual([BRASS, CATAN, AZUL, MYSTERY]);
  });

  it("gives the weight with one decimal, and null when it is not known", async () => {
    const { results } = await listGames();

    expect(results).toMatchObject([
      { bggId: AZUL, weight: 1.8 },
      { bggId: BRASS, weight: 3.9 },
      { bggId: CATAN, weight: 2.3 },
      { bggId: MYSTERY, weight: null },
    ]);
  });

  it("keeps the games of at least the minimum weight", async () => {
    expect(await listedIds("?minWeight=2")).toEqual([BRASS, CATAN]);
  });

  it("keeps the games of at most the maximum weight", async () => {
    expect(await listedIds("?maxWeight=3")).toEqual([AZUL, CATAN]);
  });

  it("keeps the games between the two weights, with the bounds included", async () => {
    expect(await listedIds("?minWeight=1.8&maxWeight=2.3")).toEqual([AZUL, CATAN]);
  });

  it("keeps no game when the minimum weight is above the maximum", async () => {
    expect(await listGames("?minWeight=4&maxWeight=2")).toMatchObject({ total: 0, results: [] });
  });

  it("leaves out a game with no weight only when a weight bound is set", async () => {
    expect(await listedIds()).toContain(MYSTERY);
    expect(await listedIds("?minWeight=1")).toEqual([AZUL, BRASS, CATAN]);
    expect(await listedIds("?maxWeight=5")).toEqual([AZUL, BRASS, CATAN]);
  });

  it.each([
    [2.04, "maxWeight=2", true],
    [2.06, "maxWeight=2", false],
    [1.96, "minWeight=2", true],
    [1.94, "minWeight=2", false],
    // A stored 2.05 shows as 2.1.
    [2.05, "minWeight=2.1", true],
    [2.05, "maxWeight=2", false],
  ])("compares the rounded weight: a weight of %f with %s", async (weight, query, isKept) => {
    await db.update(games).set({ weight }).where(eq(games.bggId, CATAN));

    const ids = await listedIds(`?q=catan&${query}`);

    expect(ids).toEqual([CATAN].filter(() => isKept));
  });

  it("lists a game once when several of its names match", async () => {
    const { results, total } = await listGames("?q=catan");

    expect(total).toBe(1);
    expect(results).toMatchObject([{ bggId: CATAN }]);
  });

  it("matches a name whatever the capital letters and punctuation", async () => {
    expect(await listedIds("?q=%20CATAN-seafarers%20&expansions=true")).toEqual([SEAFARERS]);
  });

  it("finds a game by its own name when it has no stored names", async () => {
    expect(await listedIds("?q=mystery")).toEqual([MYSTERY]);
  });

  it("matches nothing for a text with no letters and no digits", async () => {
    expect(await listGames("?q=!!!")).toMatchObject({ total: 0, results: [] });
  });

  it("keeps all games for an empty search text", async () => {
    expect(await listedIds("?q=%20%20")).toEqual([AZUL, BRASS, CATAN, MYSTERY]);
  });

  it.each([
    [2, [AZUL, BRASS]],
    [3, [AZUL, BRASS, CATAN]],
    [4, [AZUL, BRASS, CATAN]],
    [5, []],
    [2_147_483_647, []],
  ])("keeps the games for %i players", async (players, bggIds) => {
    expect(await listedIds(`?players=${players}`)).toEqual(bggIds);
  });

  it.each([
    [44, []],
    [45, [AZUL]],
    [120, [AZUL, CATAN]],
    [2_147_483_647, [AZUL, BRASS, CATAN]],
  ])("keeps the games that take %i minutes at most", async (minutes, bggIds) => {
    expect(await listedIds(`?maxPlaytime=${minutes}`)).toEqual(bggIds);
  });

  it("gives each game on one page only when the sort values are equal", async () => {
    const copies = Array.from({ length: 25 }, (_, index) => ({
      bggId: 1000 + index,
      name: "Same Name",
    }));
    await db.insert(games).values([...copies].reverse());
    const [hall] = await db
      .select()
      .from(collections)
      .where(sql`${collections.slug} = 'empty-hall'`);
    if (!hall) throw new Error("There is no empty hall.");
    await db
      .insert(collectionGames)
      .values(copies.map(({ bggId }) => ({ collectionId: hall.id, bggId })));

    const first = await listGames("", "empty-hall");
    const second = await listGames("?page=2", "empty-hall");

    expect(first).toMatchObject({ total: 25, page: 1, pageSize: 20 });
    expect(second).toMatchObject({ total: 25, page: 2, pageSize: 20 });
    expect([...first.results, ...second.results].map((game) => game.bggId)).toEqual(
      copies.map((game) => game.bggId),
    );
  });

  it("gives an empty page after the last page", async () => {
    expect(await listGames("?page=2147483647")).toMatchObject({ total: 4, results: [] });
  });

  it.each([
    "players=0",
    "players=1.5",
    "players=many",
    "players=",
    "players=2147483648",
    "bestAt=0",
    "bestAt=1.5",
    "bestAt=many",
    "bestAt=",
    "bestAt=2147483648",
    "maxPlaytime=-5",
    "maxPlaytime=2147483648",
    "page=0",
    "page=2147483648",
    "sort=year",
    "sort=toString",
    "minWeight=",
    "minWeight=0.9",
    "minWeight=5.1",
    "minWeight=heavy",
    "minWeight=NaN",
    "minWeight=0x2",
    "maxWeight=",
    "maxWeight=0",
    "maxWeight=6",
    "maxWeight=2&maxWeight=3",
    "expansions=yes",
    "q=a&q=b",
  ])("refuses %s", async (query) => {
    const response = await app.request(`/api/places/parlour/games?${query}`, await asUser(ALICE));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });
});

describe("the Best at filter", () => {
  async function addVotes(
    bggId: number,
    playerCount: number,
    votes: { best: number; recommended: number; notRecommended: number; isPlus?: boolean },
  ) {
    await db.insert(playerCountVotes).values({
      bggId,
      playerCount,
      isPlus: votes.isPlus ?? false,
      bestVotes: votes.best,
      recommendedVotes: votes.recommended,
      notRecommendedVotes: votes.notRecommended,
    });
  }

  const mostlyBest = { best: 10, recommended: 5, notRecommended: 1 };

  it("keeps the games that are best with the number of players", async () => {
    await addVotes(CATAN, 4, mostlyBest);
    await addVotes(AZUL, 2, mostlyBest);

    expect(await listGames("?bestAt=4")).toMatchObject({ total: 1, results: [{ bggId: CATAN }] });
  });

  it("finds a game under each number of players that it is best with", async () => {
    await addVotes(CATAN, 3, mostlyBest);
    await addVotes(CATAN, 4, mostlyBest);

    expect(await listedIds("?bestAt=3")).toEqual([CATAN]);
    expect(await listedIds("?bestAt=4")).toEqual([CATAN]);
  });

  it.each([
    ["recommended has more votes", { best: 5, recommended: 10, notRecommended: 1 }],
    ["not recommended has more votes", { best: 5, recommended: 1, notRecommended: 10 }],
    ["recommended has equal votes", { best: 5, recommended: 5, notRecommended: 1 }],
    ["not recommended has equal votes", { best: 5, recommended: 1, notRecommended: 5 }],
  ])("leaves out a game when %s", async (_reason, votes) => {
    await addVotes(CATAN, 4, votes);

    expect(await listedIds("?bestAt=4")).toEqual([]);
  });

  it("keeps a game when 5 people voted on the number of players", async () => {
    await addVotes(CATAN, 4, { best: 3, recommended: 1, notRecommended: 1 });

    expect(await listedIds("?bestAt=4")).toEqual([CATAN]);
  });

  it("leaves out a game when only 4 people voted on the number of players", async () => {
    await addVotes(CATAN, 4, { best: 3, recommended: 1, notRecommended: 0 });

    expect(await listedIds("?bestAt=4")).toEqual([]);
  });

  it("does not count the votes on another number of players", async () => {
    await addVotes(CATAN, 4, { best: 3, recommended: 1, notRecommended: 0 });
    await addVotes(CATAN, 3, mostlyBest);

    expect(await listedIds("?bestAt=4")).toEqual([]);
  });

  it("does not count the vote on more players than the number", async () => {
    await addVotes(CATAN, 4, { ...mostlyBest, isPlus: true });

    expect(await listedIds("?bestAt=4")).toEqual([]);
  });

  it("leaves out a game with no votes", async () => {
    expect(await listedIds("?bestAt=4")).toEqual([]);
  });

  it("works together with the other filters", async () => {
    await addVotes(CATAN, 2, mostlyBest);
    await addVotes(AZUL, 2, mostlyBest);
    await addVotes(BRASS, 2, mostlyBest);

    // Catan is for 3 or 4 players, and Brass is too heavy.
    expect(await listedIds("?bestAt=2&players=2&maxWeight=3")).toEqual([AZUL]);
  });

  it("matches nothing for a number of players that is too large for the column", async () => {
    await addVotes(CATAN, 4, mostlyBest);

    expect(await listGames("?bestAt=2147483647")).toMatchObject({ total: 0, results: [] });
  });
});

describe("the admin routes of a collection", () => {
  it.each(["/api/admin/places/secret-shelf", "/api/admin/places/secret-shelf/games"])(
    "give a private collection from %s, and let no cache keep it",
    async (path) => {
      const response = await app.request(path, await asUser(ADMIN));

      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    },
  );

  it("list the games of a private collection", async () => {
    const response = await app.request("/api/admin/places/secret-shelf/games", await asUser(ADMIN));

    expect(await response.json()).toMatchObject({ total: 1, results: [{ bggId: CATAN }] });
  });

  it.each(["/api/admin/places/secret-shelf", "/api/admin/places/secret-shelf/games"])(
    "refuse %s for a user who is not an admin",
    async (path) => {
      const response = await app.request(path, await asUser(ALICE));

      expect(response.status).toBe(403);
      expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
      expect(await response.text()).not.toContain("Secret Shelf");
    },
  );
});

/** A game that is on a list, but that we do not store. */
const UNKNOWN_GAME = 999_999;

const BOB = "22222222-2222-4222-8222-222222222222";

async function linkList(userId: string, bggIds: number[]) {
  await db.insert(bggAccounts).values({ userId, username: "meeple", syncedAt: new Date() });
  if (bggIds.length === 0) return;
  await db.insert(wantToPlayGames).values(bggIds.map((bggId) => ({ userId, bggId })));
}

const idsOf = (page: { results: { bggId: number }[] }) => page.results.map((game) => game.bggId);

describe("the Want to Play filter", () => {
  it("keeps only the games on the list of the user", async () => {
    await linkList(ALICE, [CATAN, BRASS, UNKNOWN_GAME]);
    await linkList(BOB, [AZUL]);

    const page = await listGames("?wantToPlay=true");

    expect(idsOf(page)).toEqual([BRASS, CATAN]);
    expect(page.total).toBe(2);
  });

  it("keeps each game when it is off", async () => {
    await linkList(ALICE, [CATAN]);

    const page = await listGames("?wantToPlay=false");

    expect(page.total).toBe(4);
  });

  it("works together with the other filters", async () => {
    await linkList(ALICE, [CATAN, SEAFARERS, AZUL]);

    expect(idsOf(await listGames("?wantToPlay=true&players=2"))).toEqual([AZUL]);
    expect(idsOf(await listGames("?wantToPlay=true&expansions=true&q=catan"))).toEqual([
      CATAN,
      SEAFARERS,
    ]);
  });

  it("counts only the games on the list across the pages", async () => {
    const bggIds = Array.from({ length: 30 }, (_, index) => 1000 + index);
    await db.insert(games).values(bggIds.map((bggId) => ({ bggId, name: `Game ${bggId}` })));
    const [parlour] = await db.select().from(collections).where(eq(collections.slug, "parlour"));
    await db
      .insert(collectionGames)
      .values(bggIds.map((bggId) => ({ collectionId: parlour?.id ?? 0, bggId })));
    await linkList(ALICE, bggIds.slice(0, 25));

    const page = await listGames("?wantToPlay=true&page=2");

    expect(page.total).toBe(25);
    expect(page.results).toHaveLength(5);
  });

  it("answers 409 without a linked account", async () => {
    await linkList(BOB, [CATAN]);

    const response = await app.request(
      "/api/places/parlour/games?wantToPlay=true",
      await asUser(ALICE),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Link a BoardGameGeek account first." });
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });

  it("matches nothing when the list is empty", async () => {
    await linkList(ALICE, []);

    expect((await listGames("?wantToPlay=true")).total).toBe(0);
  });

  it("refuses a value that is not true or false", async () => {
    const response = await app.request(
      "/api/places/parlour/games?wantToPlay=yes",
      await asUser(ALICE),
    );

    expect(response.status).toBe(400);
  });

  it("works for an admin on a private collection", async () => {
    await linkList(ADMIN, [CATAN]);

    const response = await app.request(
      "/api/admin/places/secret-shelf/games?wantToPlay=true",
      await asUser(ADMIN),
    );

    expect(await response.json()).toMatchObject({ total: 1, results: [{ bggId: CATAN }] });
  });
});
