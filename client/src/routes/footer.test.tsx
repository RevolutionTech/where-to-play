import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alice, fakeAuth } from "@/test/fake-auth";
import { renderApp, stubApi } from "@/test/render-app";

afterEach(() => {
  vi.unstubAllGlobals();
});

const requestLink = () => screen.queryByRole("link", { name: "Request a collection" });

describe("the request for a missing collection", () => {
  it.each(["/places", "/games/13"])("shows on %s", async (url) => {
    stubApi(() => new Response(null, { status: 404 }));

    renderApp(url);

    expect(await screen.findByRole("link", { name: "Request a collection" })).toBeInTheDocument();
  });

  it.each(["/", "/privacy"])("does not show on %s", async (url) => {
    renderApp(url);

    await screen.findByRole("heading", { level: 1 });
    expect(requestLink()).toBeNull();
  });
});

function stubCollection(isPrivate: boolean) {
  const collection = {
    slug: "parlour",
    name: "Dice & Cards = Fun",
    kind: "cafe",
    websiteUrl: null,
    city: null,
    country: null,
    isPrivate,
    lastImportedAt: null,
    gameCount: 0,
    expansionCount: 0,
  };
  stubApi((url) => {
    if (url.pathname === "/api/me") return Response.json({ isAdmin: false });
    if (url.pathname === "/api/me/favorites") {
      return Response.json({ collectionSlugs: [], digitalPlatformIds: [] });
    }
    return Response.json(collection);
  });
}

async function outdatedFormAnswers() {
  const link = await screen.findByRole("link", { name: "Tell us" });
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noreferrer");
  const url = new URL(link.getAttribute("href") ?? "");
  expect(`${url.origin}${url.pathname}`).toBe(
    "https://docs.google.com/forms/d/e/1FAIpQLScJ6Et7rlSlRAqun9P-yXqKaJtPMIyRJy9ucP5uZne-rjGK6Q/viewform",
  );
  return Object.fromEntries(url.searchParams);
}

describe("the footer on the page of a collection", () => {
  it("fills in the collection, the name, and the email of a signed-in user", async () => {
    stubCollection(false);

    renderApp("/places/parlour", fakeAuth(alice).auth);

    await vi.waitFor(async () =>
      expect(await outdatedFormAnswers()).toEqual({
        usp: "pp_url",
        "entry.1368117812": "Dice & Cards = Fun",
        "entry.930792668": "Alice Example",
        "entry.257574145": "alice@example.com",
      }),
    );
    expect(requestLink()).toBeNull();
  });

  it("leaves out a name that it does not know", async () => {
    stubCollection(false);

    renderApp("/places/parlour", fakeAuth({ ...alice, name: null }).auth);

    await vi.waitFor(async () =>
      expect(await outdatedFormAnswers()).toEqual({
        usp: "pp_url",
        "entry.1368117812": "Dice & Cards = Fun",
        "entry.257574145": "alice@example.com",
      }),
    );
  });

  it("fills in only the collection for a signed-out user", async () => {
    stubCollection(false);

    renderApp("/places/parlour", fakeAuth().auth);

    expect(await outdatedFormAnswers()).toEqual({
      usp: "pp_url",
      "entry.1368117812": "Dice & Cards = Fun",
    });
  });

  it("never puts the name of a private collection in the link", async () => {
    stubCollection(true);

    renderApp("/places/parlour", fakeAuth(alice).auth);

    await vi.waitFor(async () =>
      expect(await outdatedFormAnswers()).toEqual({
        usp: "pp_url",
        "entry.930792668": "Alice Example",
        "entry.257574145": "alice@example.com",
      }),
    );
  });

  it("asks nothing when there is no such collection", async () => {
    stubApi(() => new Response(null, { status: 404 }));

    renderApp("/places/nowhere");

    await screen.findByRole("alert");
    expect(screen.queryByRole("link", { name: "Tell us" })).toBeNull();
    expect(requestLink()).toBeNull();
  });
});
