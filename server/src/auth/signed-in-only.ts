import { createMiddleware } from "hono/factory";
import type { AccessTokenVerifier } from "./access-token";

export type SignedInVariables = { userId: string };

export function createSignedInOnly(verifyAccessToken: AccessTokenVerifier) {
  return createMiddleware<{ Variables: SignedInVariables }>(async (c, next) => {
    const [scheme, accessToken] = (c.req.header("Authorization") ?? "").split(" ");

    let userId: string | null = null;
    if (scheme === "Bearer" && accessToken) {
      try {
        userId = await verifyAccessToken(accessToken);
      } catch (error) {
        console.error("Access token check failed:", error);
        return c.json({ error: "Sign-in is not available. Try again later." as const }, 503);
      }
    }
    if (!userId) return c.json({ error: "Sign in to continue." as const }, 401);

    c.set("userId", userId);
    await next();
  });
}
