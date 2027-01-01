export type Route = (url: URL, init: RequestInit) => Response | undefined;

/** A fetch that answers from routes, and records each request. */
export function fakeWeb(...routes: Route[]) {
  const requests: { method: string; url: URL; headers: Headers; body: string }[] = [];
  const fakeFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    requests.push({
      method: init.method ?? "GET",
      url,
      headers: new Headers(init.headers),
      body: String(init.body ?? ""),
    });
    for (const route of routes) {
      const response = route(url, init);
      if (response) return response;
    }
    throw new Error(`No fake response for ${init.method ?? "GET"} ${url}`);
  };
  return { fetch: fakeFetch as typeof fetch, requests };
}

export const noSleep = async () => {};

/**
 * Answers like the geekitems API of BGG, for the given IDs. A merged ID gives the current item.
 * It answers 404 for each other ID, as for an ID that does not exist.
 */
export function geekItems(
  itemsById: Record<number, { objectid: number; subtype?: string }> = {},
): Route {
  return (url) => {
    if (url.hostname !== "api.geekdo.com" || url.pathname !== "/api/geekitems") return undefined;
    const item = itemsById[Number(url.searchParams.get("objectid"))];
    return item
      ? Response.json({ item: { subtype: "boardgame", ...item } })
      : new Response("Not Found", { status: 404 });
  };
}
