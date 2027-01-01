import { createMiddleware } from "hono/factory";

// Each answer is for one user, so no cache must keep it, and this includes error answers.
export const privateNoStore = createMiddleware(async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
});
