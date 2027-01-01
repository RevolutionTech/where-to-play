import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
