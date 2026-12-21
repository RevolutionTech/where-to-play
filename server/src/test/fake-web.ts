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
