import { isDeepStrictEqual } from "node:util";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import {
  bggTagRemovals,
  collectionGames,
  collections,
  gameNames,
  games,
  type SourceConfigByKind,
  unmatchedNames,
} from "../db/schema";
import { testDatabaseUrl } from "../test/database";
import { fakeWeb, geekItems, noSleep, type Route } from "../test/fake-web";
import { buildPdf, type PdfText } from "../test/pdf";
import { syncBggTags } from "./bgg-tags";
import { importCollections } from "./import-collections";

const db = createDatabase(testDatabaseUrl());

afterAll(async () => {
  await db.$client.end();
});

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE ${bggTagRemovals}, ${collectionGames}, ${collections}, ${gameNames}, ${games}, ${unmatchedNames} RESTART IDENTITY CASCADE`,
  );
});

function bggClientWith(web: ReturnType<typeof fakeWeb>) {
  return new BggClient({
    apiToken: "test-token",
    credentials: { username: "importer", password: "secret" },
    fetch: web.fetch,
    sleep: noSleep,
    minRequestGapMs: 0,
  });
}

function importWith(web: ReturnType<typeof fakeWeb>, options = {}) {
  return importCollections(
    db,
    { fetch: web.fetch, sleep: noSleep, bgg: bggClientWith(web), googleSheetsApiKey: "test-key" },
    options,
  );
}

const bggLogin: Route = (url) =>
  url.pathname === "/login/api/v1"
    ? new Response(null, { status: 204, headers: { "Set-Cookie": "SessionID=abc; Path=/" } })
    : undefined;

const bggLoginBlocked: Route = (url) =>
  url.pathname === "/login/api/v1"
    ? new Response("<!DOCTYPE html><title>Attention Required!</title>", {
        status: 403,
        statusText: "Forbidden",
      })
    : undefined;

const bggAddTag: Route = (url, init) =>
  url.pathname === "/api/tag" && init.method === "POST" ? Response.json({}) : undefined;

/** BGG's answers for removing a tag: the tag lookup for one game, then the pin delete. */
function bggRemoveTag(bggId: number, tag: string, pinId: number): Route {
  return (url, init) => {
    if (
      url.pathname === "/api/tag" &&
      init.method === undefined &&
      url.searchParams.get("objectid") === String(bggId)
    )
      return Response.json({ mytags: [{ rawtag: tag, pinid: pinId }] });
    if (url.pathname === `/api/pin/${pinId}` && init.method === "DELETE") return Response.json({});
    return undefined;
  };
}

function tagRequests(web: ReturnType<typeof fakeWeb>) {
  return web.requests
    .filter(
      (request) =>
        request.url.hostname === "boardgamegeek.com" && request.url.pathname.startsWith("/api/"),
    )
    .map((request) =>
      request.method === "POST"
        ? `add ${JSON.parse(request.body).objectid}`
        : `${request.method} ${request.url.pathname}${request.url.search}`,
    );
}

type FakeCollectionItem = { bggId: number; name: string; minPlayers?: number; rank?: number };

function bggCollection(username: string, items: FakeCollectionItem[]): Route {
  return (url) =>
    url.pathname === "/xmlapi2/collection" && url.searchParams.get("username") === username
      ? new Response(
          `<items>${items
            .map(
              (item) => `
                <item objecttype="thing" objectid="${item.bggId}" subtype="boardgame">
                  <name sortindex="1">${item.name}</name>
                  <yearpublished>1995</yearpublished>
                  <stats minplayers="${item.minPlayers ?? 2}" maxplayers="4" minplaytime="60" maxplaytime="90">
                    <rating value="N/A">
                      <average value="7.25"/>
                      <ranks><rank type="subtype" id="1" name="boardgame" value="${item.rank ?? "Not Ranked"}"/></ranks>
                    </rating>
                  </stats>
                </item>`,
            )
            .join("")}</items>`,
        )
      : undefined;
}

function bggSearch(query: string, bggId: number | null): Route {
  return (url) =>
    url.pathname === "/xmlapi2/search" && url.searchParams.get("query") === query
      ? new Response(
          bggId === null
            ? `<items total="0"></items>`
            : `<items total="1"><item type="boardgame" id="${bggId}"><name type="primary" value="${query}"/></item></items>`,
        )
      : undefined;
}

type FakeThing = {
  bggId: number;
  name: string;
  alternateNames?: string[];
  minPlayers?: number;
  isAccessory?: boolean;
  isExpansion?: boolean;
  imageUrl?: string;
};

function bggThings(...things: FakeThing[]): Route {
  return (url) => {
    if (url.pathname !== "/xmlapi2/thing") return undefined;
    const ids = (url.searchParams.get("id") ?? "").split(",").map(Number);
    const items = things
      .filter((thing) => ids.includes(thing.bggId))
      .map(
        (thing) => `
          <item type="${thing.isAccessory ? "boardgameaccessory" : thing.isExpansion ? "boardgameexpansion" : "boardgame"}" id="${thing.bggId}">
            <name type="primary" sortindex="1" value="${thing.name}"/>
            ${(thing.alternateNames ?? []).map((name) => `<name type="alternate" sortindex="1" value="${name}"/>`).join("")}
            ${thing.imageUrl ? `<image>${thing.imageUrl}</image>` : ""}
            <description>A game about &amp;quot;${thing.name}&amp;quot;.</description>
            <yearpublished value="2000"/>
            <minplayers value="${thing.minPlayers ?? 2}"/>
            <maxplayers value="4"/>
            <minplaytime value="30"/>
            <maxplaytime value="60"/>
            <statistics page="1"><ratings>
              <average value="7.5"/>
              <ranks><rank type="subtype" id="1" name="boardgame" value="100"/></ranks>
            </ratings></statistics>
          </item>`,
      );
    return new Response(`<items>${items.join("")}</items>`);
  };
}

function googleSheet(spreadsheetId: string, rows: string[][]): Route {
  return (url) =>
    url.hostname === "sheets.googleapis.com" && url.pathname.includes(`/${spreadsheetId}/`)
      ? Response.json({ values: rows })
      : undefined;
}

function webPage(pageUrl: string, html: string): Route {
  return (url) => (url.href === pageUrl ? new Response(html) : undefined);
}

async function addCollection<Kind extends keyof SourceConfigByKind>(
  slug: string,
  sourceKind: Kind,
  sourceConfig: SourceConfigByKind[Kind],
) {
  const [collection] = await db
    .insert(collections)
    .values({
      slug,
      name: slug,
      kind: "cafe",
      bggTag: `Collection:-${slug}`,
      sourceKind,
      sourceConfig,
    })
    .returning();
  if (!collection) throw new Error("Could not add the collection.");
  return collection;
}

async function addGame(name: string, bggId: number, otherNames: string[] = []) {
  const [game] = await db.insert(games).values({ name, bggId }).returning();
  if (!game) throw new Error("Could not add the game.");
  await db
    .insert(gameNames)
    .values([name, ...otherNames].map((n) => ({ bggId: game.bggId, name: n })));
  return game;
}

async function gamesIn(slug: string) {
  const rows = await db
    .select({ name: games.name })
    .from(collectionGames)
    .innerJoin(games, eq(games.bggId, collectionGames.bggId))
    .innerJoin(collections, eq(collections.id, collectionGames.collectionId))
    .where(eq(collections.slug, slug))
    .orderBy(asc(games.name));
  return rows.map((row) => row.name);
}

describe("importing a BGG collection", () => {
  it("adds new games with their BGG details and tags them on BGG", async () => {
    await addCollection("parlour", "bgg_collection", { username: "parlour-bgg" });
    let collectionRequestCount = 0;
    const web = fakeWeb(
      // BGG answers 202 while it prepares a collection.
      (url) => {
        if (url.pathname !== "/xmlapi2/collection") return undefined;
        collectionRequestCount++;
        return collectionRequestCount === 1 ? new Response("", { status: 202 }) : undefined;
      },
      bggCollection("parlour-bgg", [
        { bggId: 13, name: "Catan" },
        { bggId: 822, name: "Carcassonne" },
      ]),
      bggThings(
        {
          bggId: 13,
          name: "Catan",
          alternateNames: ["Die Siedler von Catan"],
          minPlayers: 3,
          imageUrl: "https://images.example/catan.jpg",
        },
        { bggId: 822, name: "Carcassonne" },
      ),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", addedGameCount: 2, newGameCount: 2 });
    expect(await gamesIn("parlour")).toEqual(["Carcassonne", "Catan"]);
    const [catan] = await db.select().from(games).where(eq(games.bggId, 13));
    expect(catan).toMatchObject({
      description: 'A game about "Catan".',
      type: "base_game",
      imageUrl: "https://images.example/catan.jpg",
      minPlayers: 3,
      bggRating: 7.5,
      bggRank: 100,
    });
    const catanNames = await db
      .select({ name: gameNames.name })
      .from(gameNames)
      .where(eq(gameNames.bggId, 13));
    expect(catanNames.map((row) => row.name).sort()).toEqual(["Catan", "Die Siedler von Catan"]);

    const tagRequests = web.requests.filter((request) => request.url.pathname === "/api/tag");
    expect(tagRequests.map((request) => JSON.parse(request.body))).toEqual([
      { newtags: "Collection:-parlour", objecttype: "thing", objectid: expect.any(Number) },
      { newtags: "Collection:-parlour", objecttype: "thing", objectid: expect.any(Number) },
    ]);
    expect(tagRequests.map((request) => JSON.parse(request.body).objectid).sort()).toEqual([
      13, 822,
    ]);
    expect(tagRequests.every((request) => request.headers.get("Cookie") === "SessionID=abc")).toBe(
      true,
    );
  });

  it("saves an expansion as an expansion, with its image", async () => {
    await addCollection("parlour", "bgg_collection", { username: "parlour-bgg" });
    const web = fakeWeb(
      bggCollection("parlour-bgg", [{ bggId: 926, name: "Catan: Seafarers" }]),
      bggThings({
        bggId: 926,
        name: "Catan: Seafarers",
        isExpansion: true,
        imageUrl: "https://images.example/seafarers.jpg",
      }),
      bggLogin,
      bggAddTag,
    );

    await importWith(web);

    const [seafarers] = await db.select().from(games).where(eq(games.bggId, 926));
    expect(seafarers).toMatchObject({
      type: "expansion",
      imageUrl: "https://images.example/seafarers.jpg",
    });
    expect(await gamesIn("parlour")).toEqual(["Catan: Seafarers"]);
  });

  it("removes a game that left the source, and removes its BGG tag", async () => {
    const collection = await addCollection("parlour", "bgg_collection", {
      username: "parlour-bgg",
    });
    const catan = await addGame("Catan", 13);
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values([
      { collectionId: collection.id, bggId: catan.bggId, bggTaggedAt: new Date() },
      { collectionId: collection.id, bggId: azul.bggId, bggTaggedAt: new Date() },
    ]);
    const web = fakeWeb(
      bggCollection("parlour-bgg", [{ bggId: 13, name: "Catan" }]),
      bggLogin,
      (url, init) =>
        url.pathname === "/api/tag" && init.method === undefined
          ? Response.json({
              mytags: [
                { rawtag: "Collection:-other", pinid: 54 },
                { rawtag: "Collection:-parlour", pinid: 55 },
              ],
            })
          : undefined,
      (url, init) =>
        url.pathname === "/api/pin/55" && init.method === "DELETE" ? Response.json({}) : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", addedGameCount: 0, removedGameCount: 1 });
    expect(await gamesIn("parlour")).toEqual(["Catan"]);
    const tagLookup = web.requests.find((request) => request.url.pathname === "/api/tag");
    expect(tagLookup?.url.searchParams.get("objectid")).toBe("230802");
    expect(web.requests.some((request) => request.url.pathname === "/api/pin/55")).toBe(true);
  });

  it("updates details of known games from the collection's stats, with no thing request", async () => {
    await addCollection("parlour", "bgg_collection", { username: "parlour-bgg" });
    const catan = await addGame("Catan", 13);
    const web = fakeWeb(
      bggCollection("parlour-bgg", [{ bggId: 13, name: "Catan", minPlayers: 3, rank: 575 }]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", refreshedGameCount: 1 });
    const [refreshed] = await db.select().from(games).where(eq(games.bggId, catan.bggId));
    expect(refreshed).toMatchObject({
      name: "Catan",
      yearPublished: 1995,
      minPlayers: 3,
      maxPlayers: 4,
      minPlaytimeMinutes: 60,
      maxPlaytimeMinutes: 90,
      bggRating: 7.25,
      bggRank: 575,
    });
    expect(web.requests.some((request) => request.url.pathname === "/xmlapi2/thing")).toBe(false);
  });
});

describe("importing a Google Sheet", () => {
  it("resolves names from the database, from a BGG search, or records them as unmatched", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    await addGame("Catan", 13, ["The Settlers of Catan"]);
    await db.insert(unmatchedNames).values({ name: "Deck of Cards", status: "ignored" });
    const web = fakeWeb(
      googleSheet("sheet-1", [
        ["Game"],
        ["the settlers of catan!"],
        ["Wingspan"],
        ["Mystery Game"],
        ["deck of cards"],
        [""],
      ]),
      bggSearch("Wingspan", 266192),
      bggSearch("Mystery Game", null),
      bggSearch("mystery game", null),
      bggThings({ bggId: 266192, name: "Wingspan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", unmatchedNames: ["Mystery Game"] });
    expect(await gamesIn("gamescape")).toEqual(["Catan", "Wingspan"]);
    const searchedNames = web.requests
      .filter((request) => request.url.pathname === "/xmlapi2/search")
      .map((request) => request.url.searchParams.get("query"));
    expect(searchedNames).toEqual(["Wingspan", "Mystery Game", "mystery game"]);
    const unmatched = await db
      .select({ name: unmatchedNames.name, status: unmatchedNames.status })
      .from(unmatchedNames)
      .orderBy(asc(unmatchedNames.name));
    expect(unmatched).toEqual([
      { name: "Deck of Cards", status: "ignored" },
      { name: "Mystery Game", status: "pending" },
    ]);
  });

  it("stores a searched name, so the next import finds it without a BGG search", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    const sheet = googleSheet("sheet-1", [["Game"], ["Wingspan (2nd printing)"]]);
    await importWith(
      fakeWeb(
        sheet,
        bggSearch("Wingspan (2nd printing)", 266192),
        bggThings({ bggId: 266192, name: "Wingspan" }),
        bggLogin,
        bggAddTag,
      ),
    );

    const secondImport = fakeWeb(sheet);
    const [report] = await importWith(secondImport);

    expect(report).toMatchObject({ outcome: "imported", addedGameCount: 0 });
    expect(await gamesIn("gamescape")).toEqual(["Wingspan"]);
    expect(secondImport.requests.map((request) => request.url.hostname)).toEqual([
      "sheets.googleapis.com",
    ]);
  });

  it("matches names that leave out apostrophes or use spaces for other punctuation", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    await addGame("Aeon's End", 191189);
    await addGame("Ticket to Ride", 9209);
    await addGame("Dominion", 36218, ["Deck-Building Game"]);
    const web = fakeWeb(
      googleSheet("sheet-1", [
        ["Game"],
        ["Aeons End"],
        ["Deck Building Game"],
        ["Ticket-to-Ride"],
        ["Tickettoride"],
      ]),
      bggSearch("Tickettoride", null),
      bggSearch("tickettoride", null),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(await gamesIn("gamescape")).toEqual(["Aeon's End", "Dominion", "Ticket to Ride"]);
    expect(report?.unmatchedNames).toEqual(["Tickettoride"]);
  });

  it("finds a game when the source writes its name with a typographic apostrophe", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    const web = fakeWeb(
      googleSheet("sheet-1", [["Game"], ["Don’t Tell"]]),
      bggSearch("Don't Tell", 900002),
      bggSearch("Don’t Tell", null),
      bggSearch("dont tell", null),
      bggThings({ bggId: 900002, name: "Don't Tell" }),
      bggLogin,
      bggAddTag,
    );

    await importWith(web);

    expect(await gamesIn("gamescape")).toEqual(["Don't Tell"]);
    expect(await db.select().from(unmatchedNames)).toEqual([]);
  });

  it("deletes a pending unmatched name once a game has that name", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    await db.insert(unmatchedNames).values({ name: "Mystery Game" });
    await addGame("Mystery Game Deluxe", 900001, ["Mystery Game"]);

    await importWith(fakeWeb(googleSheet("sheet-1", [["Game"], ["Mystery Game"]]), bggLogin));

    expect(await db.select().from(unmatchedNames)).toEqual([]);
    expect(await gamesIn("gamescape")).toEqual(["Mystery Game Deluxe"]);
  });
});

describe("importing a web page", () => {
  it("follows the scraper rules to find game names", async () => {
    await addCollection("guildhouse", "web_page", {
      url: "https://example.com/games",
      scraperRules: [
        { element: "table", attributes: { class: "waffle" } },
        { element: "tr" },
        { element: "td", attributes: { class: ["s2", "s6"] } },
      ],
    });
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await addGame("Splendor", 148228);
    const html = `
      <table class="other"><tr><td class="s2">Splendor</td></tr></table>
      <table class="grid waffle"><tbody>
        <tr><td class="s1">Header</td></tr>
        <tr><td class="s2">  Catan </td><td class="s3">Not a game</td></tr>
        <tr><td class="x s6">Azul</td></tr>
      </tbody></table>`;

    const [report] = await importWith(
      fakeWeb(webPage("https://example.com/games", html), bggLogin, bggAddTag),
    );

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("guildhouse")).toEqual(["Azul", "Catan"]);
  });

  it("removes the elements that the remove rule selects from each name", async () => {
    await addCollection("shelf-cafe", "web_page", {
      url: "https://shelf-cafe.example/games",
      scraperRules: [{ element: "p" }],
      removeRule: { element: "strong" },
    });
    await addGame("5 Minute Dungeon", 207830);
    await addGame("Catan", 13);
    const html = `<p>5 Minute Dungeon<strong> (R4)</strong></p><p>Catan <strong>(1A)</strong></p>`;

    const [report] = await importWith(
      fakeWeb(webPage("https://shelf-cafe.example/games", html), bggLogin, bggAddTag),
    );

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("shelf-cafe")).toEqual(["5 Minute Dungeon", "Catan"]);
  });

  it("selects elements with CSS pseudo-classes in element", async () => {
    await addCollection("shelf-cafe", "web_page", {
      url: "https://shelf-cafe.example/games",
      scraperRules: [{ element: "p:has(> strong)" }],
      removeRule: { element: "strong" },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    const html = `<p>Not a game</p><p>Azul <strong>(I1 + W6)</strong></p><p>Catan <strong>(1B)</strong></p>`;

    const [report] = await importWith(
      fakeWeb(webPage("https://shelf-cafe.example/games", html), bggLogin, bggAddTag),
    );

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("shelf-cafe")).toEqual(["Azul", "Catan"]);
  });

  it("reads each page that the next page rule links to", async () => {
    await addCollection("cafe", "web_page", {
      url: "https://cafe.example/games",
      scraperRules: [{ element: "ul" }, { element: "li" }],
      nextPageRule: { element: "a", attributes: { rel: "next" } },
    });
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await addGame("Splendor", 148228);
    const web = fakeWeb(
      webPage(
        "https://cafe.example/games",
        `<ul><li>Catan</li></ul><a rel="next" href="/games?page=2">Next</a>`,
      ),
      webPage(
        "https://cafe.example/games?page=2",
        `<ul><li>Azul</li></ul><a rel="prev" href="/games">Previous</a><a rel="next" href="?page=3">Next</a>`,
      ),
      webPage("https://cafe.example/games?page=3", `<ul><li>Splendor</li></ul>`),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan", "Splendor"]);
  });

  it("stops when the next page rule links to a page that it already read", async () => {
    await addCollection("cafe", "web_page", {
      url: "https://cafe.example/games",
      scraperRules: [{ element: "li" }],
      nextPageRule: { element: "a", attributes: { class: "next" } },
    });
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    const web = fakeWeb(
      webPage(
        "https://cafe.example/games",
        `<li>Catan</li><a class="next" href="https://cafe.example/games/2">Next</a>`,
      ),
      webPage(
        "https://cafe.example/games/2",
        `<li>Azul</li><a class="next" href="https://cafe.example/games">Next</a>`,
      ),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(web.requests.filter(({ url }) => url.hostname === "cafe.example")).toHaveLength(2);
  });

  it("reads numbered pages until a page with no games, and keeps the other query parameters", async () => {
    await addCollection("cafe", "web_page", {
      url: "https://cafe.example/games?view=all",
      scraperRules: [{ element: "li" }],
      pagination: { param: "page", start: 1 },
    });
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await addGame("Splendor", 148228);
    const web = fakeWeb(
      webPage("https://cafe.example/games?view=all&page=1", `<li>Catan</li><li>Azul</li>`),
      webPage("https://cafe.example/games?view=all&page=2", `<li>Splendor</li>`),
      webPage("https://cafe.example/games?view=all&page=3", `<p>No games</p>`),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan", "Splendor"]);
    expect(
      web.requests
        .filter(({ url }) => url.hostname === "cafe.example")
        .map(({ url }) => url.search),
    ).toEqual(["?view=all&page=1", "?view=all&page=2", "?view=all&page=3"]);
  });

  it("fails, and keeps the collection's games, when the site ignores the page number", async () => {
    const collection = await addCollection("cafe", "web_page", {
      url: "https://cafe.example/games",
      scraperRules: [{ element: "li" }],
      pagination: { param: "page", start: 1 },
    });
    const azul = await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb((url) =>
      url.hostname === "cafe.example" ? new Response(`<li>Catan</li>`) : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining('may ignore the "page" parameter'),
    });
    expect(await gamesIn("cafe")).toEqual(["Azul"]);
  });

  it("reads HTML from JSON answers to a form POST, and pages by offset in the form", async () => {
    await addCollection("library", "web_page", {
      url: "https://library.example/get-items",
      form: { library_id: "1234567" },
      htmlPath: "page.item-info",
      scraperRules: [{ element: "div", attributes: { class: "item-title" } }],
      pagination: { param: "offset", start: 0, step: 2 },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Splendor", 148228);
    const pages: Record<string, string> = {
      "0": `<div class="item-title">Catan</div><div class="item-title">Azul</div>`,
      "2": `<div class="item-title">Splendor</div>`,
      "4": "",
    };
    const web = fakeWeb(
      (url, init) => {
        if (url.href !== "https://library.example/get-items" || init.method !== "POST") {
          return undefined;
        }
        const fields = new URLSearchParams(String(init.body));
        if (fields.get("library_id") !== "1234567") return undefined;
        const html = pages[fields.get("offset") ?? ""];
        return html === undefined ? undefined : Response.json({ page: { "item-info": html } });
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan", "Splendor"]);
  });

  it("fails, and keeps the collection's games, when a JSON answer has no HTML at the path", async () => {
    const collection = await addCollection("library", "web_page", {
      url: "https://library.example/get-items",
      form: { library_id: "1234567" },
      htmlPath: "item-info",
      scraperRules: [{ element: "li" }],
      pagination: { param: "offset", start: 0, step: 50 },
    });
    const azul = await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb((url, init) => {
      if (url.hostname !== "library.example") return undefined;
      const offset = new URLSearchParams(String(init.body)).get("offset");
      return Response.json(
        offset === "0"
          ? { outcome: "success", "item-info": "<li>Catan</li>" }
          : { outcome: "fail", error: ["Unknown library"] },
      );
    });

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining('no HTML at "item-info"'),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("puts an offset that grows by the step in the query string when there is no form", async () => {
    await addCollection("cafe", "web_page", {
      url: "https://cafe.example/games",
      scraperRules: [{ element: "li" }],
      pagination: { param: "offset", start: 0, step: 2 },
    });
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await addGame("Splendor", 148228);
    const web = fakeWeb(
      webPage("https://cafe.example/games?offset=0", `<li>Catan</li><li>Azul</li>`),
      webPage("https://cafe.example/games?offset=2", `<li>Splendor</li>`),
      webPage("https://cafe.example/games?offset=4", `<p>No games</p>`),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan", "Splendor"]);
  });
});

describe("importing a Tabletop.Events library", () => {
  it("reads every page, and uses the BGG ID when the library has one", async () => {
    await addCollection("kublacon", "tabletop_events", {
      username: "kublacon-library",
      libraryId: "LIB-1",
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      (url) => {
        if (url.hostname !== "tabletop.events") return undefined;
        const page = Number(url.searchParams.get("_page_number"));
        const items =
          page === 1 ? [{ name: "Catan: Base Game", bgg_id: 13 }] : [{ name: "Azul", bgg_id: 0 }];
        return Response.json({
          result: { items, paging: { next_page_number: page + 1, total_pages: 2 } },
        });
      },
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("kublacon")).toEqual(["Azul", "Catan"]);
    expect(web.requests.some((request) => request.url.pathname === "/xmlapi2/search")).toBe(false);
  });

  it("leaves out accessories, and reports BGG IDs that BGG does not know", async () => {
    await addCollection("kublacon", "tabletop_events", {
      username: "kublacon-library",
      libraryId: "LIB-1",
    });
    const web = fakeWeb(
      (url) =>
        url.hostname === "tabletop.events"
          ? Response.json({
              result: {
                items: [
                  { name: "Catan", bgg_id: 13 },
                  { name: "Century: Spice Road Playmat", bgg_id: 225260 },
                  { name: "City Tycoon", bgg_id: 1044994 },
                ],
                paging: { next_page_number: 2, total_pages: 1 },
              },
            })
          : undefined,
      bggThings(
        { bggId: 13, name: "Catan" },
        { bggId: 225260, name: "Century: Spice Road – Playmat", isAccessory: true },
      ),
      geekItems(),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", unknownBggIds: [1044994] });
    expect(await gamesIn("kublacon")).toEqual(["Catan"]);
    expect(await db.select({ bggId: games.bggId }).from(games)).toEqual([{ bggId: 13 }]);
  });
});

describe("importing a game that BGG merged into another one", () => {
  const OLD_ID = 155695;
  const CURRENT_ID = 28086;

  function tabletopLibrary(...bggIds: number[]): Route {
    return (url) =>
      url.hostname === "tabletop.events"
        ? Response.json({
            result: {
              items: bggIds.map((bggId) => ({ name: `Game ${bggId}`, bgg_id: bggId })),
              paging: { next_page_number: 2, total_pages: 1 },
            },
          })
        : undefined;
  }

  function addLibrary() {
    return addCollection("kublacon", "tabletop_events", {
      username: "kublacon-library",
      libraryId: "LIB-1",
    });
  }

  const currentGame = bggThings({ bggId: CURRENT_ID, name: "Current Game" });
  const merge = geekItems({ [OLD_ID]: { objectid: CURRENT_ID } });

  const lookupRefused: Route = (url) =>
    url.hostname === "api.geekdo.com" ? new Response("no", { status: 403 }) : undefined;

  const pendingRemovals = () => db.select({ bggId: bggTagRemovals.bggId }).from(bggTagRemovals);

  /** A library that had Catan and the current game, and now lists only the old ID. */
  async function importLibraryWithBothGames() {
    await addLibrary();
    await addGame("Catan", 13);
    const web = fakeWeb(tabletopLibrary(13, OLD_ID), currentGame, merge, bggLogin, bggAddTag);
    await importWith(web);
  }

  it("adds the current game to the collection", async () => {
    await addLibrary();
    const web = fakeWeb(tabletopLibrary(OLD_ID), currentGame, merge, bggLogin, bggAddTag);

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "imported",
      addedGameCount: 1,
      newGameCount: 1,
      unknownBggIds: [],
    });
    expect(await gamesIn("kublacon")).toEqual(["Current Game"]);
    expect(tagRequests(web)).toEqual([`add ${CURRENT_ID}`]);
  });

  it("keeps the current game with no change when the next import sends the old ID", async () => {
    await importLibraryWithBothGames();
    const web = fakeWeb(tabletopLibrary(13, OLD_ID), bggThings(), merge);

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "imported",
      addedGameCount: 0,
      removedGameCount: 0,
      newGameCount: 0,
      unknownBggIds: [],
    });
    expect(await gamesIn("kublacon")).toEqual(["Catan", "Current Game"]);
  });

  it("refreshes the current game from the source's stats for the old ID", async () => {
    await addCollection("organizer", "bgg_collection", { username: "organizer" });
    await addGame("Current Game", CURRENT_ID);
    const web = fakeWeb(
      bggCollection("organizer", [{ bggId: OLD_ID, name: "Old Game", minPlayers: 3 }]),
      bggThings(),
      merge,
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ refreshedGameCount: 1, newGameCount: 0 });
    expect(await db.select({ minPlayers: games.minPlayers }).from(games)).toEqual([
      { minPlayers: 3 },
    ]);
  });

  it("adds the game once when the source has the old ID and the current ID", async () => {
    await addLibrary();
    const web = fakeWeb(
      tabletopLibrary(OLD_ID, CURRENT_ID),
      currentGame,
      merge,
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "imported",
      sourceGameCount: 2,
      addedGameCount: 1,
      newGameCount: 1,
      unknownBggIds: [],
    });
    expect(await gamesIn("kublacon")).toEqual(["Current Game"]);
  });

  it("removes no game, and adds new ones, when a lookup fails", async () => {
    await importLibraryWithBothGames();
    await addGame("Azul", 230802);
    const web = fakeWeb(
      tabletopLibrary(230802, OLD_ID),
      bggThings(),
      lookupRefused,
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "imported",
      addedGameCount: 1,
      removedGameCount: 0,
      keptAfterFailedLookupCount: 2,
      unknownBggIds: [OLD_ID],
    });
    expect(await gamesIn("kublacon")).toEqual(["Azul", "Catan", "Current Game"]);
    expect(await pendingRemovals()).toEqual([]);
  });

  it("removes the games that left on the next import with a working lookup", async () => {
    await importLibraryWithBothGames();
    await addGame("Azul", 230802);
    const source = tabletopLibrary(230802, OLD_ID);
    await importWith(fakeWeb(source, bggThings(), lookupRefused, bggLogin, bggAddTag));

    const [report] = await importWith(fakeWeb(source, bggThings(), merge), { skipTags: true });

    expect(report).toMatchObject({ removedGameCount: 1, keptAfterFailedLookupCount: 0 });
    expect(await gamesIn("kublacon")).toEqual(["Azul", "Current Game"]);
    expect(await pendingRemovals()).toEqual([{ bggId: 13 }]);
  });

  it("removes no game when the request for the current game fails", async () => {
    await addLibrary();
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await importWith(fakeWeb(tabletopLibrary(13, 230802), bggLogin, bggAddTag));
    const web = fakeWeb(
      tabletopLibrary(13, OLD_ID),
      (url) =>
        url.pathname === "/xmlapi2/thing" && url.searchParams.get("id") === String(CURRENT_ID)
          ? new Response("no", { status: 403 })
          : undefined,
      bggThings(),
      merge,
    );

    const [report] = await importWith(web, { skipTags: true });

    expect(report).toMatchObject({
      outcome: "imported",
      removedGameCount: 0,
      keptAfterFailedLookupCount: 1,
      unknownBggIds: [OLD_ID],
    });
  });

  it("still removes games when an unknown ID is another kind of item", async () => {
    await addLibrary();
    await addGame("Catan", 13);
    await addGame("Azul", 230802);
    await importWith(fakeWeb(tabletopLibrary(13, 230802), bggLogin, bggAddTag));
    const web = fakeWeb(
      tabletopLibrary(13, 5),
      bggThings(),
      geekItems({ 5: { objectid: 5, subtype: "rpgitem" } }),
    );

    const [report] = await importWith(web, { skipTags: true });

    expect(report).toMatchObject({
      removedGameCount: 1,
      keptAfterFailedLookupCount: 0,
      unknownBggIds: [5],
    });
    expect(await gamesIn("kublacon")).toEqual(["Catan"]);
  });

  it("writes nothing in a dry run", async () => {
    await addLibrary();
    const web = fakeWeb(tabletopLibrary(OLD_ID), currentGame, merge);

    const [report] = await importWith(web, { dryRun: true });

    expect(report).toMatchObject({ addedGameCount: 1, newGameCount: 1, unknownBggIds: [] });
    expect(await db.select().from(games)).toEqual([]);
  });
});

describe("importing a Cardboard Connect library", () => {
  function cardboardConnect(
    instanceId: string,
    pages: { total: number; collection: { name: string; bgg: number }[] }[],
  ): Route {
    return (url, init) => {
      if (url.hostname !== "api.cardboardconnect.com") return undefined;
      if (new Headers(init.headers).get("cbc-instance") !== instanceId) {
        return Response.json({ status: 0, data: [] });
      }
      const page = pages[Number(url.searchParams.get("page")) - 1];
      return Response.json({ status: 1, data: page ?? { total: 0, collection: [] } });
    };
  }

  it("reads every page, and uses the BGG ID when the library has one", async () => {
    await addCollection("ragecon", "cardboard_connect", { instanceId: "inst-1" });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      cardboardConnect("inst-1", [
        { total: 2, collection: [{ name: "Catan: Base Game", bgg: 13 }] },
        { total: 2, collection: [{ name: " Azul ", bgg: 0 }] },
      ]),
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("ragecon")).toEqual(["Azul", "Catan"]);
    expect(web.requests.some((request) => request.url.pathname === "/xmlapi2/search")).toBe(false);
  });

  it("fails, and keeps the collection's games, when the library refuses the request", async () => {
    const collection = await addCollection("ragecon", "cardboard_connect", {
      instanceId: "inst-1",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(cardboardConnect("other-instance", []));

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("status") });
    expect(await gamesIn("ragecon")).toEqual(["Azul"]);
  });
});

describe("importing an Airtable shared page", () => {
  const accessPolicy = JSON.stringify({ shareId: "shrPage1", signature: "signed" });

  function airtableSharedPage(tables: { tableId: string; names: string[] }[]): Route[] {
    const page: Route = (url) =>
      url.href === "https://airtable.com/embed/appBase1/shrPage1"
        ? new Response(
            `<script>initData = {"sharedPageId":"pagPage1","accessPolicy":${JSON.stringify(accessPolicy)}}</script>`,
          )
        : undefined;
    const pageData: Route = (url, init) => {
      if (url.pathname !== "/v0.3/application/appBase1/readForSharedPages") return undefined;
      if (
        url.searchParams.get("accessPolicy") !== accessPolicy ||
        new Headers(init.headers).get("x-airtable-application-id") !== "appBase1"
      ) {
        return Response.json({ error: { type: "INVALID_REQUEST" } }, { status: 422 });
      }
      return Response.json({
        data: {
          tableSchemas: tables.map(({ tableId }) => ({
            id: tableId,
            primaryColumnId: `fldName${tableId}`,
          })),
          preloadPageQueryResults: {
            querySlices: tables.map(({ tableId, names }) => ({
              tableId,
              rowIds: names.map((_, index) => `rec${tableId}${index}`),
            })),
            tableDataById: Object.fromEntries(
              tables.map(({ tableId, names }) => [
                tableId,
                {
                  partialRowById: Object.fromEntries(
                    names.map((name, index) => [
                      `rec${tableId}${index}`,
                      {
                        cellValuesByColumnId: {
                          [`fldName${tableId}`]: name,
                          fldFirstLetter: name[0],
                        },
                      },
                    ]),
                  ),
                },
              ]),
            ),
          },
        },
      });
    };
    return [page, pageData];
  }

  it("reads the name column of each table on the page", async () => {
    await addCollection("dogpatch", "airtable_shared_page", {
      url: "https://airtable.com/appBase1/shrPage1",
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      ...airtableSharedPage([
        { tableId: "tblGames", names: ["Azul", "Catan"] },
        { tableId: "tblNewArrivals", names: ["Wingspan"] },
      ]),
      bggThings(),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("dogpatch")).toEqual(["Azul", "Catan", "Wingspan"]);
  });

  it("fails, and keeps the collection's games, when the link is not a shared page", async () => {
    const collection = await addCollection("dogpatch", "airtable_shared_page", {
      url: "https://airtable.com/appBase1/shrPage1",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb((url) =>
      url.hostname === "airtable.com" ? new Response("<html>Sign in</html>") : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("shared") });
    expect(await gamesIn("dogpatch")).toEqual(["Azul"]);
  });
});

describe("importing a JSON API", () => {
  function jsonApi(apiUrl: string, body: unknown): Route {
    return (url) => (url.href === apiUrl ? Response.json(body) : undefined);
  }

  it("keeps the items that pass every condition, and uses the BGG ID when the item has one", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/catalog",
      itemsPath: "catalog.games",
      namePath: "title",
      bggIdPath: "ids.bgg",
      where: [{ path: "copies", greaterThan: 0 }],
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      jsonApi("https://library.example/api/catalog", {
        catalog: {
          games: [
            { title: "Catan: Base Game", ids: { bgg: "13" }, copies: 2 },
            { title: " Azul ", ids: { bgg: 0 }, copies: 1 },
            { title: "Brass: Birmingham", ids: { bgg: 224517 }, copies: 0 },
            { title: "Root", ids: { bgg: 237182 } },
          ],
        },
      }),
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan"]);
  });

  it("reads the response as the array of items when the config has no items path", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/games.json",
      namePath: "name",
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      jsonApi("https://library.example/games.json", [{ name: "Azul" }]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("sends the form fields in a POST when the config has a form", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/games.php",
      namePath: "title",
      form: { post: "location_id=1&search=" },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    const web = fakeWeb(
      (url, init) => {
        if (url.href !== "https://library.example/games.php") return undefined;
        const fields = new URLSearchParams(String(init.body));
        const locationGames =
          init.method === "POST" && fields.get("post") === "location_id=1&search="
            ? [{ title: "Azul" }]
            : [{ title: "Azul" }, { title: "Catan" }];
        return Response.json(locationGames);
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("gets a token, and sends it with a POST of the JSON body", async () => {
    const jsonBody = { dataCollectionId: "Catalogue", query: { paging: { limit: 1000 } } };
    await addCollection("library", "json_api", {
      url: "https://data.example/items/query",
      tokenRequest: {
        url: "https://cafe.example/access-tokens",
        tokenPath: "apps.app-1.instance",
        header: "authorization",
      },
      jsonBody,
      itemsPath: "dataItems",
      namePath: "data.title",
      bggIdPath: "data.bggId",
    });
    await addGame("Catan", 13);
    const web = fakeWeb(
      (url) =>
        url.href === "https://cafe.example/access-tokens"
          ? Response.json({ apps: { "app-1": { instance: "visitor-token" } } })
          : undefined,
      (url, init) => {
        const headers = new Headers(init.headers);
        return url.href === "https://data.example/items/query" &&
          init.method === "POST" &&
          headers.get("authorization") === "visitor-token" &&
          headers.get("content-type") === "application/json" &&
          isDeepStrictEqual(JSON.parse(String(init.body)), jsonBody)
          ? Response.json({ dataItems: [{ data: { title: "Settlers", bggId: "13" } }] })
          : undefined;
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Catan"]);
  });

  it("sends the token with every page, and gets it only once", async () => {
    await addCollection("library", "json_api", {
      url: "https://data.example/games",
      tokenRequest: {
        url: "https://cafe.example/access-tokens",
        tokenPath: "token",
        header: "authorization",
      },
      namePath: "title",
      pagination: { param: "page", start: 1 },
    });
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const pages: Record<string, { title: string }[]> = {
      "1": [{ title: "Catan" }],
      "2": [{ title: "Root" }],
      "3": [],
    };
    const web = fakeWeb(
      (url) =>
        url.href === "https://cafe.example/access-tokens"
          ? Response.json({ token: "visitor-token" })
          : undefined,
      (url, init) =>
        url.hostname === "data.example" &&
        new Headers(init.headers).get("authorization") === "visitor-token"
          ? Response.json(pages[url.searchParams.get("page") ?? ""])
          : undefined,
      bggLogin,
      bggAddTag,
    );

    await importWith(web);

    expect(await gamesIn("library")).toEqual(["Catan", "Root"]);
    expect(web.requests.filter((request) => request.url.hostname === "cafe.example")).toHaveLength(
      1,
    );
  });

  it("fails, and keeps the collection's games, when the token response has no token", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://data.example/games",
      tokenRequest: {
        url: "https://cafe.example/access-tokens",
        tokenPath: "apps.app-1.instance",
        header: "authorization",
      },
      namePath: "title",
    });
    const game = await addGame("Catan", 13);
    await db
      .insert(collectionGames)
      .values({ collectionId: collection.id, bggId: game.bggId, bggTaggedAt: new Date() });
    const web = fakeWeb((url) =>
      url.href === "https://cafe.example/access-tokens"
        ? Response.json({ apps: { "app-2": { instance: "other-token" } } })
        : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: 'The token response has no token at "apps.app-1.instance".',
    });
    expect(await gamesIn("library")).toEqual(["Catan"]);
  });

  it("fails, and keeps the collection's games, when the items path has no array", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://library.example/api/catalog",
      itemsPath: "games",
      namePath: "title",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(jsonApi("https://library.example/api/catalog", { items: [] }));

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining('"games"') });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("reads every page of a paged API until the first empty page, and keeps the other query parameters", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/records?view=abc",
      itemsPath: "rows",
      namePath: "title",
      pagination: { param: "page", start: 0 },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const pages: Record<string, unknown[]> = {
      "0": [{ title: "Azul" }, { title: "Catan" }],
      "1": [{ title: "Root" }],
    };
    const web = fakeWeb(
      (url) =>
        url.origin + url.pathname === "https://library.example/api/records" &&
        url.searchParams.get("view") === "abc"
          ? Response.json({ rows: pages[url.searchParams.get("page") ?? ""] ?? [] })
          : undefined,
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan", "Root"]);
  });

  it("reads a link to the game's BGG page in the BGG ID field", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "name",
      bggIdPath: "link",
    });
    const web = fakeWeb(
      jsonApi("https://library.example/api/games", [
        { name: "Blank Slate", link: "https://boardgamegeek.com/boardgame/254188/blank-slate" },
      ]),
      bggThings({ bggId: 254188, name: "Blank Slate" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Blank Slate"]);
  });

  it("leaves out an item whose value contains the text of a notContains condition", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "title",
      where: [{ path: "status", notContains: "Lost" }],
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const web = fakeWeb(
      jsonApi("https://library.example/api/games", [
        { title: "Azul", status: "On the shelf" },
        { title: "Catan", status: "Lost in 2025" },
        { title: "Root" },
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("library")).toEqual(["Azul", "Root"]);
  });

  it("fails, and keeps the collection's games, when the API ignores the page parameter", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://library.example/api/records",
      itemsPath: "rows",
      namePath: "title",
      pagination: { param: "page", start: 0 },
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb((url) =>
      url.pathname === "/api/records" ? Response.json({ rows: [{ title: "Azul" }] }) : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining("page limit"),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("keeps the items that have a matching element in the array of a some condition", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "title",
      where: [{ path: "shelves", some: { path: "shelf.branch", equals: "North" } }],
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      jsonApi("https://library.example/api/games", [
        { title: "Azul", shelves: [{ shelf: { branch: "North" } }] },
        { title: "Catan", shelves: [{ shelf: { branch: "South" } }] },
        {
          title: "Root",
          shelves: [{ shelf: { branch: "South" } }, { shelf: { branch: "North" } }],
        },
        { title: "Wingspan", shelves: false },
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("library")).toEqual(["Azul", "Root"]);
  });

  it("requests no page after the last page that the total pages header gives", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "title",
      pagination: { param: "page", start: 1, totalPagesHeader: "X-Total-Pages" },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const pages: Record<string, unknown[]> = {
      "1": [{ title: "Azul" }],
      "2": [{ title: "Catan" }],
      "3": [{ title: "Root" }],
    };
    const web = fakeWeb(
      (url) => {
        if (url.pathname !== "/api/games") return undefined;
        const page = pages[url.searchParams.get("page") ?? ""];
        return page
          ? Response.json(page, { headers: { "X-Total-Pages": "3" } })
          : new Response("Invalid page number", { status: 400 });
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan", "Root"]);
  });

  it("fails, and keeps the collection's games, when the total pages header is missing", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "title",
      pagination: { param: "page", start: 1, totalPagesHeader: "X-Total-Pages" },
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb((url) => {
      if (url.pathname !== "/api/games") return undefined;
      return Response.json(url.searchParams.get("page") === "1" ? [{ title: "Azul" }] : []);
    });

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining("X-Total-Pages"),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("requests no page after the page that reaches the total number of items", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      itemsPath: "results",
      namePath: "title",
      pagination: { param: "page", start: 1, totalItemsPath: "meta.count" },
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const pages: Record<string, unknown[]> = {
      "1": [{ title: "Azul" }, { title: "Catan" }],
      "2": [{ title: "Root" }],
    };
    const web = fakeWeb(
      (url) => {
        if (url.pathname !== "/api/games") return undefined;
        const results = pages[url.searchParams.get("page") ?? ""];
        return results
          ? Response.json({ meta: { count: 3 }, results })
          : new Response("Invalid page", { status: 404 });
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan", "Root"]);
  });

  it("counts the items that a where condition leaves out in the total number of items", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      itemsPath: "results",
      namePath: "title",
      where: [{ path: "copies", greaterThan: 0 }],
      pagination: { param: "page", start: 1, totalItemsPath: "count" },
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      (url) => {
        if (url.pathname !== "/api/games") return undefined;
        return url.searchParams.get("page") === "1"
          ? Response.json({
              count: 2,
              results: [
                { title: "Azul", copies: 1 },
                { title: "Catan", copies: 0 },
              ],
            })
          : new Response("Invalid page", { status: 404 });
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("fails, and keeps the collection's games, when the total number of items is missing", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      itemsPath: "results",
      namePath: "title",
      pagination: { param: "page", start: 1, totalItemsPath: "count" },
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    await addGame("Catan", 13);
    const web = fakeWeb((url) => {
      if (url.pathname !== "/api/games") return undefined;
      return Response.json({
        results: url.searchParams.get("page") === "1" ? [{ title: "Catan" }] : [],
      });
    });

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining('"count"'),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("fails, and keeps the collection's games, when a page is empty before the total number of items", async () => {
    const collection = await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      itemsPath: "results",
      namePath: "title",
      pagination: { param: "page", start: 1, totalItemsPath: "count" },
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    await addGame("Catan", 13);
    const web = fakeWeb((url) => {
      if (url.pathname !== "/api/games") return undefined;
      return Response.json({
        count: 2,
        results: url.searchParams.get("page") === "1" ? [{ title: "Catan" }] : [],
      });
    });

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining("empty page"),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("removes the HTML encoding from names that are HTML text", async () => {
    await addCollection("library", "json_api", {
      url: "https://library.example/api/games",
      namePath: "title.rendered",
      nameFormat: "html",
    });
    await addGame("Dungeons & Dragons – Starter Set", 231367);
    const web = fakeWeb(
      jsonApi("https://library.example/api/games", [
        { title: { rendered: "Dungeons &#038; Dragons &#8211; Starter Set" } },
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Dungeons & Dragons – Starter Set"]);
  });
});

describe("importing a GraphQL API", () => {
  const apiUrl = "https://library.example/api/graphql.json";

  function graphqlApi(body: unknown): Route {
    return (url) => (url.href === apiUrl ? Response.json(body) : undefined);
  }

  it("reads every page by cursor, with the query and the headers of the config", async () => {
    const query = "query($cursor:String){games(after:$cursor){nodes{title bggId}}}";
    await addCollection("library", "graphql", {
      url: apiUrl,
      query,
      headers: { "X-Access-Token": "invented-public-token" },
      itemsPath: "data.games.nodes",
      namePath: "title",
      bggIdPath: "bggId",
      pageInfoPath: "data.games.pageInfo",
    });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    const web = fakeWeb(
      (url, init) => {
        if (url.href !== apiUrl || init.method !== "POST") return undefined;
        const headers = new Headers(init.headers);
        if (headers.get("x-access-token") !== "invented-public-token") return undefined;
        if (headers.get("content-type") !== "application/json") return undefined;
        const request = JSON.parse(String(init.body));
        if (request.query !== query) return undefined;
        if (request.variables?.cursor === null) {
          return Response.json({
            data: {
              games: {
                nodes: [{ title: "Azul" }, { title: "Catan: Base Game", bggId: "13" }],
                pageInfo: { hasNextPage: true, endCursor: "after-catan" },
              },
            },
          });
        }
        if (request.variables?.cursor === "after-catan") {
          return Response.json({
            data: {
              games: {
                nodes: [{ title: "Root" }],
                pageInfo: { hasNextPage: false, endCursor: "after-root" },
              },
            },
          });
        }
        return undefined;
      },
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Catan", "Root"]);
  });

  it("makes one request with no variables when the config has no page info path", async () => {
    await addCollection("library", "graphql", {
      url: apiUrl,
      query: "{games{nodes{title} pageInfo{hasNextPage endCursor}}}",
      itemsPath: "data.games.nodes",
      namePath: "title",
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      (url, init) => {
        if (url.href !== apiUrl || "variables" in JSON.parse(String(init.body))) return undefined;
        return Response.json({
          data: {
            games: {
              nodes: [{ title: "Azul" }],
              pageInfo: { hasNextPage: true, endCursor: "after-azul" },
            },
          },
        });
      },
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("leaves out an item whose text or array contains the text of a notContains condition", async () => {
    await addCollection("library", "graphql", {
      url: apiUrl,
      query: "{games{title flags}}",
      itemsPath: "data.games",
      namePath: "title",
      where: [{ path: "flags.value", notContains: "Missing" }],
    });
    await addGame("Azul", 230802);
    await addGame("Brass: Birmingham", 224517);
    await addGame("Catan", 13);
    await addGame("Root", 237182);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      graphqlApi({
        data: {
          games: [
            { title: "Azul", flags: { value: '["Label"]' } },
            { title: "Brass: Birmingham", flags: { value: '["Label","Missing"]' } },
            { title: "Catan", flags: { value: ["Missing"] } },
            { title: "Root", flags: null },
            { title: "Wingspan" },
          ],
        },
      }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("library")).toEqual(["Azul", "Root", "Wingspan"]);
  });

  it("fails, and keeps the collection's games, when a 200 response has errors and partial data", async () => {
    const collection = await addCollection("library", "graphql", {
      url: apiUrl,
      query: "{games{title}}",
      itemsPath: "data.games",
      namePath: "title",
    });
    const azul = await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(
      graphqlApi({
        data: { games: [{ title: "Azul" }, { title: "Catan" }] },
        errors: [{ message: "Throttled" }, { message: "", extensions: { code: "ACCESS_DENIED" } }],
      }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining("Throttled; ACCESS_DENIED"),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("fails, and keeps the collection's games, when the page info is missing", async () => {
    const collection = await addCollection("library", "graphql", {
      url: apiUrl,
      query: "query($cursor:String){games(after:$cursor){nodes{title}}}",
      itemsPath: "data.games.nodes",
      namePath: "title",
      pageInfoPath: "data.games.pageInfo",
    });
    const azul = await addGame("Azul", 230802);
    await addGame("Catan", 13);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(
      graphqlApi({ data: { games: { nodes: [{ title: "Azul" }, { title: "Catan" }] } } }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining('"data.games.pageInfo"'),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });

  it("fails, and keeps the collection's games, when the cursor does not change", async () => {
    const collection = await addCollection("library", "graphql", {
      url: apiUrl,
      query: "query($cursor:String){games(after:$cursor){nodes{title}}}",
      itemsPath: "data.games.nodes",
      namePath: "title",
      pageInfoPath: "data.games.pageInfo",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(
      graphqlApi({
        data: {
          games: {
            nodes: [{ title: "Azul" }],
            pageInfo: { hasNextPage: true, endCursor: "stuck" },
          },
        },
      }),
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining('"endCursor"'),
    });
    expect(await gamesIn("library")).toEqual(["Azul"]);
  });
});

describe("importing a Framer page", () => {
  const url = "https://venues.example/boardgames";

  // The array holds objects that refer to other elements by index, as Framer writes it.
  const handoverData = [
    { pageId: 1 },
    "boardgames",
    { title: 3, slug: 5, id: 7 },
    { type: 6, value: 4 },
    "Azul: Summer Pavilion",
    { type: 6, value: 6 },
    "azul-summer-pavilion-north",
    1,
    { title: 9, slug: 11, id: 7 },
    { type: 6, value: 10 },
    "Brass: Birmingham",
    { type: 6, value: 12 },
    "brass-birmingham-south",
  ];

  function framerPage(data: unknown): Route {
    return webPage(
      url,
      `<div>Board games</div>
       <script type="framer/handover" id="__framer__handoverData">${JSON.stringify(data)}</script>`,
    );
  }

  function venueConfig(slugEnding: string) {
    return { url, nameField: "title", where: [{ field: "slug", endsWith: slugEnding }] };
  }

  it("gives each collection only its own games, with their titles", async () => {
    await addCollection("north", "framer_page", venueConfig("-north"));
    await addCollection("south", "framer_page", venueConfig("-south"));
    await addGame("Azul: Summer Pavilion", 287954);
    await addGame("Brass: Birmingham", 224517);
    const web = fakeWeb(framerPage(handoverData), bggLogin, bggAddTag);

    const reports = await importWith(web);

    expect(reports).toMatchObject([
      { slug: "north", outcome: "imported", sourceGameCount: 1, unmatchedNames: [] },
      { slug: "south", outcome: "imported", sourceGameCount: 1, unmatchedNames: [] },
    ]);
    expect(await gamesIn("north")).toEqual(["Azul: Summer Pavilion"]);
    expect(await gamesIn("south")).toEqual(["Brass: Birmingham"]);
  });

  it("fails when the page has no handover data", async () => {
    await addCollection("north", "framer_page", venueConfig("-north"));
    const web = fakeWeb(webPage(url, "<div>Board games</div>"));

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: "The page has no Framer handover data.",
    });
  });

  it("fails when no record has the name field", async () => {
    await addCollection("north", "framer_page", { url, nameField: "renamed" });
    const web = fakeWeb(framerPage(handoverData));

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: 'No record in the Framer data has a text field "renamed".',
    });
  });

  it("fails when no record has the field of a condition", async () => {
    await addCollection("north", "framer_page", {
      url,
      nameField: "title",
      where: [{ field: "renamed", endsWith: "-north" }],
    });
    const web = fakeWeb(framerPage(handoverData));

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: 'No record in the Framer data has the field "renamed".',
    });
  });

  it("fails when no record meets the conditions", async () => {
    await addCollection("east", "framer_page", venueConfig("-east"));
    const web = fakeWeb(framerPage(handoverData));

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: "No record in the Framer data meets the conditions.",
    });
  });
});

describe("importing a list from a page script", () => {
  const url = "https://cafe.example/";

  function scriptFile(scriptUrl: string, code: string): Route {
    return (requestUrl) => (requestUrl.href === scriptUrl ? new Response(code) : undefined);
  }

  function pageWithScripts(...sources: string[]): Route {
    return webPage(url, sources.map((source) => `<script src="${source}"></script>`).join(""));
  }

  it("reads a list from a script, and decodes the escaped characters of its string", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    await addGame("Aeon's End", 191189);
    await addGame('The "Great" Game', 1);
    await addGame("Café Fatal", 2);
    await addGame("Orléans", 164928);
    await addGame("$25,000 Pyramid", 3);
    const web = fakeWeb(
      pageWithScripts("/static/framework.js", "/static/index-1a2b.js"),
      scriptFile(
        "https://cafe.example/static/framework.js",
        `var config=JSON.parse('{"theme":"dark"}'),text=JSON.parse("not JSON");`,
      ),
      // String.raw keeps each backslash, so this is the code as a bundler writes it.
      scriptFile(
        "https://cafe.example/static/index-1a2b.js",
        String.raw`var t=JSON.parse('[{"name":"Aeon\'s End"},{"name":"The \\"Great\\" Game"},{"name":"Caf\u00e9 Fatal"},{"name":"Orl\xe9ans"},{"name":"$25,000 Pyramid"}]');`,
      ),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", unmatchedNames: [] });
    expect(await gamesIn("cafe")).toEqual([
      "$25,000 Pyramid",
      "Aeon's End",
      "Café Fatal",
      "Orléans",
      'The "Great" Game',
    ]);
  });

  it("finds the list after the file name of the script changes", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);

    await importWith(
      fakeWeb(
        pageWithScripts("/static/index-1a2b.js"),
        scriptFile("https://cafe.example/static/index-1a2b.js", `JSON.parse('[{"name":"Azul"}]')`),
        bggLogin,
        bggAddTag,
      ),
    );
    const [report] = await importWith(
      fakeWeb(
        pageWithScripts("/static/index-9z8y.js"),
        scriptFile(
          "https://cafe.example/static/index-9z8y.js",
          `JSON.parse('[{"name":"Azul"},{"name":"Catan"}]')`,
        ),
        bggLogin,
        bggAddTag,
      ),
    );

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan"]);
  });

  it("applies the conditions, and uses the BGG ID when the item has one", async () => {
    await addCollection("cafe", "page_script", {
      url,
      namePath: "title",
      bggIdPath: "bgg",
      where: [{ path: "copies", greaterThan: 0 }],
    });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      pageWithScripts("/games.js"),
      scriptFile(
        "https://cafe.example/games.js",
        'JSON.parse(`[{"title":"Catan: Base Game","bgg":13,"copies":2},{"title":"Azul","price":"$40","copies":1},{"title":"Root","bgg":237182,"copies":0}]`)',
      ),
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan"]);
  });

  it("fails when no item meets the conditions", async () => {
    await addCollection("cafe", "page_script", {
      url,
      namePath: "name",
      where: [{ path: "copies", greaterThan: 0 }],
    });
    const web = fakeWeb(
      pageWithScripts("/games.js"),
      scriptFile("https://cafe.example/games.js", `JSON.parse('[{"name":"Azul","copies":0}]')`),
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: "No item in the list meets the conditions.",
    });
  });

  it("fails when no script has a list with names", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    const web = fakeWeb(
      pageWithScripts("/games.js"),
      scriptFile("https://cafe.example/games.js", `var games=[{name:"Azul"}];`),
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: 'No script of the page has a JSON list with names at "name".',
    });
  });

  it("fails when the scripts have two lists with names", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    const web = fakeWeb(
      pageWithScripts("/games.js", "/menu.js"),
      scriptFile("https://cafe.example/games.js", `JSON.parse('[{"name":"Azul"}]')`),
      scriptFile("https://cafe.example/menu.js", `JSON.parse('[{"name":"Flat White"}]')`),
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: 'The scripts of the page have 2 JSON lists with names at "name".',
    });
  });

  it("fails when a script of the page does not load", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    const web = fakeWeb(
      pageWithScripts("/games.js", "/missing.js"),
      scriptFile("https://cafe.example/games.js", `JSON.parse('[{"name":"Azul"}]')`),
      (requestUrl) =>
        requestUrl.pathname === "/missing.js" ? new Response("", { status: 404 }) : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("404") });
  });

  it("does not request a script from another origin", async () => {
    await addCollection("cafe", "page_script", { url, namePath: "name" });
    await addGame("Azul", 230802);
    const web = fakeWeb(
      pageWithScripts("https://tracker.example/analytics.js", "/games.js"),
      scriptFile("https://cafe.example/games.js", `JSON.parse('[{"name":"Azul"}]')`),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(web.requests.map((request) => request.url.hostname)).not.toContain("tracker.example");
  });
});

describe("importing a CSV file", () => {
  function csvFile(fileUrl: string, text: string): Route {
    return (url) => (url.href === fileUrl ? new Response(text) : undefined);
  }

  it("keeps the rows that pass every condition, and reads a BGG ID or a BGG link", async () => {
    await addCollection("pub", "csv", {
      url: "https://sheets.example/pub?output=csv",
      nameColumn: "Game",
      bggIdColumn: "URL",
      where: [{ column: "Hidden?", equals: "FALSE" }],
    });
    await addGame("Azul", 230802);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      csvFile(
        "https://sheets.example/pub?output=csv",
        [
          "Notes,Game,Hidden?,URL",
          '"Shelf A,\nback row",Catan,FALSE,https://boardgamegeek.com/boardgame/13/catan',
          ",Azul,FALSE,https://azul.example/rules",
          ",Wingspan,FALSE,266192",
          "missing,Brass: Birmingham,TRUE,https://boardgamegeek.com/boardgame/224517/brass",
        ].join("\n"),
      ),
      bggThings({ bggId: 13, name: "Catan" }),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 3 });
    expect(await gamesIn("pub")).toEqual(["Azul", "Catan", "Wingspan"]);
  });

  it("fails, and keeps the collection's games, when the CSV has no name column", async () => {
    const collection = await addCollection("pub", "csv", {
      url: "https://sheets.example/pub?output=csv",
      nameColumn: "Game",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(csvFile("https://sheets.example/pub?output=csv", "Title\nAzul\n"));

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining('"Game"') });
    expect(await gamesIn("pub")).toEqual(["Azul"]);
  });
});

describe("importing a PDF file", () => {
  const pdfUrl = "https://cafe.example/game-library.pdf";

  function pdfFile(pages: PdfText[][]): Route {
    return (url) => (url.href === pdfUrl ? new Response(buildPdf(pages)) : undefined);
  }

  const name = (text: string, x: number, y: number): PdfText => ({ text, x, y, fontSize: 10.44 });
  const heading = (text: string, y: number): PdfText => ({ text, x: 50, y, fontSize: 12 });

  it("joins the pieces of one name that touch on a line", async () => {
    await addCollection("cafe", "pdf", { url: pdfUrl });
    await addGame("Ticket to Ride", 9209);
    await addGame("Catan Junior", 1);
    const web = fakeWeb(
      pdfFile([
        [
          name("T", 50, 700),
          name("icket to Ride", 56.4, 700.1),
          name("Catan", 50, 680),
          name(" ", 77.9, 680),
          name("Junior", 83, 680.1),
        ],
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Catan Junior", "Ticket to Ride"]);
  });

  it("reads two columns on the same row as two names", async () => {
    await addCollection("cafe", "pdf", { url: pdfUrl });
    await addGame("Azul", 230802);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      pdfFile([[name("Azul", 50, 700), name("Wingspan", 300, 700)]]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Wingspan"]);
  });

  it("leaves out the lines outside the font size range", async () => {
    await addCollection("cafe", "pdf", { url: pdfUrl, fontSize: { min: 10, max: 11 } });
    await addGame("Azul", 230802);
    await addGame("Strategy Games", 1);
    const web = fakeWeb(
      pdfFile([[heading("Strategy Games", 720), name("Azul", 50, 700)]]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("cafe")).toEqual(["Azul"]);
  });

  it("reads every line as a name when the config has no font size range", async () => {
    await addCollection("cafe", "pdf", { url: pdfUrl });
    await addGame("Azul", 230802);
    await addGame("Strategy Games", 1);
    const web = fakeWeb(
      pdfFile([[heading("Strategy Games", 720), name("Azul", 50, 700)]]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Strategy Games"]);
  });

  it("reads the names on every page", async () => {
    await addCollection("cafe", "pdf", { url: pdfUrl });
    await addGame("Azul", 230802);
    await addGame("Wingspan", 266192);
    const web = fakeWeb(
      pdfFile([[name("Azul", 50, 700)], [name("Wingspan", 50, 700)]]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Wingspan"]);
  });
});

describe("importing a Notion database", () => {
  const viewUrl =
    "https://cafe.notion.site/ebd/27623f06b11e4d868d6827184cd38a2a?v=227524856b9f8060ab4b000c31bbf8a7";
  const viewId = "22752485-6b9f-8060-ab4b-000c31bbf8a7";
  const propertyFilter = {
    property: ";muV",
    filter: { operator: "relation_contains", value: { type: "exact", value: "games-page" } },
  };
  const queryFilter = {
    operator: "and",
    filters: [{ property: "c_ST", filter: { operator: "enum_is" } }],
  };

  function notionView(): Route {
    return (url, init) => {
      if (url.href !== "https://cafe.notion.site/api/v3/syncRecordValuesMain") return undefined;
      const requested = JSON.parse(String(init.body)).requests[0].pointer;
      if (requested.table !== "collection_view" || requested.id !== viewId) {
        return Response.json({ recordMap: {} });
      }
      return Response.json({
        recordMap: {
          collection_view: {
            [viewId]: {
              spaceId: "space-1",
              value: {
                value: {
                  id: viewId,
                  format: {
                    property_filters: [{ id: "f1", filter: propertyFilter }],
                    collection_pointer: { id: "collection-1", table: "collection" },
                  },
                  query2: { filter: queryFilter },
                },
              },
            },
          },
        },
      });
    };
  }

  type FakeRow = { id: string; title?: (string | string[][])[][]; alive?: boolean };

  /** Answers with the rows only when the request carries both filters of the view. */
  function notionRows(rows: FakeRow[], { hasMore = false } = {}): Route {
    return (url, init) => {
      if (url.href !== "https://cafe.notion.site/api/v3/queryCollection") return undefined;
      const body = JSON.parse(String(init.body));
      const hasViewFilters =
        body.collection.id === "collection-1" &&
        body.collection.spaceId === "space-1" &&
        JSON.stringify(body.loader.filter) ===
          JSON.stringify({ operator: "and", filters: [propertyFilter, queryFilter] });
      const visibleRows = hasViewFilters ? rows : [];
      return Response.json({
        result: {
          type: "reducer",
          reducerResults: {
            collection_group_results: {
              type: "results",
              blockIds: visibleRows.map((row) => row.id),
              hasMore,
            },
          },
        },
        recordMap: {
          block: Object.fromEntries(
            visibleRows.map(({ id, title, alive }) => [
              id,
              { value: { value: { id, alive, properties: title && { title } } } },
            ]),
          ),
        },
      });
    };
  }

  it("imports the titles of the rows that the view shows", async () => {
    await addCollection("cafe", "notion_database", { url: viewUrl });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    const web = fakeWeb(
      notionView(),
      notionRows([
        { id: "row-1", title: [["Azul"]] },
        { id: "row-2", title: [["Catan"]] },
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 2 });
    expect(await gamesIn("cafe")).toEqual(["Azul", "Catan"]);
  });

  it("joins the text segments of a title", async () => {
    await addCollection("cafe", "notion_database", { url: viewUrl });
    await addGame("Ticket to Ride", 9209);
    const web = fakeWeb(
      notionView(),
      notionRows([{ id: "row-1", title: [["Ticket "], ["to Ride", [["b"]]]] }]),
      bggLogin,
      bggAddTag,
    );

    await importWith(web);

    expect(await gamesIn("cafe")).toEqual(["Ticket to Ride"]);
  });

  it("leaves out deleted rows and rows without a title", async () => {
    await addCollection("cafe", "notion_database", { url: viewUrl });
    await addGame("Azul", 230802);
    await addGame("Catan", 13);
    const web = fakeWeb(
      notionView(),
      notionRows([
        { id: "row-1", title: [["Azul"]] },
        { id: "row-2", title: [["Catan"]], alive: false },
        { id: "row-3" },
      ]),
      bggLogin,
      bggAddTag,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "imported", sourceGameCount: 1 });
    expect(await gamesIn("cafe")).toEqual(["Azul"]);
  });

  it("fails when the link has no view ID", async () => {
    await addCollection("cafe", "notion_database", {
      url: "https://cafe.notion.site/27623f06b11e4d868d6827184cd38a2a",
    });
    const web = fakeWeb(notionView(), notionRows([{ id: "row-1", title: [["Azul"]] }]));

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("?v=") });
  });

  it("fails, and keeps the collection's games, when the view is not public", async () => {
    const collection = await addCollection("cafe", "notion_database", {
      url: "https://cafe.notion.site/27623f06b11e4d868d6827184cd38a2a?v=00000000000000000000000000000000",
    });
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values({ collectionId: collection.id, bggId: azul.bggId });
    const web = fakeWeb(notionView(), notionRows([]));

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("public") });
    expect(await gamesIn("cafe")).toEqual(["Azul"]);
  });

  it("fails when the response has more rows than it holds", async () => {
    await addCollection("cafe", "notion_database", { url: viewUrl });
    const web = fakeWeb(
      notionView(),
      notionRows([{ id: "row-1", title: [["Azul"]] }], { hasMore: true }),
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({
      outcome: "failed",
      reason: expect.stringContaining("more rows"),
    });
  });

  it("fails when Notion answers with an error", async () => {
    await addCollection("cafe", "notion_database", { url: viewUrl });
    const web = fakeWeb(notionView(), (url) =>
      url.pathname === "/api/v3/queryCollection"
        ? new Response("Forbidden", { status: 403 })
        : undefined,
    );

    const [report] = await importWith(web);

    expect(report).toMatchObject({ outcome: "failed", reason: expect.stringContaining("403") });
  });
});

describe("reporting a failed source", () => {
  it("leaves the API key out of the reason, because workflow logs are public", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    const web = fakeWeb((url) => {
      if (url.hostname !== "sheets.googleapis.com") return undefined;
      const response = new Response("The caller does not have permission", { status: 403 });
      Object.defineProperty(response, "url", { value: url.href });
      return response;
    });

    const [report] = await importWith(web);

    expect(report?.outcome).toBe("failed");
    expect(report?.reason).toContain("403");
    expect(report?.reason).not.toContain("test-key");
  });
});

describe("protecting collections from broken sources", () => {
  let nextBggId = 900_000;

  async function addCollectionWithGames(slug: string, pageUrl: string, gameCount: number) {
    const collection = await addCollection(slug, "web_page", {
      url: pageUrl,
      scraperRules: [{ element: "li" }],
    });
    for (let index = 1; index <= gameCount; index++) {
      const game = await addGame(`${slug} game ${index}`, nextBggId++);
      await db.insert(collectionGames).values({ collectionId: collection.id, bggId: game.bggId });
    }
  }

  it("skips a collection whose source lost more than half of its games", async () => {
    await addCollectionWithGames("broken", "https://example.com/broken", 3);
    const web = fakeWeb(webPage("https://example.com/broken", "<ul><li>broken game 1</li></ul>"));

    const [report] = await importWith(web);

    expect(report?.outcome).toBe("skipped");
    expect(await gamesIn("broken")).toHaveLength(3);
  });

  it("imports a collection whose source shrank, when forced", async () => {
    await addCollectionWithGames("broken", "https://example.com/broken", 3);
    const web = fakeWeb(webPage("https://example.com/broken", "<ul><li>broken game 1</li></ul>"));

    const [report] = await importWith(web, { force: true });

    expect(report?.outcome).toBe("imported");
    expect(await gamesIn("broken")).toEqual(["broken game 1"]);
  });

  it("imports the other collections when one source fails", async () => {
    await addCollection("a-down", "web_page", {
      url: "https://example.com/down",
      scraperRules: [{ element: "li" }],
    });
    await addCollection("b-up", "web_page", {
      url: "https://example.com/up",
      scraperRules: [{ element: "li" }],
    });
    await addGame("Catan", 13);
    const web = fakeWeb(
      (url) =>
        url.href === "https://example.com/down" ? new Response("", { status: 500 }) : undefined,
      webPage("https://example.com/up", "<ul><li>Catan</li></ul>"),
      bggLogin,
      bggAddTag,
    );

    const reports = await importWith(web);

    expect(reports.map((report) => [report.slug, report.outcome])).toEqual([
      ["a-down", "failed"],
      ["b-up", "imported"],
    ]);
    expect(await gamesIn("b-up")).toEqual(["Catan"]);
  });
});

describe("the last import date", () => {
  const EARLIER_IMPORT = new Date("2026-01-01T00:00:00Z");
  const sheetUrl = "https://docs.google.com/spreadsheets/d/sheet-1/edit";
  const catanSheet = googleSheet("sheet-1", [["Game"], ["Catan"]]);

  async function addImportedCollection() {
    await addCollection("gamescape", "google_sheet", { url: sheetUrl });
    await db.update(collections).set({ lastImportedAt: EARLIER_IMPORT });
    await addGame("Catan", 13);
  }

  async function lastImportedAt() {
    const [collection] = await db
      .select({ lastImportedAt: collections.lastImportedAt })
      .from(collections);
    return collection?.lastImportedAt;
  }

  it("is set by the first successful import", async () => {
    await addCollection("gamescape", "google_sheet", { url: sheetUrl });
    await addGame("Catan", 13);
    expect(await lastImportedAt()).toBeNull();

    await importWith(fakeWeb(catanSheet, bggLogin, bggAddTag));

    expect(await lastImportedAt()).toBeInstanceOf(Date);
  });

  it("advances when an import changes no games", async () => {
    await addImportedCollection();
    await importWith(fakeWeb(catanSheet, bggLogin, bggAddTag));
    await db.update(collections).set({ lastImportedAt: EARLIER_IMPORT });

    const [report] = await importWith(fakeWeb(catanSheet));

    expect(report).toMatchObject({ outcome: "imported", addedGameCount: 0, removedGameCount: 0 });
    expect((await lastImportedAt())?.getTime()).toBeGreaterThan(EARLIER_IMPORT.getTime());
  });

  it("advances when the BGG tag sync fails after the import", async () => {
    await addImportedCollection();

    const [report] = await importWith(fakeWeb(catanSheet, bggLoginBlocked));

    expect(report?.tags.failedTagCount).toBe(1);
    expect((await lastImportedAt())?.getTime()).toBeGreaterThan(EARLIER_IMPORT.getTime());
  });

  it("does not change when the importer skips an untrusted source", async () => {
    await addImportedCollection();

    const [report] = await importWith(fakeWeb(googleSheet("sheet-1", [["Game"]])));

    expect(report?.outcome).toBe("skipped");
    expect(await lastImportedAt()).toEqual(EARLIER_IMPORT);
  });

  it("does not change when the import fails", async () => {
    await addImportedCollection();

    const [report] = await importWith(fakeWeb(() => new Response("", { status: 404 })));

    expect(report?.outcome).toBe("failed");
    expect(await lastImportedAt()).toEqual(EARLIER_IMPORT);
  });

  it("does not change in a dry run", async () => {
    await addImportedCollection();

    const [report] = await importWith(fakeWeb(catanSheet), { dryRun: true });

    expect(report?.outcome).toBe("imported");
    expect(await lastImportedAt()).toEqual(EARLIER_IMPORT);
  });
});

describe("a dry run", () => {
  it("reports the changes, but saves nothing and changes no BGG tags", async () => {
    await addCollection("gamescape", "google_sheet", {
      url: "https://docs.google.com/spreadsheets/d/sheet-1/edit",
    });
    const web = fakeWeb(
      googleSheet("sheet-1", [["Game"], ["Wingspan"], ["Mystery Game"]]),
      bggSearch("Wingspan", 266192),
      bggSearch("Mystery Game", null),
      bggSearch("mystery game", null),
      bggThings({ bggId: 266192, name: "Wingspan" }),
    );

    const [report] = await importWith(web, { dryRun: true });

    expect(report).toMatchObject({
      outcome: "imported",
      addedGameCount: 1,
      newGameCount: 1,
      unmatchedNames: ["Mystery Game"],
    });
    expect(await db.select().from(games)).toEqual([]);
    expect(await db.select().from(unmatchedNames)).toEqual([]);
    expect(web.requests.some((request) => request.url.pathname.startsWith("/api/"))).toBe(false);
  });
});

describe("BGG tags", () => {
  it("logs in once when BGG refuses the login, and leaves every tag change pending", async () => {
    await addCollection("a-parlour", "bgg_collection", { username: "parlour-bgg" });
    await addCollection("b-cafe", "bgg_collection", { username: "cafe-bgg" });
    await addGame("Catan", 13);
    await addGame("Carcassonne", 822);
    const web = fakeWeb(
      bggCollection("parlour-bgg", [
        { bggId: 13, name: "Catan" },
        { bggId: 822, name: "Carcassonne" },
      ]),
      bggCollection("cafe-bgg", [{ bggId: 13, name: "Catan" }]),
      bggLoginBlocked,
    );

    const reports = await importWith(web);

    expect(reports.map((report) => [report.slug, report.outcome, report.tags])).toEqual([
      [
        "a-parlour",
        "imported",
        {
          addedTagCount: 0,
          removedTagCount: 0,
          failedTagCount: 2,
          firstTagFailure: expect.stringMatching(/^add to 13: BGG login failed: 403 Forbidden/),
          pendingTagCount: 2,
        },
      ],
      [
        "b-cafe",
        "imported",
        {
          addedTagCount: 0,
          removedTagCount: 0,
          failedTagCount: 1,
          firstTagFailure: expect.stringMatching(/^add to 13: BGG login failed: 403 Forbidden/),
          pendingTagCount: 1,
        },
      ],
    ]);
    expect(await gamesIn("a-parlour")).toEqual(["Carcassonne", "Catan"]);
    expect(web.requests.filter((request) => request.url.pathname === "/login/api/v1")).toHaveLength(
      1,
    );
    expect(tagRequests(web)).toEqual([]);
  });

  it("applies the tag changes that failed on a later sync, and then has nothing to do", async () => {
    const collection = await addCollection("parlour", "bgg_collection", {
      username: "parlour-bgg",
    });
    await addGame("Catan", 13);
    const azul = await addGame("Azul", 230802);
    await db
      .insert(collectionGames)
      .values({ collectionId: collection.id, bggId: azul.bggId, bggTaggedAt: new Date() });
    await importWith(
      fakeWeb(bggCollection("parlour-bgg", [{ bggId: 13, name: "Catan" }]), bggLoginBlocked),
    );

    const web = fakeWeb(bggLogin, bggAddTag, bggRemoveTag(230802, "Collection:-parlour", 55));
    const [report] = await syncBggTags(db, bggClientWith(web));

    expect(report).toEqual({
      slug: "parlour",
      addedTagCount: 1,
      removedTagCount: 1,
      failedTagCount: 0,
      pendingTagCount: 0,
    });
    expect(tagRequests(web)).toEqual([
      "add 13",
      "GET /api/tag?objecttype=thing&objectid=230802",
      "DELETE /api/pin/55",
    ]);

    const laterWeb = fakeWeb(bggLogin);
    const [laterReport] = await syncBggTags(db, bggClientWith(laterWeb));

    expect(laterReport).toMatchObject({ addedTagCount: 0, removedTagCount: 0, pendingTagCount: 0 });
    expect(laterWeb.requests).toEqual([]);
  });

  it("saves the import with no BGG login when tags are skipped, and reports them as pending", async () => {
    await addCollection("parlour", "bgg_collection", { username: "parlour-bgg" });
    await addGame("Catan", 13);
    await addGame("Carcassonne", 822);
    const web = fakeWeb(
      bggCollection("parlour-bgg", [
        { bggId: 13, name: "Catan" },
        { bggId: 822, name: "Carcassonne" },
      ]),
    );

    const [report] = await importWith(web, { skipTags: true });

    expect(report).toMatchObject({
      outcome: "imported",
      addedGameCount: 2,
      tags: { addedTagCount: 0, failedTagCount: 0, pendingTagCount: 2 },
    });
    expect(await gamesIn("parlour")).toEqual(["Carcassonne", "Catan"]);
    expect(web.requests.some((request) => request.url.pathname === "/login/api/v1")).toBe(false);
    expect(tagRequests(web)).toEqual([]);
  });

  it("adds the tag again, and removes nothing, when a game comes back before the removal syncs", async () => {
    const collection = await addCollection("parlour", "bgg_collection", {
      username: "parlour-bgg",
    });
    const catan = await addGame("Catan", 13);
    const azul = await addGame("Azul", 230802);
    await db.insert(collectionGames).values([
      { collectionId: collection.id, bggId: catan.bggId, bggTaggedAt: new Date() },
      { collectionId: collection.id, bggId: azul.bggId, bggTaggedAt: new Date() },
    ]);
    await importWith(fakeWeb(bggCollection("parlour-bgg", [{ bggId: 13, name: "Catan" }])), {
      skipTags: true,
    });
    await importWith(
      fakeWeb(
        bggCollection("parlour-bgg", [
          { bggId: 13, name: "Catan" },
          { bggId: 230802, name: "Azul" },
        ]),
      ),
      { skipTags: true },
    );

    const web = fakeWeb(bggLogin, bggAddTag);
    const [report] = await syncBggTags(db, bggClientWith(web));

    expect(report).toMatchObject({ addedTagCount: 1, removedTagCount: 0, pendingTagCount: 0 });
    expect(tagRequests(web)).toEqual(["add 230802"]);
  });

  it("syncs only the collections it is asked for", async () => {
    await addCollection("a-parlour", "bgg_collection", { username: "parlour-bgg" });
    await addCollection("b-cafe", "bgg_collection", { username: "cafe-bgg" });
    await addGame("Catan", 13);
    await importWith(
      fakeWeb(
        bggCollection("parlour-bgg", [{ bggId: 13, name: "Catan" }]),
        bggCollection("cafe-bgg", [{ bggId: 13, name: "Catan" }]),
      ),
      { skipTags: true },
    );

    const web = fakeWeb(bggLogin, bggAddTag);
    const reports = await syncBggTags(db, bggClientWith(web), { slugs: ["b-cafe"] });

    expect(reports.map((report) => [report.slug, report.addedTagCount])).toEqual([["b-cafe", 1]]);
    expect(tagRequests(web)).toEqual(["add 13"]);
  });
});
