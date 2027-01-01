import { createMiddleware } from "hono/factory";
import { isAdmin } from "./admin-user-ids";
import type { SignedInVariables } from "./signed-in-only";

/** Must run after the middleware of createSignedInOnly, which sets the user ID. */
export function createAdminOnly(adminUserIds: ReadonlySet<string>) {
  return createMiddleware<{ Variables: SignedInVariables }>(async (c, next) => {
    if (!isAdmin(adminUserIds, c.get("userId"))) {
      return c.json({ error: "Only an admin can see this." as const }, 403);
    }
    await next();
  });
}
