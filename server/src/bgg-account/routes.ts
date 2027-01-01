import { Hono } from "hono";
import { validator } from "hono/validator";
import type { AccessTokenVerifier } from "../auth/access-token";
import { createSignedInOnly } from "../auth/signed-in-only";
import { type BggClient, BggNotReadyError, BggUserNotFoundError } from "../bgg/client";
import type { Database } from "../db/client";
import { privateNoStore } from "../private-no-store";
import { findBggAccount, linkBggAccount, unlinkBggAccount, updateWantToPlayList } from "./accounts";

export type BggAccountDependencies = {
  db: Database;
  bgg: BggClient;
  verifyAccessToken: AccessTokenVerifier;
};

const MAX_USERNAME_LENGTH = 64;

/** A refresh sooner than this after the last one does not ask BGG. */
const MIN_REFRESH_INTERVAL_MS = 60_000;

const userNotFound = { error: "BoardGameGeek has no user with this username." as const };
const notLinked = { error: "No BoardGameGeek account is linked." as const };
const preparing = { status: "preparing" as const };
const bggUnavailable = { error: "BoardGameGeek is not available. Try again later." as const };

const usernameValidator = validator("json", (body, c) => {
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  if (username === "" || username.length > MAX_USERNAME_LENGTH) {
    return c.json({ error: "Give a BoardGameGeek username of 1 to 64 characters." as const }, 400);
  }
  // Hono derives the type of the client's request body from this type.
  return { username } as { username: string };
});

export function createBggAccountRoutes({ db, bgg, verifyAccessToken }: BggAccountDependencies) {
  // No transaction is open during this request, because BGG can be slow.
  const readList = async (username: string) => {
    try {
      return { status: "ready" as const, bggIds: await bgg.fetchWantToPlayBggIds(username) };
    } catch (error) {
      if (error instanceof BggUserNotFoundError) return { status: "userNotFound" as const };
      if (error instanceof BggNotReadyError) return { status: "preparing" as const };
      console.error(
        "BGG Want to Play request failed:",
        error instanceof Error ? error.message : error,
      );
      return { status: "failed" as const };
    }
  };

  return new Hono()
    .use(privateNoStore)
    .use(createSignedInOnly(verifyAccessToken))
    .get("/", async (c) => c.json({ account: await findBggAccount(db, c.get("userId")) }, 200))
    .put("/", usernameValidator, async (c) => {
      const userId = c.get("userId");
      const { username } = c.req.valid("json");
      const list = await readList(username);
      if (list.status === "userNotFound") return c.json(userNotFound, 404);
      if (list.status === "preparing") return c.json(preparing, 202);
      if (list.status === "failed") return c.json(bggUnavailable, 502);

      await linkBggAccount(db, userId, username, list.bggIds);
      return c.json({ account: await findBggAccount(db, userId) }, 200);
    })
    .post("/refresh", async (c) => {
      const userId = c.get("userId");
      const account = await findBggAccount(db, userId);
      if (!account) return c.json(notLinked, 404);
      if (Date.now() - Date.parse(account.syncedAt) < MIN_REFRESH_INTERVAL_MS) {
        return c.json({ account }, 200);
      }

      const list = await readList(account.username);
      if (list.status === "userNotFound") return c.json(userNotFound, 404);
      if (list.status === "preparing") return c.json(preparing, 202);
      if (list.status === "failed") return c.json(bggUnavailable, 502);

      await updateWantToPlayList(db, userId, account.username, list.bggIds);
      const currentAccount = await findBggAccount(db, userId);
      if (!currentAccount) return c.json(notLinked, 404);
      return c.json({ account: currentAccount }, 200);
    })
    .delete("/", async (c) => {
      await unlinkBggAccount(db, c.get("userId"));
      return c.body(null, 204);
    });
}
