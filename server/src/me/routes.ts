import { Hono } from "hono";
import type { AccessTokenVerifier } from "../auth/access-token";
import { isAdmin } from "../auth/admin-user-ids";
import { createSignedInOnly } from "../auth/signed-in-only";
import { privateNoStore } from "../private-no-store";

export type MeDependencies = {
  verifyAccessToken: AccessTokenVerifier;
  adminUserIds: ReadonlySet<string>;
};

export function createMeRoutes({ verifyAccessToken, adminUserIds }: MeDependencies) {
  // The middleware is on the route, because .use() would also cover the other /me routes.
  return new Hono().get("/", privateNoStore, createSignedInOnly(verifyAccessToken), (c) =>
    c.json({ isAdmin: isAdmin(adminUserIds, c.get("userId")) }, 200),
  );
}
