import { eq, sql } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { createAccessTokenVerifierFromEnvironment } from "../auth/access-token-from-environment";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { collections, families, favoriteCollections } from "../db/schema";
import { testDatabaseUrl } from "../test/database";

const db = createDatabase(testDatabaseUrl());
const bgg = new BggClient({ apiToken: "test-token" });

const JWT_SECRET = "test-secret-with-at-least-32-characters";
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const ADMIN = "abcdefab-cdef-4abc-8def-abcdefabcdef";

const STEAM = 77349;
const BOARD_GAME_ARENA = 70360;
const ANIMALS_SHEEP = 4000;

const app = createApp({
  db,
  bgg,
  verifyAccessToken: createAccessTokenVerifierFromEnvironment({ SUPABASE_JWT_SECRET: JWT_SECRET }),
  adminUserIds: new Set([ADMIN]),
});

afterAll(async () => {
  await db.$client.end();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE ${collections}, ${families} RESTART IDENTITY CASCADE`);
  await db.insert(families).values([
    { id: STEAM, name: "Digital Implementations: Steam" },
    { id: BOARD_GAME_ARENA, name: "Digital Implementations: Board Game Arena" },
    { id: ANIMALS_SHEEP, name: "Animals: Sheep" },
  ]);
  await addCollection("kublacon");
  await addCollection("the-game-parlour");
  await addCollection("secret-shelf", { isPrivate: true });
});

async function addCollection(slug: string, options: { isPrivate?: boolean } = {}) {
  await db.insert(collections).values({
    slug,
    name: slug,
    kind: "cafe",
    isPrivate: options.isPrivate ?? false,
    sourceKind: "bgg_collection",
    sourceConfig: { username: slug },
  });
}

type TokenClaims = {
  sub?: string;
  role?: string;
  audience?: string;
  expiresIn?: string;
  secret?: string;
};

function accessToken(claims: TokenClaims = {}) {
  return new SignJWT({ role: claims.role ?? "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub ?? ALICE)
    .setAudience(claims.audience ?? "authenticated")
    .setExpirationTime(claims.expiresIn ?? "1h")
    .sign(new TextEncoder().encode(claims.secret ?? JWT_SECRET));
}

async function request(userId: string, method: string, path = "") {
  const token = await accessToken({ sub: userId });
  return app.request(`/api/me/favorites${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function favoritesOf(userId: string) {
  const response = await request(userId, "GET");
  expect(response.status).toBe(200);
  return response.json();
}

const noFavorites = { collectionSlugs: [], digitalPlatformIds: [] };

describe("the access token", () => {
  async function statusFor(token: string) {
    const response = await app.request("/api/me/favorites", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.status;
  }

  it("accepts a valid token", async () => {
    expect(await statusFor(await accessToken())).toBe(200);
  });

  it("refuses a request with no token", async () => {
    const response = await app.request("/api/me/favorites");

    expect(response.status).toBe(401);
  });

  it("refuses a token that another key signed", async () => {
    const token = await accessToken({ secret: "another-secret-with-at-least-32-characters" });

    expect(await statusFor(token)).toBe(401);
  });

  it("refuses an expired token", async () => {
    expect(await statusFor(await accessToken({ expiresIn: "-1m" }))).toBe(401);
  });

  it("refuses a token with the anon role", async () => {
    expect(await statusFor(await accessToken({ role: "anon" }))).toBe(401);
  });

  it("refuses a token for another audience", async () => {
    expect(await statusFor(await accessToken({ audience: "anon" }))).toBe(401);
  });

  it("refuses a token whose subject is not a user ID", async () => {
    expect(await statusFor(await accessToken({ sub: "alice" }))).toBe(401);
  });
});

describe("a token from hosted Supabase", () => {
  const supabaseUrl = "http://supabase.test";

  async function hostedSetup(serveKeys: "keys" | "network error" | "server error") {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const publicJwk = { ...(await exportJWK(publicKey)), kid: "key-1", alg: "ES256" };
    vi.stubGlobal("fetch", async (url: string) => {
      if (serveKeys === "network error") throw new TypeError("fetch failed");
      if (serveKeys === "server error") return new Response("Down", { status: 500 });
      expect(String(url)).toBe(`${supabaseUrl}/auth/v1/.well-known/jwks.json`);
      return Response.json({ keys: [publicJwk] });
    });
    const hostedApp = createApp({
      db,
      bgg,
      verifyAccessToken: createAccessTokenVerifierFromEnvironment({ SUPABASE_URL: supabaseUrl }),
      adminUserIds: new Set(),
    });

    return async (issuer: string, keyId = "key-1") => {
      const token = await new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: keyId })
        .setSubject(ALICE)
        .setAudience("authenticated")
        .setIssuer(issuer)
        .setExpirationTime("1h")
        .sign(privateKey);
      return hostedApp.request("/api/me/favorites", {
        headers: { Authorization: `Bearer ${token}` },
      });
    };
  }

  it("accepts a token that the project signed", async () => {
    const send = await hostedSetup("keys");

    const response = await send(`${supabaseUrl}/auth/v1`);

    expect(response.status).toBe(200);
  });

  it("refuses a token from another issuer", async () => {
    const send = await hostedSetup("keys");

    const response = await send("http://other.test/auth/v1");

    expect(response.status).toBe(401);
  });

  it("refuses a token whose key the project does not publish", async () => {
    const send = await hostedSetup("keys");

    const response = await send(`${supabaseUrl}/auth/v1`, "unknown-key");

    expect(response.status).toBe(401);
  });

  it.each(["network error", "server error"] as const)(
    "answers 503 when the public keys do not load because of a %s",
    async (failure) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const send = await hostedSetup(failure);

      const response = await send(`${supabaseUrl}/auth/v1`);

      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    },
  );
});

describe("the sign-in settings", () => {
  it("serves the other routes and refuses favorites when there are no settings", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const unconfiguredApp = createApp({
      db,
      bgg,
      verifyAccessToken: createAccessTokenVerifierFromEnvironment({}),
      adminUserIds: new Set(),
    });

    const health = await unconfiguredApp.request("/api/health");
    const favorites = await unconfiguredApp.request("/api/me/favorites", {
      headers: { Authorization: `Bearer ${await accessToken()}` },
    });

    expect(health.status).toBe(200);
    expect(favorites.status).toBe(401);
    expect(console.warn).toHaveBeenCalled();
  });

  it("refuses to start with a JWT secret on a Vercel production deployment", () => {
    expect(() =>
      createAccessTokenVerifierFromEnvironment({
        SUPABASE_JWT_SECRET: JWT_SECRET,
        VERCEL_ENV: "production",
      }),
    ).toThrow("SUPABASE_JWT_SECRET");
  });

  it("refuses to start with a JWT secret when NODE_ENV is production", () => {
    expect(() =>
      createAccessTokenVerifierFromEnvironment({
        SUPABASE_JWT_SECRET: JWT_SECRET,
        NODE_ENV: "production",
      }),
    ).toThrow("SUPABASE_JWT_SECRET");
  });
});

describe("/api/me/favorites", () => {
  it("saves a favorite collection and a favorite digital platform", async () => {
    const collection = await request(ALICE, "PUT", "/collections/kublacon");
    const platform = await request(ALICE, "PUT", `/digital-platforms/${STEAM}`);

    expect(collection.status).toBe(204);
    expect(platform.status).toBe(204);
    expect(await favoritesOf(ALICE)).toEqual({
      collectionSlugs: ["kublacon"],
      digitalPlatformIds: [STEAM],
    });
  });

  it("answers the same when a favorite is added or removed twice", async () => {
    for (const path of ["/collections/kublacon", `/digital-platforms/${STEAM}`]) {
      expect((await request(ALICE, "PUT", path)).status).toBe(204);
      expect((await request(ALICE, "PUT", path)).status).toBe(204);
      expect((await request(ALICE, "DELETE", path)).status).toBe(204);
      expect((await request(ALICE, "DELETE", path)).status).toBe(204);
    }

    expect(await favoritesOf(ALICE)).toEqual(noFavorites);
  });

  it("keeps the favorites of one user away from another user", async () => {
    await request(ALICE, "PUT", "/collections/kublacon");
    await request(ALICE, "PUT", `/digital-platforms/${STEAM}`);

    expect(await favoritesOf(BOB)).toEqual(noFavorites);
    await request(BOB, "DELETE", "/collections/kublacon");
    await request(BOB, "DELETE", `/digital-platforms/${STEAM}`);

    expect(await favoritesOf(ALICE)).toEqual({
      collectionSlugs: ["kublacon"],
      digitalPlatformIds: [STEAM],
    });
  });

  it("answers a private collection the same as an unknown one", async () => {
    const privateCollection = await request(ALICE, "PUT", "/collections/secret-shelf");
    const unknownCollection = await request(ALICE, "PUT", "/collections/no-such-place");

    expect(privateCollection.status).toBe(404);
    expect(unknownCollection.status).toBe(404);
    expect(await privateCollection.text()).toBe(await unknownCollection.text());
    expect(await db.select().from(favoriteCollections)).toEqual([]);
  });

  it("lets an admin add, list, and remove a private favorite", async () => {
    const added = await request(ADMIN, "PUT", "/collections/secret-shelf");

    expect(added.status).toBe(204);
    expect(await favoritesOf(ADMIN)).toEqual({
      collectionSlugs: ["secret-shelf"],
      digitalPlatformIds: [],
    });
    expect((await request(ADMIN, "DELETE", "/collections/secret-shelf")).status).toBe(204);
    expect(await favoritesOf(ADMIN)).toEqual(noFavorites);
  });

  it("does not list a private favorite for a user who is not an admin", async () => {
    await request(ALICE, "PUT", "/collections/kublacon");
    await db.update(collections).set({ isPrivate: true }).where(eq(collections.slug, "kublacon"));
    await request(ADMIN, "PUT", "/collections/kublacon");

    expect(await favoritesOf(ALICE)).toEqual(noFavorites);
    expect(await favoritesOf(ADMIN)).toEqual({
      collectionSlugs: ["kublacon"],
      digitalPlatformIds: [],
    });
  });

  it("does not list a collection that became private", async () => {
    await request(ALICE, "PUT", "/collections/kublacon");

    await db.update(collections).set({ isPrivate: true }).where(eq(collections.slug, "kublacon"));

    expect(await favoritesOf(ALICE)).toEqual(noFavorites);
  });

  it("removes the favorite of a collection that became private", async () => {
    await request(ALICE, "PUT", "/collections/kublacon");
    await db.update(collections).set({ isPrivate: true }).where(eq(collections.slug, "kublacon"));

    const response = await request(ALICE, "DELETE", "/collections/kublacon");

    expect(response.status).toBe(204);
    await db.update(collections).set({ isPrivate: false }).where(eq(collections.slug, "kublacon"));
    expect(await favoritesOf(ALICE)).toEqual(noFavorites);
  });

  it.each([
    ["a family that is not a digital platform", ANIMALS_SHEEP],
    ["an unknown family", 12345],
    ["a number that is too large", 99999999999],
    ["a word", "steam"],
  ])("refuses %s as a digital platform", async (_description, familyId) => {
    const response = await request(ALICE, "PUT", `/digital-platforms/${familyId}`);

    expect(response.status).toBe(404);
  });

  it("drops the favorites of a collection that is deleted", async () => {
    await request(ALICE, "PUT", "/collections/kublacon");
    await request(ALICE, "PUT", "/collections/the-game-parlour");

    await db.delete(collections).where(eq(collections.slug, "kublacon"));

    expect(await favoritesOf(ALICE)).toEqual({
      collectionSlugs: ["the-game-parlour"],
      digitalPlatformIds: [],
    });
  });

  it.each([
    ["GET", "", 200],
    ["PUT", "/collections/kublacon", 204],
    ["PUT", "/collections/no-such-place", 404],
    ["DELETE", `/digital-platforms/${STEAM}`, 204],
  ])("lets no cache keep the answer to %s %s", async (method, path, status) => {
    const response = await request(ALICE, method, path);

    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("lets no cache keep a 401 answer", async () => {
    const response = await app.request("/api/me/favorites");

    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
