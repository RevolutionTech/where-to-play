import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { createAdminRoutes } from "./admin/routes";
import type { AccessTokenVerifier } from "./auth/access-token";
import type { BggClient } from "./bgg/client";
import { createBggAccountRoutes } from "./bgg-account/routes";
import type { Database } from "./db/client";
import { createFavoritesRoutes } from "./favorites/routes";
import { createGamesRoutes } from "./games/routes";
import { createMeRoutes } from "./me/routes";
import { createPlacesRoutes } from "./places/routes";

export type AppDependencies = {
  db: Database;
  bgg: BggClient;
  verifyAccessToken: AccessTokenVerifier;
  /** Lowercase user IDs. Admins also see the private collections. */
  adminUserIds: ReadonlySet<string>;
};

// Keep this module free of Node-only APIs so the same app can run on serverless runtimes.
export function createApp({ db, bgg, verifyAccessToken, adminUserIds }: AppDependencies) {
  return new Hono()
    .basePath("/api")
    .get("/health", async (c) => {
      try {
        await db.execute(sql`select 1`);
        return c.json({ status: "ok" as const, database: "ok" as const }, 200);
      } catch {
        return c.json({ status: "error" as const, database: "unreachable" as const }, 503);
      }
    })
    .route("/games", createGamesRoutes({ db, bgg, visibility: "public" }))
    .route("/places", createPlacesRoutes({ db, verifyAccessToken, visibility: "public" }))
    .route("/me", createMeRoutes({ verifyAccessToken, adminUserIds }))
    .route("/me/bgg-account", createBggAccountRoutes({ db, bgg, verifyAccessToken }))
    .route("/me/favorites", createFavoritesRoutes({ db, verifyAccessToken, adminUserIds }))
    .route("/admin", createAdminRoutes({ db, bgg, verifyAccessToken, adminUserIds }));
}

export type AppType = ReturnType<typeof createApp>;
