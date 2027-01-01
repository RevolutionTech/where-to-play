import { createHmac, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { adminUserId, jwtSecret, supabaseUrl } from "./environment";

const base64Url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Opens later pages as a new signed-in user, with no favorites. */
export async function signIn(page: Page) {
  await signInAs(page, randomUUID());
}

/** Opens later pages as the signed-in admin. All tests share this user and its favorites. */
export async function signInAsAdmin(page: Page) {
  await signInAs(page, adminUserId);
}

async function signInAs(page: Page, userId: string) {
  const email = "e2e@example.com";
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;

  const unsigned = `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url({
    sub: userId,
    email,
    aud: "authenticated",
    role: "authenticated",
    exp: expiresAt,
  })}`;
  const signature = createHmac("sha256", jwtSecret).update(unsigned).digest("base64url");

  // supabase-js keeps the session in local storage, under a key from the project's host name.
  const storageKey = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  const session = {
    access_token: `${unsigned}.${signature}`,
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: expiresAt,
    user: {
      id: userId,
      email,
      aud: "authenticated",
      role: "authenticated",
      user_metadata: { full_name: "E2E User" },
    },
  };
  // A script as text, because these tests have no types for the browser.
  const storedSession = JSON.stringify(JSON.stringify(session));
  await page.addInitScript(`localStorage.setItem("${storageKey}", ${storedSession});`);
}
