// What Supabase adds to the URL when it sends the user back.
const SIGN_IN_PARAMS = ["code", "error", "error_code", "error_description"];

/** Removes what a sign-in added to a path with an optional query and hash. */
export function withoutSignInParams(href: string) {
  const url = new URL(href, "http://path.invalid");
  for (const name of SIGN_IN_PARAMS) url.searchParams.delete(name);
  // An error return repeats the error in the hash.
  const hashParams = new URLSearchParams(url.hash.slice(1));
  if (SIGN_IN_PARAMS.some((name) => hashParams.has(name))) url.hash = "";
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Returns the error code of a failed sign-in, "unknown" when it has none, or null. */
export function signInErrorCode(searchString: string, hash: string) {
  for (const params of [new URLSearchParams(searchString), new URLSearchParams(hash)]) {
    if (params.has("error_description") || params.has("error_code")) {
      return params.get("error_code") ?? "unknown";
    }
  }
  return null;
}
