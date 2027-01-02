import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alice, fakeAuth } from "@/test/fake-auth";
import { renderApp, stubApi } from "@/test/render-app";

afterEach(() => {
  vi.unstubAllGlobals();
});

const places = {
  collections: [
    {
      slug: "kublacon",
      name: "KublaCon",
      kind: "convention",
      websiteUrl: null,
      city: null,
      country: null,
    },
    {
      slug: "parlour",
      name: "The Game Parlour",
      kind: "cafe",
      websiteUrl: "https://gameparlour.example",
      city: "San Francisco, CA",
      country: "USA",
    },
  ],
  digitalPlatforms: [
    { bggFamilyId: 70360, name: "Board Game Arena" },
    { bggFamilyId: 77349, name: "Steam" },
  ],
};

type Favorites = { collectionSlugs: string[]; digitalPlatformIds: number[] };

/** A server with the places and the given favorites. Changes to favorites get the given status. */
function stubServer(
  favorites: Favorites = { collectionSlugs: [], digitalPlatformIds: [] },
  changeStatus = 204,
) {
  const changes: string[] = [];
  stubApi((url, request) => {
    if (url.pathname === "/api/places") return Response.json(places);
    if (url.pathname === "/api/me") return Response.json({ isAdmin: false });
    const method = request.method ?? "GET";
    if (method === "GET") return Response.json(favorites);
    changes.push(`${method} ${url.pathname}`);
    return new Response(null, { status: changeStatus });
  });
  return { changes };
}

async function listedUnder(heading: string) {
  const title = await screen.findByRole("heading", { level: 2, name: heading });
  const card = title.closest<HTMLElement>('[data-slot="card"]');
  if (!card) throw new Error(`There is no card with the title "${heading}".`);
  return within(card)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

const star = (placeName: string) =>
  screen.getByRole("button", { name: `Add ${placeName} to favorites` });

function stubCollections(collections: { slug: string; name: string; country: string | null }[]) {
  stubApi((url) => {
    if (url.pathname === "/api/me") return Response.json({ isAdmin: false });
    if (url.pathname === "/api/me/favorites") {
      return Response.json({ collectionSlugs: ["maple"], digitalPlatformIds: [] });
    }
    return Response.json({
      digitalPlatforms: places.digitalPlatforms,
      collections: collections.map((collection) => ({
        ...collection,
        kind: "cafe",
        websiteUrl: null,
        city: collection.country === null ? null : "Springfield",
      })),
    });
  });
}

const collectionsAbroad = [
  { slug: "aurora", name: "Aurora", country: "Canada" },
  { slug: "bakery", name: "Bakery", country: "USA" },
  { slug: "castle", name: "Castle", country: "UK" },
  { slug: "den", name: "Den", country: null },
  { slug: "maple", name: "Maple", country: "Canada" },
];

const countrySelect = () => screen.findByRole("combobox", { name: "Country" });

async function selectCountry(country: string) {
  fireEvent.change(await countrySelect(), { target: { value: country } });
}

const countryOptions = async () =>
  within(await countrySelect())
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("the country filter of the places page", () => {
  it("offers each country of the collections one time, in alphabetical order", async () => {
    stubCollections(collectionsAbroad);

    renderApp("/places");

    expect(await countryOptions()).toEqual(["Any", "Canada", "UK", "USA"]);
  });

  it("shows only the collections in the selected country, and keeps it in the URL", async () => {
    stubCollections(collectionsAbroad);
    const router = renderApp("/places");

    await selectCountry("Canada");

    await vi.waitFor(async () =>
      expect(await listedUnder("Collections")).toEqual([
        "AuroraCafeSpringfield, Canada",
        "MapleCafeSpringfield, Canada",
      ]),
    );
    expect(router.state.location.search).toEqual({ country: "Canada" });
    expect(await listedUnder("Digital platforms")).toEqual([
      "Board Game ArenaDigital",
      "SteamDigital",
    ]);
  });

  it("filters by the country in the URL", async () => {
    stubCollections(collectionsAbroad);

    renderApp("/places?country=UK");

    expect(await listedUnder("Collections")).toEqual(["CastleCafeSpringfield, UK"]);
    expect(await countrySelect()).toHaveValue("UK");
  });

  it("shows all collections again for any country", async () => {
    stubCollections(collectionsAbroad);
    const router = renderApp("/places?country=UK");

    await selectCountry("");

    await vi.waitFor(async () => expect(await listedUnder("Collections")).toHaveLength(5));
    expect(router.state.location.searchStr).toBe("");
  });

  it("keeps favorites first in the filtered list", async () => {
    stubCollections(collectionsAbroad);
    renderApp("/places", fakeAuth(alice).auth);

    await selectCountry("Canada");

    await vi.waitFor(async () =>
      expect(await listedUnder("Collections")).toEqual([
        "MapleCafeSpringfield, Canada",
        "AuroraCafeSpringfield, Canada",
      ]),
    );
  });

  it("says when a country in the URL has no collections", async () => {
    stubCollections(collectionsAbroad);

    renderApp("/places?country=France");

    expect(
      await screen.findByText("We do not know of any collections in France."),
    ).toBeInTheDocument();
    expect(await countrySelect()).toHaveValue("France");
    expect(await countryOptions()).toEqual(["Any", "Canada", "France", "UK", "USA"]);
  });

  it("is not shown when no collection has a country", async () => {
    stubCollections([{ slug: "den", name: "Den", country: null }]);

    renderApp("/places");

    await screen.findByRole("heading", { level: 2, name: "Collections" });
    expect(screen.queryByRole("combobox", { name: "Country" })).toBeNull();
  });
});

describe("places page", () => {
  it("lists the collections and the digital platforms", async () => {
    stubServer();

    renderApp("/places");

    expect(await listedUnder("Collections")).toEqual([
      "KublaConConvention",
      "The Game ParlourCafeSan Francisco, CA, USA",
    ]);
    expect(await listedUnder("Digital platforms")).toEqual([
      "Board Game ArenaDigital",
      "SteamDigital",
    ]);
  });

  it("links each collection to its page, and not to its website", async () => {
    stubServer();

    renderApp("/places");

    await screen.findByRole("heading", { level: 2, name: "Collections" });
    expect(screen.getByRole("link", { name: "KublaCon" })).toHaveAttribute(
      "href",
      "/places/kublacon",
    );
    expect(screen.getByRole("link", { name: "The Game Parlour" })).toHaveAttribute(
      "href",
      "/places/parlour",
    );
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).not.toContain("https://gameparlour.example");
  });

  it("shows favorites first in each list", async () => {
    stubServer({ collectionSlugs: ["parlour"], digitalPlatformIds: [77349] });

    renderApp("/places", fakeAuth(alice).auth);

    expect(await listedUnder("Collections")).toEqual([
      "The Game ParlourCafeSan Francisco, CA, USA",
      "KublaConConvention",
    ]);
    expect(await listedUnder("Digital platforms")).toEqual([
      "SteamDigital",
      "Board Game ArenaDigital",
    ]);
    expect(star("Steam")).toHaveAttribute("aria-pressed", "true");
  });

  it("adds a favorite without moving its row", async () => {
    const { changes } = stubServer();
    renderApp("/places", fakeAuth(alice).auth);
    await screen.findAllByRole("list");

    fireEvent.click(star("Steam"));

    await vi.waitFor(() => expect(star("Steam")).toHaveAttribute("aria-pressed", "true"));
    await vi.waitFor(() =>
      expect(changes).toEqual(["PUT /api/me/favorites/digital-platforms/77349"]),
    );
    expect(await listedUnder("Digital platforms")).toEqual([
      "Board Game ArenaDigital",
      "SteamDigital",
    ]);
  });

  it("removes a favorite without moving its row", async () => {
    const { changes } = stubServer({ collectionSlugs: ["parlour"], digitalPlatformIds: [] });
    renderApp("/places", fakeAuth(alice).auth);
    await screen.findAllByRole("list");

    fireEvent.click(star("The Game Parlour"));

    await vi.waitFor(() =>
      expect(star("The Game Parlour")).toHaveAttribute("aria-pressed", "false"),
    );
    await vi.waitFor(() =>
      expect(changes).toEqual(["DELETE /api/me/favorites/collections/parlour"]),
    );
    expect(await listedUnder("Collections")).toEqual([
      "The Game ParlourCafeSan Francisco, CA, USA",
      "KublaConConvention",
    ]);
  });

  it("says once when a favorite does not save", async () => {
    stubServer(undefined, 500);
    renderApp("/places", fakeAuth(alice).auth);
    await screen.findAllByRole("list");

    fireEvent.click(star("Steam"));

    await screen.findByRole("alert");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("We could not save your favorite.");
  });

  it("offers a signed-out user sign-in when they select a star", async () => {
    const { changes } = stubServer();
    renderApp("/places", fakeAuth().auth);
    await screen.findAllByRole("list");

    fireEvent.click(star("KublaCon"));

    expect(
      await screen.findByRole("dialog", { name: "Save your favorite places" }),
    ).toBeInTheDocument();
    expect(changes).toEqual([]);
  });

  it("shows no stars when sign-in is not set up", async () => {
    stubServer();

    renderApp("/places", null);

    await screen.findAllByRole("list");
    expect(screen.queryByRole("button", { name: /to favorites$/ })).toBeNull();
  });

  it("shows no card for an empty list", async () => {
    stubApi(() => Response.json({ ...places, digitalPlatforms: [] }));

    renderApp("/places");

    await screen.findByRole("heading", { level: 2, name: "Collections" });
    expect(screen.queryByRole("heading", { name: "Digital platforms" })).toBeNull();
  });

  it("says when the places do not load", async () => {
    stubApi(() => new Response(null, { status: 500 }));

    renderApp("/places");

    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
      "The places did not load.",
    );
  });
});
