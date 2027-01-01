import { readFileSync } from "node:fs";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import {
  bggAccounts,
  bggTagRemovals,
  categories,
  collectionGames,
  collectionItems,
  collections,
  families,
  gameCategories,
  gameFamilies,
  gameMechanics,
  gameNames,
  games,
  gameTags,
  mechanics,
  playerCountVotes,
  plays,
  publishers,
  syncRuns,
  users,
  wantToPlayGames,
} from "../db/schema";
import { testDatabaseUrl } from "../test/database";
import { fakeWeb, geekItems, noSleep, type Route } from "../test/fake-web";
import { type BggSyncOptions, syncBgg } from "./sync-bgg";

const db = createDatabase(testDatabaseUrl());

const CATAN = 13;
const CODENAMES = 178900;
const SEAFARERS = 325;

afterAll(async () => {
  await db.$client.end();
});

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE ${bggAccounts}, ${bggTagRemovals}, ${collections}, ${games}, ${mechanics}, ${families}, ${categories}, ${publishers}, ${users}, ${syncRuns} RESTART IDENTITY CASCADE`,
  );
});

function fixture(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

/** The single `<item>` of a recorded thing response. */
function thingItem(name: string) {
  return fixture(name)
    .replace(/^[\s\S]*?<items[^>]*>/, "")
    .replace(/<\/items>\s*$/, "");
}

const recordedThings = new Map<number, string>([
  [CATAN, thingItem("thing-catan.xml")],
  [CODENAMES, thingItem("thing-codenames.xml")],
  [SEAFARERS, thingItem("thing-seafarers-expansion.xml")],
]);

/** Answers like the BGG thing API. It sends no item for an ID that the map lacks. */
function bggThings(items: Map<number, string> = recordedThings): Route {
  return (url) => {
    if (url.pathname !== "/xmlapi2/thing") return undefined;
    const ids = (url.searchParams.get("id") ?? "").split(",").map(Number);
    const found = ids.flatMap((id) => items.get(id) ?? []);
    return new Response(`<items termsofuse="x">${found.join("")}</items>`);
  };
}

/** Answers like the BGG collection API, which sends private info only to a signed-in session. */
function bggCollection(
  options: { games?: string; expansions?: string } = {},
  username = "organizer",
): Route {
  return (url, init) => {
    if (url.pathname !== "/xmlapi2/collection" || url.searchParams.get("username") !== username) {
      return undefined;
    }
    const xml = url.searchParams.has("subtype")
      ? (options.expansions ?? fixture("collection-expansions.xml"))
      : (options.games ?? fixture("collection-games.xml"));
    const signedIn = new Headers(init.headers).has("Cookie");
    const showsPrivateInfo = url.searchParams.get("showprivate") === "1" && signedIn;
    return new Response(showsPrivateInfo ? xml : xml.replace(/<privateinfo[^>]*\/>/g, ""));
  };
}

function bggPlays(pages: string[] = [fixture("plays.xml")]): Route {
  return (url) => {
    if (url.pathname !== "/xmlapi2/plays") return undefined;
    const page = pages[Number(url.searchParams.get("page")) - 1];
    return new Response(page ?? `<plays total="0" page="99"></plays>`);
  };
}

const bggLogin: Route = (url) =>
  url.pathname === "/login/api/v1"
    ? new Response(null, { status: 204, headers: { "Set-Cookie": "SessionID=abc; Path=/" } })
    : undefined;

/** Answers the first requests that match with this status, then gives up its turn. */
function answerFirst(count: number, status: number, matches: (url: URL) => boolean): Route {
  let remaining = count;
  return (url) => {
    if (!matches(url) || remaining <= 0) return undefined;
    remaining--;
    return new Response("busy", { status });
  };
}

const isExpansionCollectionRequest = (url: URL) =>
  url.pathname === "/xmlapi2/collection" && url.searchParams.has("subtype");

function sync(web: { fetch: typeof fetch }, options: Partial<BggSyncOptions> = {}) {
  return syncBgg({
    db,
    bgg: new BggClient({
      apiToken: "secret-api-token",
      credentials: options.privateInfo ? { username: "organizer", password: "pw" } : undefined,
      fetch: web.fetch,
      sleep: noSleep,
      minRequestGapMs: 0,
      maxRetries: 2,
    }),
    username: "organizer",
    privateInfo: false,
    secrets: ["secret-api-token"],
    ...options,
  });
}

async function categoryNamesOf(bggId: number) {
  const rows = await db
    .select({ name: categories.name })
    .from(gameCategories)
    .innerJoin(categories, eq(categories.id, gameCategories.categoryId))
    .where(eq(gameCategories.bggId, bggId))
    .orderBy(asc(categories.name));
  return rows.map((row) => row.name);
}

async function primaryPublisherNameOf(bggId: number) {
  const [game] = await db
    .select({ publisher: publishers.name })
    .from(games)
    .leftJoin(publishers, eq(publishers.id, games.primaryPublisherId))
    .where(eq(games.bggId, bggId));
  if (!game) throw new Error(`No game has the BGG ID ${bggId}.`);
  return game.publisher;
}

async function runRows() {
  return db.select().from(syncRuns).orderBy(asc(syncRuns.id));
}

function playsPage(total: number, playIds: number[]) {
  const playElements = playIds
    .map(
      (id) =>
        `<play id="${id}" date="2026-03-01" quantity="1" length="0" incomplete="0" nowinstats="0" location=""><item name="CATAN" objecttype="thing" objectid="${CATAN}"><subtypes><subtype value="boardgame" /></subtypes></item></play>`,
    )
    .join("");
  return `<plays username="organizer" userid="1" total="${total}" page="1">${playElements}</plays>`;
}

describe("syncing thing details", () => {
  it("saves a poll entry that ends with a plus sign as a plus row", async () => {
    const web = fakeWeb(bggCollection(), bggThings());
    await sync(web, { jobs: ["collection"] });

    const votes = await db
      .select()
      .from(playerCountVotes)
      .where(eq(playerCountVotes.bggId, CATAN))
      .orderBy(asc(playerCountVotes.playerCount), asc(playerCountVotes.isPlus));
    expect(votes.map((vote) => [vote.playerCount, vote.isPlus])).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, false],
      [4, true],
    ]);
    const twoPlayers = votes.find((vote) => vote.playerCount === 2);
    expect(twoPlayers).toMatchObject({
      bestVotes: 17,
      recommendedVotes: 273,
      notRecommendedVotes: 1412,
    });
  });

  it("saves weight, images, mechanics and families, and marks the details as synced", async () => {
    const web = fakeWeb(bggCollection(), bggThings());
    await sync(web, { jobs: ["collection"] });

    const [catan] = await db.select().from(games).where(eq(games.bggId, CATAN));
    expect(catan?.weight).toBeCloseTo(2.2791);
    expect(catan?.type).toBe("base_game");
    expect(catan?.imageUrl).toMatch(/^https:\/\//);
    expect(catan?.thumbnailUrl).toMatch(/^https:\/\/.*__small\//);
    expect(catan?.detailsSyncedAt).toBeInstanceOf(Date);
    const catanMechanics = await db
      .select({ name: mechanics.name })
      .from(gameMechanics)
      .innerJoin(mechanics, eq(mechanics.id, gameMechanics.mechanicId))
      .where(eq(gameMechanics.bggId, CATAN));
    expect(catanMechanics.map((row) => row.name)).toContain("Dice Rolling");
    const catanFamilies = await db
      .select({ name: families.name })
      .from(gameFamilies)
      .innerJoin(families, eq(families.id, gameFamilies.familyId))
      .where(eq(gameFamilies.bggId, CATAN));
    expect(catanFamilies.map((row) => row.name)).toContain("Components: Hexagonal Tiles");
    const [seafarers] = await db.select().from(games).where(eq(games.bggId, SEAFARERS));
    expect(seafarers?.type).toBe("expansion");
  });

  it("replaces the thumbnail on the next sync", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    const changed = new Map(recordedThings);
    changed.set(
      CATAN,
      thingItem("thing-catan.xml").replace(
        /<thumbnail>[^<]*<\/thumbnail>/,
        "<thumbnail>https://images.example/new-catan-thumbnail.png</thumbnail>",
      ),
    );
    await sync(fakeWeb(bggCollection(), bggThings(changed)), { jobs: ["things"] });

    const [catan] = await db.select().from(games).where(eq(games.bggId, CATAN));
    expect(catan?.thumbnailUrl).toBe("https://images.example/new-catan-thumbnail.png");
  });

  it("saves the categories of each game", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    expect(await categoryNamesOf(CATAN)).toEqual(["Economic", "Negotiation"]);
    expect(await categoryNamesOf(CODENAMES)).toEqual([
      "Card Game",
      "Deduction",
      "Party Game",
      "Spies / Secret Agents",
      "Word Game",
    ]);
  });

  it("saves the first publisher that BGG lists as the primary publisher", async () => {
    // Devir also publishes Catan, but it is not the first publisher in the list.
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    expect(await primaryPublisherNameOf(CATAN)).toBe("KOSMOS");
    expect(await primaryPublisherNameOf(CODENAMES)).toBe("Czech Games Edition (CGE)");
  });

  it("saves no primary publisher for a game with no publisher", async () => {
    const unpublished = new Map(recordedThings);
    unpublished.set(
      CATAN,
      thingItem("thing-catan.xml").replace(/<link type="boardgamepublisher"[^>]*\/>/g, ""),
    );
    await sync(fakeWeb(bggCollection(), bggThings(unpublished)), { jobs: ["collection"] });

    expect(await primaryPublisherNameOf(CATAN)).toBeNull();
  });

  it("replaces the categories and the primary publisher on the next sync", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    const changed = new Map(recordedThings);
    changed.set(
      CATAN,
      thingItem("thing-catan.xml")
        .replace(/<link type="boardgamecategory" id="1026"[^>]*\/>/, "")
        .replace(/<link type="boardgamepublisher" id="37"[^>]*\/>/, ""),
    );
    await sync(fakeWeb(bggCollection(), bggThings(changed)), { jobs: ["things"] });

    expect(await categoryNamesOf(CATAN)).toEqual(["Economic"]);
    expect(await primaryPublisherNameOf(CATAN)).toBe("64 Ounce Games");
  });

  it("saves no weight for a game that BGG gives the weight 0", async () => {
    const unrated = new Map(recordedThings);
    unrated.set(
      CATAN,
      thingItem("thing-catan.xml").replace(
        /<averageweight value="[^"]*"/,
        '<averageweight value="0"',
      ),
    );
    await sync(fakeWeb(bggCollection(), bggThings(unrated)), { jobs: ["collection"] });

    const [catan] = await db.select().from(games).where(eq(games.bggId, CATAN));
    expect(catan).toBeDefined();
    expect(catan?.weight).toBeNull();
  });

  it("replaces mechanics, families and poll rows on the next sync", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });
    const mechanicCountBefore = (
      await db.select().from(gameMechanics).where(eq(gameMechanics.bggId, CATAN))
    ).length;
    const familyCountBefore = (
      await db.select().from(gameFamilies).where(eq(gameFamilies.bggId, CATAN))
    ).length;

    const trimmed = new Map(recordedThings);
    trimmed.set(
      CATAN,
      thingItem("thing-catan.xml")
        .replace(/<link type="boardgamemechanic" id="2072"[^>]*\/>/, "")
        .replace(/<link type="boardgamefamily" id="67874"[^>]*\/>/, "")
        .replace(/<results numplayers="4\+">[\s\S]*?<\/results>/, ""),
    );
    await sync(fakeWeb(bggCollection(), bggThings(trimmed)), { jobs: ["things"] });

    const mechanicsAfter = await db
      .select()
      .from(gameMechanics)
      .where(eq(gameMechanics.bggId, CATAN));
    const familiesAfter = await db.select().from(gameFamilies).where(eq(gameFamilies.bggId, CATAN));
    const votesAfter = await db
      .select()
      .from(playerCountVotes)
      .where(eq(playerCountVotes.bggId, CATAN));
    expect(mechanicsAfter).toHaveLength(mechanicCountBefore - 1);
    expect(mechanicsAfter.map((row) => row.mechanicId)).not.toContain(2072);
    expect(familiesAfter).toHaveLength(familyCountBefore - 1);
    expect(votesAfter.map((vote) => [vote.playerCount, vote.isPlus])).not.toContainEqual([4, true]);
  });
});

describe("the collection job", () => {
  it("saves the items of both requests, with status flags and rating", async () => {
    const web = fakeWeb(bggCollection(), bggThings());
    const [report] = await sync(web, { jobs: ["collection"] });

    expect(report?.outcome).toBe("succeeded");
    const items = await db
      .select()
      .from(collectionItems)
      .orderBy(asc(collectionItems.collectionItemId));
    expect(items.map((item) => item.bggId)).toEqual([CATAN, CODENAMES, SEAFARERS]);
    expect(items[0]).toMatchObject({
      username: "organizer",
      own: true,
      forTrade: true,
      userRating: 8,
    });
    expect(items[1]).toMatchObject({ own: false, wishlist: true, wantToPlay: true });
    expect(items[1]?.userRating).toBeNull();
    expect(items[2]).toMatchObject({ prevOwned: true, own: false });
    const [user] = await db.select().from(users);
    expect(user?.syncedAt).toBeInstanceOf(Date);
  });

  it("adds a game that the database lacks, with its names", async () => {
    const web = fakeWeb(bggCollection(), bggThings());
    await sync(web, { jobs: ["collection"] });

    const names = await db.select().from(gameNames).where(eq(gameNames.bggId, CODENAMES));
    expect(names.map((row) => row.name)).toContain("Codenames");
    expect((await db.select().from(games)).map((game) => game.bggId).sort()).toEqual(
      [CATAN, CODENAMES, SEAFARERS].sort(),
    );
  });

  it("skips an item that BGG does not return as a game, and still saves the others", async () => {
    const onlyCatan = new Map([[CATAN, thingItem("thing-catan.xml")]]);
    const [report] = await sync(fakeWeb(bggCollection(), bggThings(onlyCatan)), {
      jobs: ["collection"],
    });

    expect(report?.outcome).toBe("succeeded");
    expect(report?.skippedBggIds.sort()).toEqual([CODENAMES, SEAFARERS].sort());
    const items = await db.select().from(collectionItems);
    expect(items.map((item) => item.bggId)).toEqual([CATAN]);
  });

  it("deletes an item that left the BGG collection", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });
    const withoutWishlistedGame = fixture("collection-games.xml")
      .replace(/<item objecttype="thing" objectid="178900"[\s\S]*?<\/item>/, "")
      .replace('totalitems="2"', 'totalitems="1"');
    await sync(fakeWeb(bggCollection({ games: withoutWishlistedGame }), bggThings()), {
      jobs: ["collection"],
    });

    const items = await db.select().from(collectionItems);
    expect(items.map((item) => item.bggId).sort()).toEqual([CATAN, SEAFARERS].sort());
  });

  it("answers a 202 first, then succeeds after a retry", async () => {
    const web = fakeWeb(
      answerFirst(1, 202, (url) => url.pathname === "/xmlapi2/collection"),
      bggCollection(),
      bggThings(),
    );
    const [report] = await sync(web, { jobs: ["collection"] });

    expect(report?.outcome).toBe("succeeded");
    expect(await db.select().from(collectionItems)).toHaveLength(3);
  });

  it("succeeds after a 5xx answer is followed by a 200 answer", async () => {
    const web = fakeWeb(
      answerFirst(1, 503, (url) => url.pathname === "/xmlapi2/collection"),
      answerFirst(1, 500, (url) => url.pathname === "/xmlapi2/thing"),
      bggCollection(),
      bggThings(),
    );
    const [report] = await sync(web, { jobs: ["collection"] });

    expect(report?.outcome).toBe("succeeded");
    expect(await db.select().from(collectionItems)).toHaveLength(3);
  });

  it("keeps the old rows and records a failure when the expansion request keeps failing", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    const web = fakeWeb(
      answerFirst(100, 500, isExpansionCollectionRequest),
      bggCollection(),
      bggThings(),
    );
    const [report] = await sync(web, { jobs: ["collection"] });

    expect(report?.outcome).toBe("failed");
    expect(await db.select().from(collectionItems)).toHaveLength(3);
    const [, failedRun] = await runRows();
    expect(failedRun).toMatchObject({ job: "collection", status: "failed" });
    expect(failedRun?.finishedAt).toBeInstanceOf(Date);
    expect(failedRun?.error).toContain("500");
    expect(failedRun?.error).not.toContain("?");
    expect(failedRun?.error).not.toContain("organizer");
  });

  it("rolls back the whole write when the database rejects the items", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    const twoItemsWithOneId = fixture("collection-games.xml").replace(
      'collid="1002"',
      'collid="1001"',
    );
    const [report] = await sync(fakeWeb(bggCollection({ games: twoItemsWithOneId }), bggThings()), {
      jobs: ["collection"],
    });

    expect(report?.outcome).toBe("failed");
    const items = await db.select().from(collectionItems);
    expect(items.map((item) => item.collectionItemId).sort()).toEqual([1001, 1002, 1003]);
    const [, failedRun] = await runRows();
    expect(failedRun?.status).toBe("failed");
  });

  it("keeps the private columns of existing rows when the run is not signed in", async () => {
    const signedIn = fakeWeb(bggLogin, bggCollection(), bggThings());
    await sync(signedIn, { jobs: ["collection"], privateInfo: true });
    const withPrivateInfo = await db
      .select()
      .from(collectionItems)
      .where(eq(collectionItems.collectionItemId, 1001));
    expect(withPrivateInfo[0]).toMatchObject({
      inventoryLocation: "Shelf A",
      acquisitionDate: "2024-03-01",
    });
    const wishlistItem = await db
      .select()
      .from(collectionItems)
      .where(eq(collectionItems.collectionItemId, 1002));
    expect(wishlistItem[0]).toMatchObject({ inventoryLocation: null, acquisitionDate: null });

    const signedOut = fakeWeb(bggCollection(), bggThings());
    await sync(signedOut, { jobs: ["collection"], privateInfo: false });

    const after = await db
      .select()
      .from(collectionItems)
      .where(eq(collectionItems.collectionItemId, 1001));
    expect(after[0]).toMatchObject({ inventoryLocation: "Shelf A", acquisitionDate: "2024-03-01" });
    expect(signedOut.requests.some((request) => request.url.pathname === "/login/api/v1")).toBe(
      false,
    );
  });

  it("leaves the private columns empty for new rows when the run is not signed in", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });

    const items = await db.select().from(collectionItems);
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.inventoryLocation).toBeNull();
      expect(item.acquisitionDate).toBeNull();
    }
  });

  it("asks for private info with the session cookie when it is signed in", async () => {
    const web = fakeWeb(bggLogin, bggCollection(), bggThings());
    await sync(web, { jobs: ["collection"], privateInfo: true });

    const collectionRequests = web.requests.filter(
      (request) => request.url.pathname === "/xmlapi2/collection",
    );
    expect(collectionRequests).toHaveLength(2);
    for (const request of collectionRequests) {
      expect(request.url.searchParams.get("showprivate")).toBe("1");
      expect(request.headers.get("Cookie")).toBe("SessionID=abc");
    }
  });

  it("fails when BGG sends fewer items than it counts", async () => {
    const cutShort = fixture("collection-games.xml").replace('totalitems="2"', 'totalitems="5"');
    const [report] = await sync(fakeWeb(bggCollection({ games: cutShort }), bggThings()), {
      jobs: ["collection"],
    });

    expect(report?.outcome).toBe("failed");
    expect(await db.select().from(collectionItems)).toHaveLength(0);
  });
});

describe("the plays job", () => {
  it("saves plays, with missing dates and locations as null", async () => {
    const [report] = await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    expect(report?.outcome).toBe("succeeded");
    const saved = await db.select().from(plays).orderBy(asc(plays.playId));
    expect(saved.map((play) => play.playId)).toEqual([5001, 5002, 5003]);
    expect(saved[0]).toMatchObject({
      bggId: CATAN,
      playedOn: "2026-01-05",
      quantity: 2,
      location: "Game Room",
      username: "organizer",
    });
    expect(saved[1]).toMatchObject({ playedOn: null, location: null });
  });

  it("saves the number of players of a play with several players", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    const [play] = await db.select().from(plays).where(eq(plays.playId, 5001));
    expect(play?.playerCount).toBe(4);
  });

  it("saves no player count for a play with no players list", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    const [play] = await db.select().from(plays).where(eq(plays.playId, 5002));
    expect(play?.playerCount).toBeNull();
  });

  it("saves a player count of 1 for a play with only the user who logged it", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    const [play] = await db.select().from(plays).where(eq(plays.playId, 5003));
    expect(play?.playerCount).toBe(1);
  });

  it("saves no player count for a play with an empty players list", async () => {
    const emptyPlayers = playsPage(1, [7000]).replace("</play>", "<players></players></play>");
    await sync(fakeWeb(bggPlays([emptyPlayers]), bggThings()), { jobs: ["plays"] });

    const [play] = await db.select().from(plays).where(eq(plays.playId, 7000));
    expect(play?.playerCount).toBeNull();
  });

  it("updates the player count of a saved play when BGG changes it", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });
    const withTwoPlayers = fixture("plays.xml").replace(
      /(<play id="5001"[\s\S]*?<players>)[\s\S]*?(<\/players>)/,
      '$1<player username="organizer" name="Organizer" /><player username="" name="Alex" />$2',
    );

    await sync(fakeWeb(bggPlays([withTwoPlayers]), bggThings()), { jobs: ["plays"] });

    const [play] = await db.select().from(plays).where(eq(plays.playId, 5001));
    expect(play?.playerCount).toBe(2);
  });

  it("adds the game of a play that the database lacks, with its names", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    const names = await db.select().from(gameNames).where(eq(gameNames.bggId, SEAFARERS));
    expect(names.length).toBeGreaterThan(0);
    expect((await db.select().from(games).where(eq(games.bggId, SEAFARERS)))[0]?.type).toBe(
      "expansion",
    );
  });

  it("skips the plays of a game that BGG does not return as a game", async () => {
    const withoutSeafarers = new Map(recordedThings);
    withoutSeafarers.delete(SEAFARERS);
    const [report] = await sync(fakeWeb(bggPlays(), bggThings(withoutSeafarers)), {
      jobs: ["plays"],
    });

    expect(report?.outcome).toBe("succeeded");
    expect(report?.skippedBggIds).toEqual([SEAFARERS]);
    expect((await db.select().from(plays)).map((play) => play.playId).sort()).toEqual([5001, 5002]);
  });

  it("reads every page, and deletes the plays that left BGG", async () => {
    const firstIds = Array.from({ length: 100 }, (_, index) => 7000 + index);
    await sync(fakeWeb(bggPlays([playsPage(101, firstIds), playsPage(101, [7100])]), bggThings()), {
      jobs: ["plays"],
    });
    expect(await db.select().from(plays)).toHaveLength(101);

    await sync(fakeWeb(bggPlays([playsPage(1, [7000])]), bggThings()), { jobs: ["plays"] });
    expect((await db.select().from(plays)).map((play) => play.playId)).toEqual([7000]);
  });

  it("keeps the old plays when a later page fails", async () => {
    await sync(fakeWeb(bggPlays(), bggThings()), { jobs: ["plays"] });

    const firstIds = Array.from({ length: 100 }, (_, index) => 7000 + index);
    const web = fakeWeb(
      answerFirst(100, 500, (url) => url.searchParams.get("page") === "2"),
      bggPlays([playsPage(150, firstIds), playsPage(150, [7100])]),
      bggThings(),
    );
    const [report] = await sync(web, { jobs: ["plays"] });

    expect(report?.outcome).toBe("failed");
    expect((await db.select().from(plays)).map((play) => play.playId).sort()).toEqual([
      5001, 5002, 5003,
    ]);
    const [, failedRun] = await runRows();
    expect(failedRun?.status).toBe("failed");
  });

  it("fails when BGG sends fewer plays than it counts", async () => {
    const [report] = await sync(fakeWeb(bggPlays([playsPage(5, [1, 2])]), bggThings()), {
      jobs: ["plays"],
    });

    expect(report?.outcome).toBe("failed");
    expect(await db.select().from(plays)).toHaveLength(0);
  });
});

describe("the things job", () => {
  it("refreshes games with no details first, within the limit", async () => {
    await sync(fakeWeb(bggCollection(), bggThings()), { jobs: ["collection"] });
    await db
      .update(games)
      .set({ detailsSyncedAt: new Date("2026-01-01T00:00:00Z"), weight: null })
      .where(eq(games.bggId, CATAN));
    await db
      .update(games)
      .set({ detailsSyncedAt: null, weight: null })
      .where(eq(games.bggId, CODENAMES));
    await db
      .update(games)
      .set({ detailsSyncedAt: new Date("2026-02-01T00:00:00Z"), weight: null })
      .where(eq(games.bggId, SEAFARERS));

    const [report] = await sync(fakeWeb(bggThings()), { jobs: ["things"], thingsLimit: 2 });

    expect(report?.outcome).toBe("succeeded");
    const stored = new Map(
      (await db.select().from(games)).map((game) => [game.bggId, game.weight]),
    );
    expect(stored.get(CODENAMES)).not.toBeNull();
    expect(stored.get(CATAN)).not.toBeNull();
    expect(stored.get(SEAFARERS)).toBeNull();
  });

  it("refreshes a game that is in neither the collection nor the plays", async () => {
    await db.insert(games).values({ bggId: CATAN, name: "CATAN" });

    const [report] = await sync(fakeWeb(bggThings()), { jobs: ["things"] });

    expect(report?.outcome).toBe("succeeded");
    const [catan] = await db.select().from(games).where(eq(games.bggId, CATAN));
    expect(catan?.detailsSyncedAt).toBeInstanceOf(Date);
    expect(catan?.weight).not.toBeNull();
  });

  it("takes games with no details before the oldest games when the limit is small", async () => {
    await db.insert(games).values([
      { bggId: CATAN, name: "CATAN", detailsSyncedAt: new Date("2026-01-01T00:00:00Z") },
      { bggId: SEAFARERS, name: "Seafarers", detailsSyncedAt: new Date("2025-06-01T00:00:00Z") },
      { bggId: CODENAMES, name: "Codenames", detailsSyncedAt: null },
    ]);

    const web = fakeWeb(bggThings());
    const [report] = await sync(web, { jobs: ["things"], thingsLimit: 2 });

    expect(report?.counts).toEqual({ games: 2, mergedGames: 0 });
    const refreshedIds = new Set(
      (await db.select().from(games))
        .filter(
          (game) => game.detailsSyncedAt && game.detailsSyncedAt.getTime() > Date.now() - 60_000,
        )
        .map((game) => game.bggId),
    );
    expect(refreshedIds).toEqual(new Set([CODENAMES, SEAFARERS]));
  });

  it("does not run the tags job when no job is named", async () => {
    await db.insert(users).values({ username: "organizer" });
    const web = fakeWeb(bggCollection(), bggPlays(), bggThings());

    await sync(web, { userTagsFile: "/nonexistent/bgg-tags-user.json" });

    expect((await runRows()).map((run) => run.job)).toEqual(["collection", "plays", "things"]);
  });

  it("keeps the batches that it saved when a later batch fails", async () => {
    const manyThings = new Map<number, string>();
    for (let id = 1; id <= 25; id++) {
      manyThings.set(id, thingItem("thing-codenames.xml").replace('id="178900"', `id="${id}"`));
    }
    const ids = [...manyThings.keys()];
    await db.insert(games).values(ids.map((bggId) => ({ bggId, name: `Game ${bggId}` })));
    await db.insert(users).values({ username: "organizer" });
    await db
      .insert(plays)
      .values(ids.map((bggId) => ({ playId: bggId, username: "organizer", bggId })));

    let thingRequests = 0;
    const failOnSecondBatch: Route = (url) =>
      url.pathname === "/xmlapi2/thing" && ++thingRequests > 1
        ? new Response("busy", { status: 500 })
        : undefined;
    const [report] = await sync(fakeWeb(failOnSecondBatch, bggThings(manyThings)), {
      jobs: ["things"],
    });

    expect(report?.outcome).toBe("failed");
    const detailed = await db.select().from(games).where(sql`${games.detailsSyncedAt} is not null`);
    expect(detailed).toHaveLength(20);
  });
});

describe("sync runs", () => {
  it("shows the job as running while it reads BGG, and as succeeded after the commit", async () => {
    const web = fakeWeb(bggCollection(), bggThings());
    const statusesSeenByRequests: string[][] = [];
    const observingFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      statusesSeenByRequests.push((await runRows()).map((run) => run.status));
      return web.fetch(input, init);
    }) as typeof fetch;

    await sync({ fetch: observingFetch }, { jobs: ["collection"] });

    expect(statusesSeenByRequests.length).toBeGreaterThan(0);
    for (const statuses of statusesSeenByRequests) expect(statuses).toEqual(["running"]);
    const [run] = await runRows();
    expect(run).toMatchObject({ job: "collection", status: "succeeded", error: null });
    expect(run?.finishedAt).toBeInstanceOf(Date);
  });

  it("runs the next job after one fails, and never marks the failed job as succeeded", async () => {
    const web = fakeWeb(
      answerFirst(100, 500, (url) => url.pathname === "/xmlapi2/collection"),
      bggPlays(),
      bggThings(),
    );
    const reports = await sync(web);

    expect(reports.map((report) => [report.job, report.outcome])).toEqual([
      ["collection", "failed"],
      ["plays", "succeeded"],
      ["things", "succeeded"],
    ]);
    expect((await runRows()).map((run) => [run.job, run.status])).toEqual([
      ["collection", "failed"],
      ["plays", "succeeded"],
      ["things", "succeeded"],
    ]);
  });

  it("keeps secrets out of the recorded error", async () => {
    const leaking: Route = (url) =>
      url.pathname === "/xmlapi2/collection"
        ? new Response("<error>bad token secret-api-token</error>", { status: 400 })
        : undefined;
    await sync(fakeWeb(leaking), { jobs: ["collection"] });

    const [run] = await runRows();
    expect(run?.status).toBe("failed");
    expect(run?.error).not.toContain("secret-api-token");
    expect(run?.error).not.toContain("username=");
  });
});

describe("the things job, for a game that BGG merged into another one", () => {
  const OLD_ID = 305985;
  const USER_ID = "00000000-0000-4000-8000-000000000001";

  async function addGame(bggId: number, name: string) {
    await db.insert(games).values({ bggId, name });
    await db.insert(gameNames).values({ bggId, name });
  }

  async function addCollection(slug: string, bggIds: number[]) {
    const [collection] = await db
      .insert(collections)
      .values({
        slug,
        name: slug,
        kind: "cafe",
        bggTag: `Collection:-${slug}`,
        sourceKind: "bgg_collection",
        sourceConfig: { username: slug },
      })
      .returning({ id: collections.id });
    if (!collection) throw new Error("Could not add the collection.");
    await db
      .insert(collectionGames)
      .values(
        bggIds.map((bggId) => ({ collectionId: collection.id, bggId, bggTaggedAt: new Date() })),
      );
  }

  const collectionRows = () =>
    db
      .select({
        slug: collections.slug,
        bggId: collectionGames.bggId,
        tagged: sql<boolean>`${collectionGames.bggTaggedAt} is not null`,
      })
      .from(collectionGames)
      .innerJoin(collections, eq(collections.id, collectionGames.collectionId))
      .orderBy(asc(collections.slug), asc(collectionGames.bggId));

  const storedGameIds = async () =>
    (await db.select({ bggId: games.bggId }).from(games).orderBy(asc(games.bggId))).map(
      (row) => row.bggId,
    );

  const mergedIntoCatan = geekItems({ [OLD_ID]: { objectid: CATAN } });

  function syncThings(...routes: Route[]) {
    return sync(fakeWeb(...routes), { jobs: ["things"] });
  }

  it("moves everything of the old game to the current game, and deletes the old game", async () => {
    await addGame(OLD_ID, "Old Goats");
    await addCollection("cafe", [OLD_ID]);
    await db.insert(users).values({ username: "organizer" });
    await db
      .insert(collectionItems)
      .values({ collectionItemId: 1, username: "organizer", bggId: OLD_ID, own: true });
    await db.insert(plays).values({ playId: 1, username: "organizer", bggId: OLD_ID });
    await db.insert(gameTags).values({ username: "organizer", bggId: OLD_ID, tag: "Favorite" });
    await db
      .insert(bggAccounts)
      .values({ userId: USER_ID, username: "player", syncedAt: new Date() });
    await db.insert(wantToPlayGames).values({ userId: USER_ID, bggId: OLD_ID });

    const [report] = await syncThings(bggThings(), mergedIntoCatan);

    expect(report).toMatchObject({
      outcome: "succeeded",
      counts: { games: 0, mergedGames: 1 },
      skippedBggIds: [],
    });
    expect(await storedGameIds()).toEqual([CATAN]);
    expect(await collectionRows()).toEqual([{ slug: "cafe", bggId: CATAN, tagged: false }]);
    expect(
      await db
        .select({ bggId: gameNames.bggId })
        .from(gameNames)
        .where(eq(gameNames.name, "Old Goats")),
    ).toEqual([{ bggId: CATAN }]);
    expect(await db.select({ bggId: collectionItems.bggId }).from(collectionItems)).toEqual([
      { bggId: CATAN },
    ]);
    expect(await db.select({ bggId: plays.bggId }).from(plays)).toEqual([{ bggId: CATAN }]);
    expect(await db.select({ bggId: gameTags.bggId, tag: gameTags.tag }).from(gameTags)).toEqual([
      { bggId: CATAN, tag: "Favorite" },
    ]);
    expect(await db.select({ bggId: wantToPlayGames.bggId }).from(wantToPlayGames)).toEqual([
      { bggId: CATAN },
    ]);
    expect(await db.select().from(bggTagRemovals)).toEqual([]);
  });

  it("keeps one row, and its tag state, for a collection that has both games", async () => {
    await addGame(OLD_ID, "Old Goats");
    await addGame(CATAN, "Catan");
    await addCollection("cafe", [OLD_ID, CATAN]);

    await syncThings(bggThings(), mergedIntoCatan);

    expect(await collectionRows()).toEqual([{ slug: "cafe", bggId: CATAN, tagged: true }]);
    expect(await storedGameIds()).toEqual([CATAN]);
  });

  it("cancels a pending tag removal of the current game when the collection gets it back", async () => {
    await addGame(OLD_ID, "Old Goats");
    await addCollection("cafe", [OLD_ID]);
    await db.insert(bggTagRemovals).values({ bggTag: "Collection:-cafe", bggId: CATAN });

    await syncThings(bggThings(), mergedIntoCatan);

    expect(await db.select().from(bggTagRemovals)).toEqual([]);
  });

  it("keeps the old game when the lookup fails", async () => {
    await addGame(OLD_ID, "Old Goats");
    await addCollection("cafe", [OLD_ID]);

    const [report] = await syncThings(bggThings(), (url) =>
      url.hostname === "api.geekdo.com" ? new Response("no", { status: 403 }) : undefined,
    );

    expect(report).toMatchObject({
      outcome: "succeeded",
      counts: { mergedGames: 0 },
      skippedBggIds: [OLD_ID],
    });
    expect(await storedGameIds()).toEqual([OLD_ID]);
    expect(await collectionRows()).toEqual([{ slug: "cafe", bggId: OLD_ID, tagged: true }]);
  });
});
