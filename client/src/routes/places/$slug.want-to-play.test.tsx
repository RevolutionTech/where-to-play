import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alice, fakeAuth } from "@/test/fake-auth";
import { renderApp, stubApi } from "@/test/render-app";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const HOUR_MS = 60 * 60 * 1000;

const parlour = {
  slug: "parlour",
  name: "The Game Parlour",
  kind: "cafe",
  websiteUrl: null,
  city: null,
  country: null,
  isPrivate: false,
  lastImportedAt: null,
  gameCount: 2,
  expansionCount: 1,
};

function game(bggId: number, name: string) {
  return {
    bggId,
    name,
    yearPublished: null,
    isExpansion: false,
    thumbnailUrl: null,
    minPlayers: null,
    maxPlayers: null,
    minPlaytimeMinutes: null,
    maxPlaytimeMinutes: null,
    bggRating: null,
    weight: null,
  };
}

const catan = game(13, "Catan");
const azul = game(230802, "Azul");

type Account = { username: string; syncedAt: string; gameCount: number };

const syncedHoursAgo = (hours: number): Account => ({
  username: "meeple",
  syncedAt: new Date(Date.now() - hours * HOUR_MS).toISOString(),
  gameCount: 1,
});

const preparing = () => Response.json({ status: "preparing" }, { status: 202 });

/**
 * A server with one collection, and with the BoardGameGeek account of the user. Catan is on the
 * Want to Play list, and Azul is not.
 */
function stubServer(
  options: {
    account?: Account | null;
    /** Answers each link and refresh. The default saves a new list. */
    listAnswer?: () => Response | Promise<Response>;
    filteredGames?: ReturnType<typeof game>[];
  } = {},
) {
  let account = options.account ?? null;
  const sent: string[] = [];
  const linkedUsernames: string[] = [];
  const requests = stubApi(async (url, request) => {
    const method = request.method ?? "GET";
    if (url.pathname === "/api/me") return Response.json({ isAdmin: false });
    if (url.pathname === "/api/me/favorites") {
      return Response.json({ collectionSlugs: [], digitalPlatformIds: [] });
    }
    if (url.pathname === "/api/places/parlour") return Response.json(parlour);
    if (url.pathname === "/api/places/parlour/games") {
      const results =
        url.searchParams.get("wantToPlay") === "true"
          ? (options.filteredGames ?? [catan])
          : [azul, catan];
      return Response.json({ results, total: results.length, page: 1, pageSize: 20 });
    }
    if (url.pathname.startsWith("/api/me/bgg-account")) {
      if (method === "GET") return Response.json({ account });
      sent.push(`${method} ${url.pathname}`);
      if (method === "DELETE") {
        account = null;
        return new Response(null, { status: 204 });
      }
      if (method === "PUT") linkedUsernames.push(JSON.parse(String(request.body)).username);
      if (options.listAnswer) return options.listAnswer();
      account = syncedHoursAgo(0);
      return Response.json({ account });
    }
    throw new Error(`No fake response for ${url}`);
  });
  /** The query of each request for the games of the collection. */
  const gamesQueries = () =>
    requests
      .filter((url) => url.pathname === "/api/places/parlour/games")
      .map((url) => Object.fromEntries(url.searchParams));
  return { sent, linkedUsernames, gamesQueries };
}

/** Lets the page handle the answers that it has, so that a request it would send is sent. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

const passTime = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

const gameLink = (name: RegExp) => screen.findByRole("link", { name });

const filterSwitch = () => screen.getByRole("switch", { name: "Want to Play" });

async function openLinkDialogFromFilter() {
  await gameLink(/Azul/);
  await settle();
  fireEvent.click(filterSwitch());
  return screen.findByRole("dialog", { name: "Link BoardGameGeek account" });
}

function submitUsername(dialog: HTMLElement, username: string) {
  fireEvent.change(within(dialog).getByRole("textbox", { name: "BoardGameGeek username" }), {
    target: { value: username },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Link account" }));
}

async function openAccountDialogFromMenu(itemName: string) {
  fireEvent.keyDown(await screen.findByRole("button", { name: "Account" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: itemName }));
  return screen.findByRole("dialog");
}

describe("linking from the Want to Play filter", () => {
  it("asks again while BGG prepares the list, then turns the filter on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answers = 0;
    const account = syncedHoursAgo(0);
    const server = stubServer({
      listAnswer: () => (answers++ === 0 ? preparing() : Response.json({ account })),
    });
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openLinkDialogFromFilter();

    submitUsername(dialog, " meeple ");
    await passTime(2000);
    expect(server.sent).toEqual(["PUT /api/me/bgg-account"]);
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Getting your list from BoardGameGeek.",
    );
    expect(router.state.location.search).toEqual({});
    await passTime(1500);

    await vi.waitFor(() => expect(router.state.location.search).toEqual({ wantToPlay: true }));
    expect(server.sent).toHaveLength(2);
    expect(server.linkedUsernames).toEqual(["meeple", "meeple"]);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await vi.waitFor(() => expect(screen.queryByRole("link", { name: /Azul/ })).toBeNull());
    expect(await gameLink(/Catan/)).toBeInTheDocument();
    expect(server.gamesQueries().at(-1)).toEqual({ wantToPlay: "true", page: "1" });
  });

  it("stops asking after about a minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({ listAnswer: preparing });
    renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openLinkDialogFromFilter();

    submitUsername(dialog, "meeple");
    await passTime(70_000);

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "BoardGameGeek is still preparing your list. Try again in a few minutes.",
    );
    expect(server.sent).toHaveLength(20);
    expect(within(dialog).getByRole("button", { name: "Link account" })).toBeEnabled();
  });

  it("stops asking when the dialog closes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({ listAnswer: preparing });
    renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openLinkDialogFromFilter();
    submitUsername(dialog, "meeple");
    await passTime(1000);

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await passTime(10_000);

    expect(server.sent).toHaveLength(1);
  });

  it("stops asking when the user signs out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({ listAnswer: preparing });
    const { auth, changeUser } = fakeAuth(alice);
    renderApp("/places/parlour", auth);
    submitUsername(await openLinkDialogFromFilter(), "meeple");
    await passTime(1000);

    changeUser(null);
    await passTime(10_000);

    expect(server.sent).toHaveLength(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    [404, "BoardGameGeek has no user with this username."],
    [502, "BoardGameGeek is not available. Try again later."],
    [500, "That did not work. Try again."],
  ])("says what went wrong after a %i answer", async (status, message) => {
    const server = stubServer({ listAnswer: () => new Response(null, { status }) });
    const router = renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openLinkDialogFromFilter();

    submitUsername(dialog, "nobody");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    expect(router.state.location.search).toEqual({});
    expect(server.sent).toHaveLength(1);
  });
});

describe("the Want to Play filter", () => {
  it("is in the address and in the request, and starts at the first page", async () => {
    const server = stubServer({ account: syncedHoursAgo(1) });
    const router = renderApp("/places/parlour?page=2&players=4", fakeAuth(alice).auth);
    await gameLink(/Azul/);
    await settle();

    fireEvent.click(filterSwitch());

    await vi.waitFor(() => expect(screen.queryByRole("link", { name: /Azul/ })).toBeNull());
    expect(router.state.location.search).toEqual({ players: 4, wantToPlay: true });
    expect(server.gamesQueries().at(-1)).toEqual({ players: "4", wantToPlay: "true", page: "1" });

    fireEvent.click(filterSwitch());

    expect(await gameLink(/Azul/)).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ players: 4 });
  });

  it("asks a user with no linked account to link one, and sends no games request", async () => {
    const server = stubServer();
    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    const button = await screen.findByRole("button", { name: "Link BoardGameGeek account" });
    await settle();
    expect(server.gamesQueries()).toEqual([]);

    fireEvent.click(button);
    submitUsername(await screen.findByRole("dialog"), "meeple");

    expect(await gameLink(/Catan/)).toBeInTheDocument();
    expect(server.gamesQueries()).toEqual([{ wantToPlay: "true", page: "1" }]);
  });

  it("says when nothing matches, and that expansions are hidden", async () => {
    stubServer({ account: syncedHoursAgo(1), filteredGames: [] });

    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    expect(
      await screen.findByText(
        "No games here match your Want to Play list and filters. Expansions are hidden.",
      ),
    ).toBeInTheDocument();
  });

  it("does not mention expansions when they are included", async () => {
    stubServer({ account: syncedHoursAgo(1), filteredGames: [] });

    renderApp("/places/parlour?wantToPlay=true&expansions=true", fakeAuth(alice).auth);

    expect(
      await screen.findByText("No games here match your Want to Play list and filters."),
    ).toBeInTheDocument();
  });
});

describe("the date of the Want to Play list", () => {
  it("shows with the filter, and a fresh list is not read again", async () => {
    const server = stubServer({
      account: { username: "meeple", syncedAt: new Date().toISOString(), gameCount: 1 },
    });

    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    const today = new Date().toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    expect(await screen.findByText(`Your Want to Play list from ${today}.`)).toBeInTheDocument();
    await settle();
    expect(server.sent).toEqual([]);
  });

  it("reads a list that is more than a day old again, once", async () => {
    const server = stubServer({ account: syncedHoursAgo(25) });

    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    await vi.waitFor(() => expect(server.sent).toEqual(["POST /api/me/bgg-account/refresh"]));
    // The new list has a new date, so the games load again.
    await vi.waitFor(() => expect(server.gamesQueries()).toHaveLength(2));
    await settle();
    expect(server.sent).toHaveLength(1);
  });

  it("does not read an old list again while the filter is off", async () => {
    const server = stubServer({ account: syncedHoursAgo(25) });

    renderApp("/places/parlour", fakeAuth(alice).auth);
    await gameLink(/Azul/);
    await settle();

    expect(server.sent).toEqual([]);
  });

  it("keeps the old list and says so when the automatic update fails", async () => {
    const server = stubServer({
      account: { username: "meeple", syncedAt: "2026-01-15T12:00:00.000Z", gameCount: 1 },
      listAnswer: () => new Response(null, { status: 502 }),
    });

    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    expect(
      await screen.findByText("We could not update it from BoardGameGeek."),
    ).toBeInTheDocument();
    expect(screen.getByText("Your Want to Play list from 15 January 2026.")).toBeInTheDocument();
    expect(await gameLink(/Catan/)).toBeInTheDocument();
    await settle();
    expect(server.sent).toHaveLength(1);
  });

  it("can be read again with a button", async () => {
    const server = stubServer({ account: syncedHoursAgo(1) });
    renderApp("/places/parlour?wantToPlay=true", fakeAuth(alice).auth);

    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }));

    await vi.waitFor(() => expect(server.sent).toEqual(["POST /api/me/bgg-account/refresh"]));
    await vi.waitFor(() => expect(server.gamesQueries()).toHaveLength(2));
  });
});

describe("the BoardGameGeek account in the account menu", () => {
  it("shows the account, and unlinks it", async () => {
    const server = stubServer({
      account: { username: "meeple", syncedAt: "2026-01-15T12:00:00.000Z", gameCount: 1 },
    });
    renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openAccountDialogFromMenu("BoardGameGeek account");
    expect(dialog).toHaveTextContent("meeple");
    expect(dialog).toHaveTextContent("1 game");
    expect(dialog).toHaveTextContent("15 January 2026");

    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));

    expect(
      await within(dialog).findByRole("textbox", { name: "BoardGameGeek username" }),
    ).toBeInTheDocument();
    expect(server.sent).toEqual(["DELETE /api/me/bgg-account"]);
  });

  it("offers a link when there is no account", async () => {
    stubServer();
    renderApp("/places/parlour", fakeAuth(alice).auth);

    const dialog = await openAccountDialogFromMenu("Link BoardGameGeek account");

    expect(
      await within(dialog).findByRole("textbox", { name: "BoardGameGeek username" }),
    ).toBeInTheDocument();
  });

  it("offers to close the dialog right after a link, and to refresh the list later", async () => {
    stubServer();
    renderApp("/places/parlour", fakeAuth(alice).auth);
    const dialog = await openAccountDialogFromMenu("Link BoardGameGeek account");
    await within(dialog).findByRole("textbox", { name: "BoardGameGeek username" });

    submitUsername(dialog, "meeple");

    const done = await within(dialog).findByRole("button", { name: "Done" });
    expect(done).toHaveFocus();
    expect(within(dialog).queryByRole("button", { name: "Refresh list" })).toBeNull();
    fireEvent.click(done);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const reopened = await openAccountDialogFromMenu("BoardGameGeek account");
    expect(within(reopened).getByRole("button", { name: "Refresh list" })).toBeInTheDocument();
    expect(within(reopened).queryByRole("button", { name: "Done" })).toBeNull();
  });
});
