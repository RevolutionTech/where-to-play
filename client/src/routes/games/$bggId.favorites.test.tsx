import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alice, fakeAuth } from "@/test/fake-auth";
import { renderApp, stubApi } from "@/test/render-app";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bob = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.com" };

const catan = {
  bggId: 13,
  name: "Catan",
  yearPublished: 1995,
  description: null,
  minPlayers: 3,
  maxPlayers: 4,
  minPlaytimeMinutes: 60,
  maxPlaytimeMinutes: 120,
  bggRating: null,
  bggRank: null,
  imageUrl: null,
  bggUrl: "https://boardgamegeek.com/boardgame/13",
  collections: [
    { slug: "kublacon", name: "KublaCon", kind: "convention", websiteUrl: null, location: null },
    { slug: "parlour", name: "The Game Parlour", kind: "cafe", websiteUrl: null, location: null },
  ],
  digitalImplementations: [
    { bggFamilyId: 70360, name: "Board Game Arena" },
    { bggFamilyId: 77349, name: "Steam" },
  ],
};

type Favorites = { collectionSlugs: string[]; digitalPlatformIds: number[] };

const noFavorites: Favorites = { collectionSlugs: [], digitalPlatformIds: [] };

/** A promise that the test resolves, to hold back an answer from the server. */
function heldAnswer() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve: (response: Response) => resolve(response) };
}

/** A server with the Catan page and the given answers for favorites. */
function stubServer(answers: {
  favorites?: (authorization: string | null) => Response | Promise<Response>;
  change?: () => Response | Promise<Response>;
}) {
  const changes: string[] = [];
  stubApi((url, request) => {
    if (url.pathname === "/api/games/13") return Response.json(catan);
    const method = request.method ?? "GET";
    if (method === "GET") {
      const authorization = new Headers(request.headers).get("Authorization");
      return answers.favorites?.(authorization) ?? Response.json(noFavorites);
    }
    changes.push(`${method} ${url.pathname}`);
    return answers.change?.() ?? new Response(null, { status: 204 });
  });
  return { changes };
}

const listedPlaces = async () =>
  within(await screen.findByRole("list"))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

const presentOrder = [
  "KublaConConvention",
  "The Game ParlourCafe",
  "Board Game ArenaDigital",
  "SteamDigital",
];

const star = (placeName: string) =>
  screen.getByRole("button", { name: `Add ${placeName} to favorites` });

describe("favorites on the game page", () => {
  it("shows no sign-in and no stars when sign-in is not set up", async () => {
    stubServer({});

    renderApp("/games/13", null);

    expect(await listedPlaces()).toEqual(presentOrder);
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: /to favorites$/ })).toBeNull();
  });

  it("offers a signed-out user sign-in with Google that returns to this page", async () => {
    stubServer({});
    const { auth, signInRequests } = fakeAuth();
    renderApp("/games/13", auth);
    await screen.findByRole("list");
    expect(star("KublaCon")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(star("KublaCon"));
    const dialog = await screen.findByRole("dialog", { name: "Save your favorite places" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in with Google" }));

    expect(signInRequests).toEqual([`${window.location.origin}/games/13`]);
  });

  it("shows favorites first, collections before digital platforms", async () => {
    stubServer({
      favorites: () => Response.json({ collectionSlugs: ["parlour"], digitalPlatformIds: [77349] }),
    });

    renderApp("/games/13", fakeAuth(alice).auth);

    expect(await listedPlaces()).toEqual([
      "The Game ParlourCafe",
      "SteamDigital",
      "KublaConConvention",
      "Board Game ArenaDigital",
    ]);
    expect(star("The Game Parlour")).toHaveAttribute("aria-pressed", "true");
    expect(star("Steam")).toHaveAttribute("aria-pressed", "true");
    expect(star("KublaCon")).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the list only after the favorites arrive", async () => {
    const favorites = heldAnswer();
    stubServer({ favorites: () => favorites.promise });
    renderApp("/games/13", fakeAuth(alice).auth);

    expect(await screen.findByRole("status", { name: "Loading places" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    favorites.resolve(Response.json(noFavorites));

    expect(await listedPlaces()).toEqual(presentOrder);
  });

  it("shows a new star at once, and does not move the row", async () => {
    // The server never answers, so the star cannot depend on the answer.
    const { changes } = stubServer({ change: () => new Promise<Response>(() => {}) });
    renderApp("/games/13", fakeAuth(alice).auth);
    await screen.findByRole("list");

    fireEvent.click(star("Steam"));

    await vi.waitFor(() => expect(star("Steam")).toHaveAttribute("aria-pressed", "true"));
    expect(await listedPlaces()).toEqual(presentOrder);
    await vi.waitFor(() =>
      expect(changes).toEqual(["PUT /api/me/favorites/digital-platforms/77349"]),
    );
  });

  it("removes a favorite when the user selects its star again", async () => {
    const { changes } = stubServer({
      favorites: () => Response.json({ collectionSlugs: ["kublacon"], digitalPlatformIds: [] }),
    });
    renderApp("/games/13", fakeAuth(alice).auth);
    await screen.findByRole("list");

    fireEvent.click(star("KublaCon"));

    await vi.waitFor(() => expect(star("KublaCon")).toHaveAttribute("aria-pressed", "false"));
    await vi.waitFor(() =>
      expect(changes).toEqual(["DELETE /api/me/favorites/collections/kublacon"]),
    );
  });

  it("takes the star back and says so when the server does not save it", async () => {
    const answer = heldAnswer();
    stubServer({ change: () => answer.promise });
    renderApp("/games/13", fakeAuth(alice).auth);
    await screen.findByRole("list");

    fireEvent.click(star("KublaCon"));
    await vi.waitFor(() => expect(star("KublaCon")).toHaveAttribute("aria-pressed", "true"));
    answer.resolve(new Response(null, { status: 500 }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We could not save your favorite.");
    expect(star("KublaCon")).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the list in the normal order when the favorites do not load", async () => {
    stubServer({ favorites: () => new Response(null, { status: 500 }) });

    renderApp("/games/13", fakeAuth(alice).auth);

    // The page tries the request a second time first.
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
      "Your favorites did not load.",
    );
    expect(await listedPlaces()).toEqual(presentOrder);
    expect(screen.queryByRole("button", { name: /to favorites$/ })).toBeNull();
  });

  it("signs the user out when the server refuses the session", async () => {
    stubServer({ favorites: () => new Response(null, { status: 401 }) });

    renderApp("/games/13", fakeAuth(alice).auth);

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(await listedPlaces()).toEqual(presentOrder);
  });

  it("does not show one user's favorites to the next user", async () => {
    const bobsFavorites = heldAnswer();
    stubServer({
      favorites: (authorization) =>
        authorization === `Bearer token-of-${alice.id}`
          ? Response.json({ collectionSlugs: ["parlour"], digitalPlatformIds: [] })
          : bobsFavorites.promise,
    });
    const { auth, changeUser } = fakeAuth(alice);
    renderApp("/games/13", auth);
    await screen.findByRole("list");
    expect(star("The Game Parlour")).toHaveAttribute("aria-pressed", "true");

    changeUser(null);
    expect(star("The Game Parlour")).toHaveAttribute("aria-pressed", "false");
    expect(await listedPlaces()).toEqual(presentOrder);

    changeUser(bob);
    expect(screen.queryByRole("list")).toBeNull();
    bobsFavorites.resolve(Response.json(noFavorites));
    await screen.findByRole("list");
    expect(star("The Game Parlour")).toHaveAttribute("aria-pressed", "false");
  });

  it("deletes all favorites only after the user confirms", async () => {
    const { changes } = stubServer({
      favorites: () => Response.json({ collectionSlugs: ["kublacon"], digitalPlatformIds: [] }),
    });
    renderApp("/games/13", fakeAuth(alice).auth);
    await screen.findByRole("list");

    fireEvent.keyDown(screen.getByRole("button", { name: "Account" }), { key: "Enter" });
    expect(await screen.findByText(alice.email)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete my favorites" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(changes).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete favorites" }));

    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(changes).toEqual(["DELETE /api/me/favorites"]);
    expect(star("KublaCon")).toHaveAttribute("aria-pressed", "false");
  });

  it("signs the user out from the account menu", async () => {
    stubServer({});
    renderApp("/games/13", fakeAuth(alice).auth);
    await screen.findByRole("list");

    fireEvent.keyDown(screen.getByRole("button", { name: "Account" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
});
