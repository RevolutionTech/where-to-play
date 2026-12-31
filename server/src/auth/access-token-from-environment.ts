import { createRemoteJWKSet } from "jose";
import { type AccessTokenVerifier, createAccessTokenVerifier } from "./access-token";

/**
 * Hosted Supabase signs tokens with an asymmetric key and publishes the public keys. Tests sign
 * with a shared secret, so a set secret selects that mode.
 */
export function createAccessTokenVerifierFromEnvironment(
  environment: NodeJS.ProcessEnv,
): AccessTokenVerifier {
  const jwtSecret = environment.SUPABASE_JWT_SECRET;
  if (jwtSecret) {
    // A person who knows the secret can sign a token for any user.
    if (environment.VERCEL_ENV === "production" || environment.NODE_ENV === "production") {
      throw new Error("SUPABASE_JWT_SECRET is for local tests only. Remove it in production.");
    }
    const secretKey = new TextEncoder().encode(jwtSecret);
    return createAccessTokenVerifier({ getKey: async () => secretKey, algorithms: ["HS256"] });
  }

  const supabaseUrl = environment.SUPABASE_URL?.replace(/\/+$/, "");
  if (!supabaseUrl) {
    // The app must still serve search and game pages before sign-in is set up.
    console.warn("SUPABASE_URL is not set. Sign-in and favorites will not work.");
    return async () => null;
  }
  const issuer = `${supabaseUrl}/auth/v1`;
  return createAccessTokenVerifier({
    getKey: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)),
    algorithms: ["ES256", "RS256", "EdDSA"],
    issuer,
  });
}
