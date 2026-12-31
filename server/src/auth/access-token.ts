import { errors, type JWTVerifyGetKey, jwtVerify } from "jose";

/**
 * Returns the user ID of a valid access token, or null for any other token. Throws
 * SigningKeysUnavailableError when it cannot get the keys to check the token.
 */
export type AccessTokenVerifier = (accessToken: string) => Promise<string | null>;

export class SigningKeysUnavailableError extends Error {}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAccessTokenVerifier(options: {
  getKey: JWTVerifyGetKey;
  algorithms: string[];
  issuer?: string;
}): AccessTokenVerifier {
  const getKey: JWTVerifyGetKey = async (header, token) => {
    try {
      return await options.getKey(header, token);
    } catch (error) {
      // These mean that the keys arrived, and none of them is for this token.
      if (
        error instanceof errors.JWKSNoMatchingKey ||
        error instanceof errors.JWKSMultipleMatchingKeys ||
        error instanceof errors.JOSENotSupported
      ) {
        throw error;
      }
      throw new SigningKeysUnavailableError("Could not get the signing keys.", { cause: error });
    }
  };

  return async (accessToken) => {
    try {
      const { payload } = await jwtVerify(accessToken, getKey, {
        audience: "authenticated",
        algorithms: options.algorithms,
        issuer: options.issuer,
        requiredClaims: ["exp", "sub"],
      });
      if (payload.role !== "authenticated") return null;
      return payload.sub && UUID_PATTERN.test(payload.sub) ? payload.sub : null;
    } catch (error) {
      if (error instanceof SigningKeysUnavailableError) throw error;
      return null;
    }
  };
}
