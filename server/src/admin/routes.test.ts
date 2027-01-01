import { sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { createAccessTokenVerifierFromEnvironment } from "../auth/access-token-from-environment";
import { parseAdminUserIds } from "../auth/admin-user-ids";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { collectionGames, collections, families, games } from "../db/schema";
import { testDatabaseUrl } from "../test/database";

const db = createDatabase(testDatabaseUrl());

const JWT_SECRET = "test-secret-with-at-least-32-characters";
const ADMIN = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const ALICE = "11111111-1111-4111-8111-111111111111";

const CATAN = 13;
const CATAN_JUNIOR = 2807;

const PRIVATE_NO_STORE = "private, no-store";

/** A BGG that knows Catan and Catan Junior, or one that does not answer. */
function fakeBgg(options: { down?: boolean } = {}) {
  const fakeFetch = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (options.down) return new Response("Service Unavailable", { status: 503 });
    if (url.pathname === "/xmlapi2/search") {
      return new Response(`<items total="2">
        <item type="boardgame" id="${CATAN}"><name type="primary" value="Catan"/></item>
        <item type="boardgame" id="${CATAN_JUNIOR}"><name type="primary" value="Catan Junior"/></item>
      </items>`);
    }
    return new Response("<items></items>");
  };
  return new BggClient({
    apiToken: "test-token",
    fetch: fakeFetch as typeof fetch,
    sleep: async () => {},
    minRequestGapMs: 0,
    maxRetries: 0,
  });
}

function appWith(
  options: { adminUserIds?: ReadonlySet<string>; bgg?: BggClient } = {},
): ReturnType<typeof createApp> {
  return createApp({
    db,
    bgg: options.bgg ?? fakeBgg(),
    verifyAccessToken: createAccessTokenVerifierFromEnvironment({
      SUPABASE_JWT_SECRET: JWT_SECRET,
    }),
    adminUserIds: options.adminUserIds ?? new Set([ADMIN]),
  });
}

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

afterEach(() => {
  vi.restoreAllMocks();
});

// KublaCon (public) and Secret Shelf (private) own Catan. Only Secret Shelf owns Catan Junior.
beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE ${collectionGames}, ${collections}, ${games}, ${families} RESTART IDENTITY CASCADE`,
  );
  const [kublacon, secretShelf] = await db
    .insert(collections)
    .values([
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
    ])
    .returning();
  if (!kublacon || !secretShelf) throw new Error("Could not add the collections.");
  await db.insert(games).values([
    { bggId: CATAN, name: "Catan" },
    { bggId: CATAN_JUNIOR, name: "Catan Junior" },
  ]);
  await db.insert(collectionGames).values([
    { collectionId: kublacon.id, bggId: CATAN },
    { collectionId: secretShelf.id, bggId: CATAN },
    { collectionId: secretShelf.id, bggId: CATAN_JUNIOR },
  ]);
});

const adminPaths = ["/api/admin/games?q=catan", "/api/admin/games/13", "/api/admin/places"];

describe("the admin routes", () => {
  it.each(adminPaths)("refuse %s with no token", async (path) => {
    const response = await appWith().request(path);

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.text()).not.toContain("secret-shelf");
  });

  it.each(adminPaths)("refuse %s for a user who is not an admin", async (path) => {
    const response = await appWith().request(path, await asUser(ALICE));

    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.text()).not.toContain("secret-shelf");
  });

  it.each(adminPaths)("refuse %s for everybody when there is no admin", async (path) => {
    const app = appWith({ adminUserIds: parseAdminUserIds(undefined) });

    const response = await app.request(path, await asUser(ADMIN));

    expect(response.status).toBe(403);
  });

  it.each(adminPaths)("let no cache keep the answer to %s", async (path) => {
    const response = await appWith().request(path, await asUser(ADMIN));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });

  it.each([
    ["/api/admin/games", 400],
    ["/api/admin/games/not-a-number", 404],
    ["/api/admin/games/999999", 404],
  ])("let no cache keep the error answer to %s", async (path, status) => {
    const response = await appWith().request(path, await asUser(ADMIN));

    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });

  it.each(["/api/admin/games?q=catan", "/api/admin/games/999999"])(
    "let no cache keep the answer to %s when BGG is not available",
    async (path) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const app = appWith({ bgg: fakeBgg({ down: true }) });

      const response = await app.request(path, await asUser(ADMIN));

      expect(response.status).toBe(502);
      expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    },
  );

  it("count private collections in the search", async () => {
    const response = await appWith().request("/api/admin/games?q=catan", await asUser(ADMIN));

    expect(await response.json()).toMatchObject({
      results: [
        { bggId: CATAN, placeCount: 2 },
        { bggId: CATAN_JUNIOR, placeCount: 1 },
      ],
    });
  });

  it("keep games that only a private collection owns when available is set", async () => {
    const response = await appWith().request(
      "/api/admin/games?q=catan&available=true",
      await asUser(ADMIN),
    );

    expect(await response.json()).toMatchObject({
      total: 2,
      results: [{ bggId: CATAN }, { bggId: CATAN_JUNIOR }],
    });
  });

  it("list the private collections that own a game", async () => {
    const response = await appWith().request("/api/admin/games/13", await asUser(ADMIN));

    expect(await response.json()).toMatchObject({
      collections: [
        { slug: "kublacon", isPrivate: false },
        { slug: "secret-shelf", isPrivate: true },
      ],
    });
  });

  it("list private collections with the places", async () => {
    const response = await appWith().request("/api/admin/places", await asUser(ADMIN));

    expect(await response.json()).toMatchObject({
      collections: [
        { slug: "kublacon", isPrivate: false },
        { slug: "secret-shelf", isPrivate: true },
      ],
    });
  });
});

describe("the public routes with the token of an admin", () => {
  it.each(["/api/games/13", "/api/places"])(
    "leave out private collections from %s, and let a shared cache keep the answer",
    async (path) => {
      // Stored details, so that the game page needs no BGG answer to be cacheable.
      await db.update(games).set({ detailsSyncedAt: new Date() });

      const response = await appWith().request(path, await asUser(ADMIN));

      expect(response.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=3600");
      expect(await response.json()).toMatchObject({
        collections: [{ slug: "kublacon", isPrivate: false }],
      });
    },
  );

  it("do not count private collections in the search", async () => {
    const response = await appWith().request(
      "/api/games?q=catan&available=true",
      await asUser(ADMIN),
    );

    expect(response.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=3600");
    expect(await response.json()).toMatchObject({
      total: 1,
      results: [{ bggId: CATAN, placeCount: 1 }],
    });
  });
});

describe("GET /api/me", () => {
  it("says that an admin is an admin", async () => {
    const response = await appWith().request("/api/me", await asUser(ADMIN));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.json()).toEqual({ isAdmin: true });
  });

  it("says that another user is not an admin", async () => {
    const response = await appWith().request("/api/me", await asUser(ALICE));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
    expect(await response.json()).toEqual({ isAdmin: false });
  });

  it("finds an admin whose token has the user ID in capital letters", async () => {
    const response = await appWith().request("/api/me", await asUser(ADMIN.toUpperCase()));

    expect(await response.json()).toEqual({ isAdmin: true });
  });

  it("refuses a request with no token", async () => {
    const response = await appWith().request("/api/me");

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
  });
});

describe("the list of admin user IDs", () => {
  it("takes several IDs, with spaces and capital letters", () => {
    expect(parseAdminUserIds(` ${ADMIN.toUpperCase()} ,${ALICE},, `)).toEqual(
      new Set([ADMIN, ALICE]),
    );
  });

  it.each([undefined, "", " , "])("has no admin for %j", (list) => {
    expect(parseAdminUserIds(list)).toEqual(new Set());
  });
});
