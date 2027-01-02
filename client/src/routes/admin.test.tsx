import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alice, fakeAuth } from "@/test/fake-auth";
import { renderApp, stubApi } from "@/test/render-app";

afterEach(() => {
  vi.unstubAllGlobals();
});

const admin = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "admin@example.com",
  name: null,
};

const publicCollection = {
  slug: "kublacon",
  name: "KublaCon",
  kind: "convention",
  websiteUrl: null,
  city: null,
  country: null,
  isPrivate: false,
};
const privateCollection = {
  slug: "sample-shelf",
  name: "Sample Shelf",
  kind: "individual",
  websiteUrl: null,
  city: null,
  country: null,
  isPrivate: true,
};

const publicPlaces = { collections: [publicCollection], digitalPlatforms: [] };
const adminPlaces = { collections: [publicCollection, privateCollection], digitalPlatforms: [] };

function gameDetails(bggId: number, name: string, collections: (typeof publicCollection)[]) {
  return {
    bggId,
    name,
    yearPublished: 1995,
    description: null,
    minPlayers: 3,
    maxPlayers: 4,
    minPlaytimeMinutes: 60,
    maxPlaytimeMinutes: 120,
    bggRating: null,
    bggRank: null,
    imageUrl: null,
    bggUrl: `https://boardgamegeek.com/boardgame/${bggId}`,
    collections,
    digitalImplementations: [],
  };
}

function searchResults(placeCount: number) {
  return {
    total: 1,
    page: 1,
    pageSize: 20,
    results: [
      {
        bggId: 13,
        name: "Catan",
        yearPublished: 1995,
        isExpansion: false,
        thumbnailUrl: null,
        placeCount,
      },
    ],
  };
}

type Answer = Response | Promise<Response>;

/** An answer that never arrives. */
const never = () => new Promise<Response>(() => {});

/** A promise that the test resolves, to hold back an answer from the server. */
function heldAnswer() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve: (response: Response) => resolve(response) };
}

/**
 * A server where the admin routes know one private collection more than the public routes. The
 * given answers replace the usual ones, by path.
 */
function stubServer(
  answers: Record<string, (url: URL) => Answer> = {},
  favoriteSlugs: string[] = [],
) {
  const authorizations = new Map<string, string | null>();
  const usualAnswers: Record<string, (url: URL) => Answer> = {
    "/api/places": () => Response.json(publicPlaces),
    "/api/admin/places": () => Response.json(adminPlaces),
    "/api/games/13": () => Response.json(gameDetails(13, "Catan", [publicCollection])),
    "/api/admin/games/13": () =>
      Response.json(gameDetails(13, "Catan", [publicCollection, privateCollection])),
    "/api/games": () => Response.json(searchResults(1)),
    "/api/admin/games": () => Response.json(searchResults(2)),
    "/api/me/favorites": () =>
      Response.json({ collectionSlugs: favoriteSlugs, digitalPlatformIds: [] }),
  };
  const requests = stubApi((url, request) => {
    const authorization = new Headers(request.headers).get("Authorization");
    authorizations.set(url.pathname, authorization);
    const answer = answers[url.pathname] ?? usualAnswers[url.pathname];
    if (answer) return answer(url);
    if (url.pathname === "/api/me") {
      return Response.json({ isAdmin: authorization === `Bearer token-of-${admin.id}` });
    }
    throw new Error(`No fake response for ${url}`);
  });
  const paths = () => requests.map((url) => url.pathname);
  return { paths, authorizations };
}

/** Lets the page handle the answers that it has, so that a request it would send is sent. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

const listedPlaces = async () =>
  within(await screen.findByRole("list"))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

const publicList = ["KublaConConvention"];
const adminList = ["KublaConConvention", "Sample ShelfPrivatePersonal collection"];

describe.each([
  ["places page", "/places", "/api/admin/places"],
  ["game page", "/games/13", "/api/admin/games/13"],
])("an admin on the %s", (_page, url, adminPath) => {
  it("sees the private collection with its badge", async () => {
    const { authorizations } = stubServer();

    renderApp(url, fakeAuth(admin).auth);

    expect(await screen.findByText("Sample Shelf")).toBeInTheDocument();
    expect(await listedPlaces()).toEqual(adminList);
    expect(authorizations.get(adminPath)).toBe(`Bearer token-of-${admin.id}`);
  });

  it("sees the public places while the private ones load", async () => {
    const answer = heldAnswer();
    const { paths } = stubServer({ [adminPath]: () => answer.promise });
    renderApp(url, fakeAuth(admin).auth);
    await vi.waitFor(() => expect(paths()).toContain(adminPath));

    expect(await listedPlaces()).toEqual(publicList);
  });
});

describe("an admin", () => {
  it("searches with the private collections counted", async () => {
    const { authorizations } = stubServer();

    renderApp("/?q=catan", fakeAuth(admin).auth);

    expect(await screen.findByText("At 2 places")).toBeInTheDocument();
    expect(authorizations.get("/api/admin/games")).toBe(`Bearer token-of-${admin.id}`);
  });

  it("sees the public results while the admin results load", async () => {
    const { paths } = stubServer({ "/api/admin/games": never });
    renderApp("/?q=catan", fakeAuth(admin).auth);
    await vi.waitFor(() => expect(paths()).toContain("/api/admin/games"));

    expect(await screen.findByText("At 1 place")).toBeInTheDocument();
  });

  it("sees a private favorite first when it arrives after the public places", async () => {
    const answer = heldAnswer();
    stubServer({ "/api/admin/places": () => answer.promise }, ["sample-shelf"]);
    renderApp("/places", fakeAuth(admin).auth);
    expect(await listedPlaces()).toEqual(publicList);

    answer.resolve(Response.json(adminPlaces));

    await screen.findByText("Sample Shelf");
    expect(await listedPlaces()).toEqual([
      "Sample ShelfPrivatePersonal collection",
      "KublaConConvention",
    ]);
    expect(screen.getByRole("button", { name: "Add Sample Shelf to favorites" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("does not see one game while another game loads", async () => {
    const { paths } = stubServer({ "/api/games/822": never, "/api/admin/games/822": never });
    const router = renderApp("/games/13", fakeAuth(admin).auth);
    await screen.findByText("Sample Shelf");

    await act(() => router.navigate({ to: "/games/$bggId", params: { bggId: "822" } }));

    await vi.waitFor(() => expect(paths()).toContain("/api/admin/games/822"));
    expect(screen.getByRole("status", { name: "Loading game" })).toBeInTheDocument();
    expect(screen.queryByText("Sample Shelf")).toBeNull();
  });

  it.each([
    ["/places", "/api/admin/places", "The places did not load."],
    ["/games/13", "/api/admin/games/13", "This game did not load."],
    ["/?q=catan", "/api/admin/games", "The search did not work."],
  ])(
    "stays signed in and sees an error on %s when the server says 403",
    async (url, path, text) => {
      stubServer({ [path]: () => new Response(null, { status: 403 }) });

      renderApp(url, fakeAuth(admin).auth);

      // The game page tries the request a second time first.
      expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(text);
      expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    },
  );

  it("is signed out and sees the public places when the server refuses the session", async () => {
    stubServer({ "/api/admin/places": () => new Response(null, { status: 401 }) });

    renderApp("/places", fakeAuth(admin).auth);

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(await listedPlaces()).toEqual(publicList);
  });
});

// The public answers never arrive, so nothing can replace private data but the page itself.
describe.each([
  ["signs out", null],
  ["changes to another user", alice],
])("when an admin %s", (_change, nextUser) => {
  it.each([
    ["/places", "/api/places", "Loading places"],
    ["/games/13", "/api/games/13", "Loading game"],
  ])("removes the private collection from %s", async (url, publicPath, loading) => {
    stubServer({ [publicPath]: never });
    const { auth, changeUser } = fakeAuth(admin);
    renderApp(url, auth);
    await screen.findByText("Sample Shelf");

    changeUser(nextUser);

    expect(screen.queryByText("Sample Shelf")).toBeNull();
    await settle();
    expect(screen.queryByText("Sample Shelf")).toBeNull();
    expect(screen.getByRole("status", { name: loading })).toBeInTheDocument();
  });

  it("removes the private counts from the search results", async () => {
    // The admin turns on a filter, so the public results for it were never loaded.
    stubServer({
      "/api/games": (url) =>
        url.searchParams.has("expansions") ? never() : Response.json(searchResults(1)),
    });
    const { auth, changeUser } = fakeAuth(admin);
    renderApp("/?q=catan", auth);
    await screen.findByText("At 2 places");
    fireEvent.click(screen.getByRole("switch", { name: "Include expansions" }));
    await settle();
    expect(screen.getByText("At 2 places")).toBeInTheDocument();

    changeUser(nextUser);

    expect(screen.queryByText("At 2 places")).toBeNull();
    await settle();
    expect(screen.queryByText("At 2 places")).toBeNull();
    expect(screen.getByRole("list", { name: "Loading results" })).toBeInTheDocument();
  });
});

describe.each([
  ["places page", "/places", "/api/places"],
  ["game page", "/games/13", "/api/games/13"],
  ["search page", "/?q=catan", "/api/games"],
])("everybody else on the %s", (_page, url, publicPath) => {
  const adminRequests = (paths: string[]) => paths.filter((path) => path.startsWith("/api/admin"));

  it("makes no admin request as a signed-in user", async () => {
    const { paths } = stubServer();

    renderApp(url, fakeAuth(alice).auth);
    await vi.waitFor(() => expect(paths()).toContain("/api/me"));
    await settle();

    expect(paths()).toContain(publicPath);
    expect(adminRequests(paths())).toEqual([]);
  });

  it.each([
    ["signed out", fakeAuth().auth],
    ["sign-in is not set up", null],
  ])("asks nothing about the user when %s", async (_state, auth) => {
    const { paths } = stubServer();

    renderApp(url, auth);
    await vi.waitFor(() => expect(paths()).toContain(publicPath));
    await settle();

    expect(paths()).toEqual([publicPath]);
  });
});

describe("when the server does not say who the user is", () => {
  it("shows the public places", async () => {
    const { paths } = stubServer({ "/api/me": () => new Response(null, { status: 500 }) });

    renderApp("/places", fakeAuth(admin).auth);
    await vi.waitFor(() => expect(paths()).toContain("/api/me"));
    await settle();

    expect(await listedPlaces()).toEqual(publicList);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(paths()).not.toContain("/api/admin/places");
  });
});
