import { eq, sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { createAccessTokenVerifierFromEnvironment } from "../auth/access-token-from-environment";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { bggAccounts, wantToPlayGames } from "../db/schema";
import { testDatabaseUrl } from "../test/database";
import { fakeWeb, noSleep } from "../test/fake-web";

const db = createDatabase(testDatabaseUrl());

const JWT_SECRET = "test-secret-with-at-least-32-characters";
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

const LONG_AGO = new Date("2026-01-01T00:00:00Z");

type BggAnswer = () => Response | Promise<Response>;

function list(bggIds: number[], totalItems = bggIds.length): BggAnswer {
  const items = bggIds
    .map((bggId) => `<item objecttype="thing" objectid="${bggId}"><name>Game</name></item>`)
    .join("");
  return () => new Response(`<items totalitems="${totalItems}">${items}</items>`);
}

const unknownUser: BggAnswer = () =>
  new Response("<errors><error><message>Invalid username specified</message></error></errors>");
const stillPreparing: BggAnswer = () => new Response("Accepted", { status: 202 });

/** What the fake BGG answers for each username. */
let bggAnswers: Record<string, BggAnswer>;

const web = fakeWeb((url) => {
  const answer = bggAnswers[url.searchParams.get("username") ?? ""];
  return answer?.() as Response | undefined;
});

const app = createApp({
  db,
  bgg: new BggClient({
    apiToken: "test-token",
    fetch: web.fetch,
    sleep: noSleep,
    minRequestGapMs: 0,
    maxRetries: 2,
  }),
  verifyAccessToken: createAccessTokenVerifierFromEnvironment({ SUPABASE_JWT_SECRET: JWT_SECRET }),
  adminUserIds: new Set(),
});

afterAll(async () => {
  await db.$client.end();
});

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE ${bggAccounts} CASCADE`);
  web.requests.length = 0;
  bggAnswers = { meeple: list([13, 822]), other: list([230802]) };
});

async function send(userId: string, method: string, path = "", body?: unknown) {
  const token = await new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setAudience("authenticated")
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(JWT_SECRET));
  return app.request(`/api/me/bgg-account${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const link = (userId: string, username: string) => send(userId, "PUT", "", { username });
const refresh = (userId: string) => send(userId, "POST", "/refresh");

async function accountOf(userId: string) {
  const response = await send(userId, "GET");
  expect(response.status).toBe(200);
  const { account } = (await response.json()) as {
    account: { username: string; syncedAt: string; gameCount: number } | null;
  };
  return account;
}

async function listOf(userId: string) {
  const rows = await db
    .select({ bggId: wantToPlayGames.bggId })
    .from(wantToPlayGames)
    .where(eq(wantToPlayGames.userId, userId))
    .orderBy(wantToPlayGames.bggId);
  return rows.map((row) => row.bggId);
}

/** Makes the last sync old enough for a refresh to ask BGG. */
async function makeOld(userId: string) {
  await db.update(bggAccounts).set({ syncedAt: LONG_AGO }).where(eq(bggAccounts.userId, userId));
}

describe("a request without a valid token", () => {
  it.each([
    ["GET", ""],
    ["PUT", ""],
    ["POST", "/refresh"],
    ["DELETE", ""],
  ])("gets 401 for %s %s, and does not ask BGG", async (method, path) => {
    const response = await app.request(`/api/me/bgg-account${path}`, { method });

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(web.requests).toEqual([]);
  });
});

describe("the account of a user", () => {
  it("is null before a link, and no cache keeps the answer", async () => {
    const response = await send(ALICE, "GET");

    expect(await response.json()).toEqual({ account: null });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
});

describe("a link", () => {
  it("saves the username and its Want to Play list", async () => {
    const before = Date.now();

    const response = await link(ALICE, "  meeple ");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const { account } = (await response.json()) as { account: { syncedAt: string } };
    expect(account).toMatchObject({ username: "meeple", gameCount: 2 });
    expect(Date.parse(account.syncedAt)).toBeGreaterThanOrEqual(before);
    expect(await accountOf(ALICE)).toEqual(account);
    expect(await listOf(ALICE)).toEqual([13, 822]);
    expect(web.requests).toHaveLength(1);
    expect(Object.fromEntries(web.requests[0]?.url.searchParams ?? [])).toEqual({
      username: "meeple",
      wanttoplay: "1",
      brief: "1",
    });
  });

  it("keeps one of each game that BGG lists twice", async () => {
    bggAnswers.meeple = list([13, 13, 822]);

    await link(ALICE, "meeple");

    expect(await accountOf(ALICE)).toMatchObject({ gameCount: 2 });
    expect(await listOf(ALICE)).toEqual([13, 822]);
  });

  it("saves a list that is larger than one insert batch", async () => {
    const bggIds = Array.from({ length: 2500 }, (_, index) => index + 1);
    bggAnswers.meeple = list(bggIds);

    await link(ALICE, "meeple");

    expect(await listOf(ALICE)).toEqual(bggIds);
  });

  it("saves an empty list", async () => {
    bggAnswers.meeple = list([]);

    const response = await link(ALICE, "meeple");

    expect(response.status).toBe(200);
    expect(await accountOf(ALICE)).toMatchObject({ username: "meeple", gameCount: 0 });
  });

  it("waits for BGG to prepare the list", async () => {
    let answers = 0;
    bggAnswers.meeple = () => (answers++ === 0 ? stillPreparing() : list([13])());

    const response = await link(ALICE, "meeple");

    expect(response.status).toBe(200);
    expect(await listOf(ALICE)).toEqual([13]);
  });

  it("replaces the earlier link and its list", async () => {
    await link(ALICE, "meeple");

    await link(ALICE, "other");

    expect(await accountOf(ALICE)).toMatchObject({ username: "other", gameCount: 1 });
    expect(await listOf(ALICE)).toEqual([230802]);
  });

  it.each([
    ["no username", {}],
    ["a username of spaces", { username: "   " }],
    ["a username of 65 characters", { username: "a".repeat(65) }],
    ["a username that is not text", { username: 5 }],
  ])("refuses %s", async (_case, body) => {
    const response = await send(ALICE, "PUT", "", body);

    expect(response.status).toBe(400);
    expect(web.requests).toEqual([]);
  });

  it.each([
    ["BGG has no such user", unknownUser, 404],
    ["BGG is still preparing the list", stillPreparing, 202],
    ["BGG sends fewer games than it counted", list([13], 2), 502],
    ["BGG sends no list", () => new Response("<html></html>"), 502],
    ["BGG is down", () => new Response("Down", { status: 503 }), 502],
    ["BGG refuses the request", () => new Response("secret-name", { status: 400 }), 502],
  ])("changes nothing when %s", async (_case, answer, status) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    await link(ALICE, "meeple");
    const linked = await accountOf(ALICE);
    bggAnswers["secret-name"] = answer;

    const response = await link(ALICE, "secret-name");

    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await accountOf(ALICE)).toEqual(linked);
    expect(await listOf(ALICE)).toEqual([13, 822]);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret-name");
  });

  it("says that the list is being prepared", async () => {
    bggAnswers.meeple = stillPreparing;

    const response = await link(ALICE, "meeple");

    expect(await response.json()).toEqual({ status: "preparing" });
    expect(await accountOf(ALICE)).toBeNull();
  });
});

describe("a refresh", () => {
  it("replaces the list with the one on BGG", async () => {
    await link(ALICE, "meeple");
    await makeOld(ALICE);
    bggAnswers.meeple = list([230802]);

    const response = await refresh(ALICE);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const { account } = (await response.json()) as { account: { syncedAt: string } };
    expect(account).toMatchObject({ username: "meeple", gameCount: 1 });
    expect(Date.parse(account.syncedAt)).toBeGreaterThan(LONG_AGO.getTime());
    expect(await listOf(ALICE)).toEqual([230802]);
  });

  it("does not ask BGG again less than a minute after the last sync", async () => {
    await link(ALICE, "meeple");
    const linked = await accountOf(ALICE);
    bggAnswers.meeple = list([230802]);
    web.requests.length = 0;

    const response = await refresh(ALICE);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ account: linked });
    expect(web.requests).toEqual([]);
    expect(await listOf(ALICE)).toEqual([13, 822]);
  });

  it("answers 404 without a linked account", async () => {
    const response = await refresh(ALICE);

    expect(response.status).toBe(404);
    expect(web.requests).toEqual([]);
  });

  it.each([
    ["BGG has no such user any more", unknownUser, 404],
    ["BGG is still preparing the list", stillPreparing, 202],
    ["BGG sends fewer games than it counted", list([13], 2), 502],
    ["BGG is down", () => new Response("Down", { status: 503 }), 502],
  ])("keeps the old list when %s", async (_case, answer, status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await link(ALICE, "meeple");
    await makeOld(ALICE);
    bggAnswers.meeple = answer;

    const response = await refresh(ALICE);

    expect(response.status).toBe(status);
    expect(await accountOf(ALICE)).toMatchObject({ syncedAt: LONG_AGO.toISOString() });
    expect(await listOf(ALICE)).toEqual([13, 822]);
  });

  it("does not undo an unlink that happens while BGG answers", async () => {
    await link(ALICE, "meeple");
    await makeOld(ALICE);
    bggAnswers.meeple = async () => {
      await send(ALICE, "DELETE");
      return list([230802])();
    };

    const response = await refresh(ALICE);

    expect(response.status).toBe(404);
    expect(await accountOf(ALICE)).toBeNull();
    expect(await listOf(ALICE)).toEqual([]);
  });

  it("does not replace the list of a username that was linked while BGG answers", async () => {
    await link(ALICE, "meeple");
    await makeOld(ALICE);
    bggAnswers.meeple = async () => {
      await link(ALICE, "other");
      return list([13])();
    };

    const response = await refresh(ALICE);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ account: { username: "other" } });
    expect(await listOf(ALICE)).toEqual([230802]);
  });
});

describe("an unlink", () => {
  it("removes the account and the list", async () => {
    await link(ALICE, "meeple");

    const response = await send(ALICE, "DELETE");

    expect(response.status).toBe(204);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await accountOf(ALICE)).toBeNull();
    expect(await listOf(ALICE)).toEqual([]);
  });

  it("answers 204 when nothing is linked", async () => {
    const response = await send(ALICE, "DELETE");

    expect(response.status).toBe(204);
  });
});

describe("two users", () => {
  it("each have their own account and list", async () => {
    await link(ALICE, "meeple");
    await link(BOB, "other");

    expect(await accountOf(ALICE)).toMatchObject({ username: "meeple", gameCount: 2 });
    expect(await accountOf(BOB)).toMatchObject({ username: "other", gameCount: 1 });
  });

  it("cannot change the data of each other", async () => {
    await link(ALICE, "meeple");

    const refreshed = await refresh(BOB);
    await send(BOB, "DELETE");

    expect(refreshed.status).toBe(404);
    expect(await accountOf(BOB)).toBeNull();
    expect(await listOf(ALICE)).toEqual([13, 822]);
  });
});
