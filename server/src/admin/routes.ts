import { Hono } from "hono";
import type { AccessTokenVerifier } from "../auth/access-token";
import { createAdminOnly } from "../auth/admin-only";
import { createSignedInOnly } from "../auth/signed-in-only";
import type { BggClient } from "../bgg/client";
import type { Database } from "../db/client";
import { createGamesRoutes } from "../games/routes";
import { createPlacesRoutes } from "../places/routes";
import { privateNoStore } from "../private-no-store";

export type AdminDependencies = {
  db: Database;
  bgg: BggClient;
  verifyAccessToken: AccessTokenVerifier;
  adminUserIds: ReadonlySet<string>;
};

// These routes have their own URLs, because a shared cache keeps the answers of the public routes
// for every user.
export function createAdminRoutes({ db, bgg, verifyAccessToken, adminUserIds }: AdminDependencies) {
  return (
    new Hono()
      // It also replaces the public cache header that the games and places routes set.
      .use(privateNoStore)
      .use(createSignedInOnly(verifyAccessToken))
      .use(createAdminOnly(adminUserIds))
      .route("/games", createGamesRoutes({ db, bgg, visibility: "all" }))
      .route("/places", createPlacesRoutes({ db, verifyAccessToken, visibility: "all" }))
  );
}
