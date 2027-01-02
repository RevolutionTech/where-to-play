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

const bob = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.com", name: null };

const parlour = {
  slug: "parlour",
  name: "The Game Parlour",
  kind: "cafe",
  websiteUrl: "https://gameparlour.example",
  city: "San Francisco, CA",
  country: "USA",
  isPrivate: false,
  lastImportedAt: "2026-12-28T12:00:00.000Z",
  gameCount: 412,
  expansionCount: 96,
};

const secretShelf = {
  ...parlour,
  slug: "sample-shelf",
  name: "Sample Shelf",
  kind: "individual",
  websiteUrl: null,
  city: null,
  country: null,
  isPrivate: true,
};

function game(bggId: number, name: string) {
  return {
    bggId,
    name,
    yearPublished: 1995,
    isExpansion: false,
    thumbnailUrl: null,
    minPlayers: 3,
    maxPlayers: 4,
    minPlaytimeMinutes: 60,
    maxPlaytimeMinutes: 120,
    bggRating: 7.13,
    weight: 2.3 as number | null,
  };
}

function gamePage(results: ReturnType<typeof game>[], total = results.length, page = 1) {
  return { results, total, page, pageSize: 20 };
}

type Answer = Response | Promise<Response>;

/** An answer that never arrives. */
const never = () => new Promise<Response>(() => {});

const notFound = () => Response.json({ error: "Collection not found." }, { status: 404 });

/** A server with one public and one private collection. The given answers replace the usual ones. */
function stubServer(answers: Record<string, (url: URL) => Answer> = {}) {
  const usualAnswers: Record<string, (url: URL) => Answer> = {
    "/api/places/parlour": () => Response.json(parlour),
    "/api/places/parlour/games": () => Response.json(gamePage([game(13, "Catan")])),
    "/api/places/sample-shelf": notFound,
    "/api/admin/places/parlour": () => Response.json(parlour),
    "/api/admin/places/parlour/games": () => Response.json(gamePage([game(13, "Catan")])),
    "/api/admin/places/sample-shelf": () => Response.json(secretShelf),
    "/api/admin/places/sample-shelf/games": () => Response.json(gamePage([game(822, "Azul")])),
    "/api/me/favorites": () => Response.json({ collectionSlugs: [], digitalPlatformIds: [] }),
    "/api/me/bgg-account": () => Response.json({ account: null }),
  };
  const requests = stubApi((url, request) => {
    const answer = answers[url.pathname] ?? usualAnswers[url.pathname];
    if (answer) return answer(url);
    if (url.pathname === "/api/me") {
      const authorization = new Headers(request.headers).get("Authorization");
      return Response.json({ isAdmin: authorization === `Bearer token-of-${admin.id}` });
    }
    throw new Error(`No fake response for ${url}`);
  });
  const paths = () => requests.map((url) => url.pathname);
  /** The query of the last request for the games of a collection. */
  const lastGamesQuery = () => {
    const url = requests.findLast((request) => request.pathname.endsWith("/games"));
    return Object.fromEntries(url?.searchParams ?? []);
  };
  return { paths, lastGamesQuery };
}

/** Lets the page handle the answers that it has, so that a request it would send is sent. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

const gameRow = () => screen.findByRole("link", { name: /Catan/ });

const select = (label: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } });

const thumb = (name: string) => screen.getByRole("slider", { name });

function pressKey(thumbName: string, key: string) {
  act(() => thumb(thumbName).focus());
  fireEvent.keyDown(thumb(thumbName), { key });
}

describe("the page of a collection", () => {
  it("shows what we know about the collection", async () => {
    stubServer();

    renderApp("/places/parlour");

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("The Game Parlour");
    expect(screen.getByText("Cafe")).toBeInTheDocument();
    expect(screen.getByText("San Francisco, CA, USA")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Visit website" })).toHaveAttribute(
      "href",
      "https://gameparlour.example",
    );
    expect(screen.getByText("412 games and 96 expansions")).toBeInTheDocument();
    expect(screen.getByText("Last synced on 28 December 2026")).toBeInTheDocument();
  });

  it("leaves out the date of a collection that was never imported", async () => {
    stubServer({
      "/api/places/parlour": () => Response.json({ ...parlour, lastImportedAt: null }),
    });

    renderApp("/places/parlour");

    await screen.findByRole("heading", { level: 1, name: "The Game Parlour" });
    expect(screen.queryByText(/Last synced/)).toBeNull();
  });

  it("asks a signed-out user to sign in, and sign-in returns to the same address", async () => {
    const { paths } = stubServer();
    const { auth, signInRequests } = fakeAuth();
    renderApp("/places/parlour?players=4", auth);

    fireEvent.click(await screen.findByRole("button", { name: "Sign in to see the games" }));
    const dialog = await screen.findByRole("dialog", { name: "See the games in this collection" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in with Google" }));

    await vi.waitFor(() =>
      expect(signInRequests).toEqual([`${window.location.origin}/places/parlour?players=4`]),
    );
    expect(paths()).toEqual(["/api/places/parlour"]);
  });

  it("says that the list is not available when sign-in is not set up", async () => {
    const { paths } = stubServer();

    renderApp("/places/parlour", null);

    expect(await screen.findByText("The list of games is not available.")).toBeInTheDocument();
    expect(paths()).toEqual(["/api/places/parlour"]);
  });

  it("lists the games for a signed-in user", async () => {
    stubServer();

    renderApp("/places/parlour", fakeAuth(alice).auth);

    const row = await gameRow();
    expect(row).toHaveAttribute("href", "/games/13");
    expect(row).toHaveTextContent("Catan (1995)");
    expect(row).toHaveTextContent("3–4 players");
    expect(row).toHaveTextContent("60–120 min");
    expect(row).toHaveTextContent("BGG rating 7.1");
    expect(row).toHaveTextContent("Weight 2.3");
  });

  it("puts each filter in the address and in the request", async () => {
    const { lastGamesQuery } = stubServer();
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();
    expect(lastGamesQuery()).toEqual({ page: "1" });

    select("Players", "4");
    select("Best at", "2");
    select("Maximum playtime", "90");
    select("Sort by", "rating");
    fireEvent.click(screen.getByRole("switch", { name: "Include expansions" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this collection" }), {
      target: { value: "cat " },
    });

    await vi.waitFor(() =>
      expect(lastGamesQuery()).toEqual({
        q: "cat",
        players: "4",
        bestAt: "2",
        maxPlaytime: "90",
        sort: "rating",
        expansions: "true",
        page: "1",
      }),
    );
    expect(router.state.location.search).toEqual({
      q: "cat",
      players: 4,
      bestAt: 2,
      maxPlaytime: 90,
      sort: "rating",
      expansions: true,
    });
  });

  it("leaves a filter out of the address when it goes back to its default", async () => {
    stubServer();
    const router = renderApp("/places/parlour?players=4&sort=rating", fakeAuth(alice).auth);
    await gameRow();

    select("Players", "");
    await vi.waitFor(() => expect(router.state.location.search).toEqual({ sort: "rating" }));
    select("Sort by", "name");

    await vi.waitFor(() => expect(router.state.location.searchStr).toBe(""));
  });

  it("shows the Best at value of the address", async () => {
    const { lastGamesQuery } = stubServer();

    renderApp("/places/parlour?bestAt=1", fakeAuth(alice).auth);
    await gameRow();

    const bestAt = screen.getByRole("combobox", { name: "Best at" });
    expect(bestAt).toHaveValue("1");
    expect(bestAt).toHaveDisplayValue("1 player");
    expect(lastGamesQuery()).toEqual({ bestAt: "1", page: "1" });
  });

  it("explains the Best at filter on request, and changes no filter", async () => {
    const { paths } = stubServer();
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();
    const gamesRequests = () => paths().filter((path) => path.endsWith("/games")).length;
    const requestsBefore = gamesRequests();
    expect(screen.queryByRole("dialog", { name: "Best at" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "About the Best at filter" }));

    const help = await screen.findByRole("dialog", { name: "Best at" });
    expect(help).toHaveTextContent(
      "We leave out a game when fewer than 5 people voted on that number of players.",
    );
    fireEvent.keyDown(help, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Best at" })).toBeNull());
    await settle();
    expect(router.state.location.searchStr).toBe("");
    expect(gamesRequests()).toBe(requestsBefore);
  });

  it("shows no weight for a game with an unknown weight", async () => {
    stubServer({
      "/api/places/parlour/games": () =>
        Response.json(gamePage([{ ...game(13, "Catan"), weight: null }])),
    });

    renderApp("/places/parlour", fakeAuth(alice).auth);

    expect(await gameRow()).not.toHaveTextContent("Weight");
  });

  it("offers the sorts in order", async () => {
    stubServer();

    renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();

    const options = within(screen.getByRole("combobox", { name: "Sort by" })).getAllByRole(
      "option",
    );
    expect(options.map((option) => option.textContent)).toEqual([
      "Name",
      "BGG rating",
      "BGG rank",
      "Newest",
      "Lightest",
      "Heaviest",
    ]);
  });

  it.each(["rank", "newest", "lightest", "heaviest"])(
    "puts the %s sort in the address and in the request",
    async (sort) => {
      const { lastGamesQuery } = stubServer();
      const router = renderApp("/places/parlour", fakeAuth(alice).auth);
      await gameRow();

      select("Sort by", sort);

      await vi.waitFor(() => expect(lastGamesQuery()).toEqual({ sort, page: "1" }));
      expect(router.state.location.search).toEqual({ sort });
    },
  );

  it("sorts by name when the address has an unknown sort", async () => {
    const { lastGamesQuery } = stubServer();

    renderApp("/places/parlour?sort=shortest", fakeAuth(alice).auth);
    await gameRow();

    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("name");
    expect(lastGamesQuery()).toEqual({ page: "1" });
  });

  it("puts a weight range in the address and in the request", async () => {
    const { lastGamesQuery } = stubServer();
    const router = renderApp("/places/parlour?page=2", fakeAuth(alice).auth);
    await gameRow();
    expect(screen.getByText("Any", { selector: "span" })).toBeInTheDocument();

    pressKey("Minimum weight", "ArrowRight");
    pressKey("Minimum weight", "ArrowRight");
    pressKey("Minimum weight", "ArrowRight");
    await vi.waitFor(() => expect(router.state.location.search).toEqual({ minWeight: 1.3 }));
    pressKey("Maximum weight", "ArrowLeft");

    await vi.waitFor(() =>
      expect(lastGamesQuery()).toEqual({ minWeight: "1.3", maxWeight: "4.9", page: "1" }),
    );
    expect(router.state.location.search).toEqual({ minWeight: 1.3, maxWeight: 4.9 });
    expect(screen.getByText("1.3–4.9")).toBeInTheDocument();
  });

  it("removes the weight filter when the thumbs go back to the ends", async () => {
    const { lastGamesQuery } = stubServer();
    const router = renderApp("/places/parlour?minWeight=2&maxWeight=3.5", fakeAuth(alice).auth);
    await gameRow();

    pressKey("Minimum weight", "Home");
    await vi.waitFor(() => expect(router.state.location.search).toEqual({ maxWeight: 3.5 }));
    pressKey("Maximum weight", "End");

    await vi.waitFor(() => expect(lastGamesQuery()).toEqual({ page: "1" }));
    expect(router.state.location.searchStr).toBe("");
  });

  it("shows the weight range of the address, also after Back", async () => {
    const { lastGamesQuery } = stubServer();
    const router = renderApp("/places/parlour?minWeight=2&maxWeight=3.5", fakeAuth(alice).auth);
    await gameRow();
    expect(screen.getByText("2.0–3.5")).toBeInTheDocument();
    expect(thumb("Minimum weight")).toHaveAttribute("aria-valuenow", "2");
    expect(thumb("Maximum weight")).toHaveAttribute("aria-valuenow", "3.5");
    expect(lastGamesQuery()).toEqual({ minWeight: "2", maxWeight: "3.5", page: "1" });
    pressKey("Minimum weight", "ArrowRight");
    await vi.waitFor(() =>
      expect(lastGamesQuery()).toEqual({ minWeight: "2.1", maxWeight: "3.5", page: "1" }),
    );

    act(() => router.history.back());

    await vi.waitFor(() => expect(screen.getByText("2.0–3.5")).toBeInTheDocument());
    expect(thumb("Minimum weight")).toHaveAttribute("aria-valuenow", "2");
  });

  it.each([
    "minWeight=0.5&maxWeight=6",
    "minWeight=heavy",
    "minWeight=4&maxWeight=2",
    "minWeight=1&maxWeight=5",
  ])("has no weight filter for %s in the address", async (query) => {
    const { lastGamesQuery } = stubServer();

    renderApp(`/places/parlour?${query}`, fakeAuth(alice).auth);
    await gameRow();

    expect(screen.getByText("Any", { selector: "span" })).toBeInTheDocument();
    expect(lastGamesQuery()).toEqual({ page: "1" });
  });

  it("rounds a weight in the address to one decimal", async () => {
    const { lastGamesQuery } = stubServer();

    renderApp("/places/parlour?minWeight=2.26", fakeAuth(alice).auth);
    await gameRow();

    expect(screen.getByText("2.3–5.0")).toBeInTheDocument();
    expect(lastGamesQuery()).toEqual({ minWeight: "2.3", page: "1" });
  });

  it("goes to the next page, and back to the first page when a filter changes", async () => {
    const { lastGamesQuery } = stubServer({
      "/api/places/parlour/games": () => Response.json(gamePage([game(13, "Catan")], 45)),
    });
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await vi.waitFor(() => expect(lastGamesQuery()).toEqual({ page: "2" }));
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    select("Players", "3");

    await vi.waitFor(() => expect(lastGamesQuery()).toEqual({ players: "3", page: "1" }));
    expect(router.state.location.search).toEqual({ players: 3 });
  });

  it("does not ask for the games of a collection with no games", async () => {
    const { paths } = stubServer({
      "/api/places/parlour": () => Response.json({ ...parlour, gameCount: 0, expansionCount: 0 }),
    });

    renderApp("/places/parlour", fakeAuth(alice).auth);

    expect(await screen.findByText("We do not know of any games here yet.")).toBeInTheDocument();
    await settle();
    expect(paths()).not.toContain("/api/places/parlour/games");
  });

  it("says when no games match the filters", async () => {
    stubServer({ "/api/places/parlour/games": () => Response.json(gamePage([])) });

    renderApp("/places/parlour?players=10", fakeAuth(alice).auth);

    expect(await screen.findByText("No games match these filters.")).toBeInTheDocument();
  });

  it("says when the games do not load", async () => {
    stubServer({ "/api/places/parlour/games": () => new Response(null, { status: 500 }) });

    renderApp("/places/parlour", fakeAuth(alice).auth);

    expect(await screen.findByRole("alert")).toHaveTextContent("The games did not load.");
  });

  it("says when there is no such collection", async () => {
    stubServer();

    renderApp("/places/sample-shelf");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not find this collection.",
    );
  });

  it("says when the collection does not load", async () => {
    stubServer({ "/api/places/parlour": () => new Response(null, { status: 500 }) });

    renderApp("/places/parlour");

    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
      "This collection did not load.",
    );
  });

  it("removes the list when the user signs out", async () => {
    stubServer();
    const { auth, changeUser } = fakeAuth(alice);
    renderApp("/places/parlour", auth);
    await gameRow();

    changeUser(null);

    expect(screen.queryByRole("link", { name: /Catan/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in to see the games" })).toBeInTheDocument();
  });

  it("does not show one user the list of another while their own loads", async () => {
    let answers = 0;
    stubServer({
      "/api/places/parlour/games": () =>
        answers++ === 0 ? Response.json(gamePage([game(13, "Catan")])) : never(),
    });
    const { auth, changeUser } = fakeAuth(alice);
    renderApp("/places/parlour", auth);
    await gameRow();

    changeUser(bob);
    await settle();

    expect(screen.queryByRole("link", { name: /Catan/ })).toBeNull();
    expect(screen.getByRole("list", { name: "Loading games" })).toBeInTheDocument();
  });

  it("keeps the last page on the screen while the next one loads", async () => {
    stubServer({
      "/api/places/parlour/games": (url) =>
        url.searchParams.get("page") === "1"
          ? Response.json(gamePage([game(13, "Catan")], 45))
          : never(),
    });
    renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await settle();

    expect(screen.getByRole("link", { name: /Catan/ })).toBeInTheDocument();
  });

  it("does not show the games of one collection while another one loads", async () => {
    stubServer({
      "/api/places/hall": () => Response.json({ ...parlour, slug: "hall", name: "The Hall" }),
      "/api/places/hall/games": never,
    });
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameRow();

    await act(() => router.navigate({ to: "/places/$slug", params: { slug: "hall" } }));

    await screen.findByRole("heading", { level: 1, name: "The Hall" });
    expect(screen.queryByRole("link", { name: /Catan/ })).toBeNull();
    expect(screen.getByRole("list", { name: "Loading games" })).toBeInTheDocument();
  });
});

describe("an admin on the page of a private collection", () => {
  it("sees the collection and its games", async () => {
    stubServer();

    renderApp("/places/sample-shelf", fakeAuth(admin).auth);

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Sample Shelf");
    expect(await screen.findByText("Private")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Azul/ })).toBeInTheDocument();
  });

  it("sees no 'not found' while the server has not said who the user is", async () => {
    const { paths } = stubServer({ "/api/me": never });

    renderApp("/places/sample-shelf", fakeAuth(admin).auth);
    await vi.waitFor(() => expect(paths()).toContain("/api/places/sample-shelf"));
    await settle();

    expect(screen.getByRole("status", { name: "Loading collection" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sees no 'not found' while the private collection loads", async () => {
    const { paths } = stubServer({ "/api/admin/places/sample-shelf": never });

    renderApp("/places/sample-shelf", fakeAuth(admin).auth);
    await vi.waitFor(() => expect(paths()).toContain("/api/admin/places/sample-shelf"));
    await settle();

    expect(screen.getByRole("status", { name: "Loading collection" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("no longer sees the collection after sign-out", async () => {
    stubServer();
    const { auth, changeUser } = fakeAuth(admin);
    renderApp("/places/sample-shelf", auth);
    await screen.findByRole("link", { name: /Azul/ });

    changeUser(null);

    expect(screen.queryByText("Sample Shelf")).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not find this collection.",
    );
    expect(screen.queryByRole("link", { name: /Azul/ })).toBeNull();
  });
});
