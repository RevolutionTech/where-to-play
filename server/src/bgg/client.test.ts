import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWeb, geekItems, noSleep, type Route } from "../test/fake-web";
import { BggClient } from "./client";

function thingsAnswer(): Route {
  return (url) =>
    url.pathname === "/xmlapi2/thing" ? new Response(`<items termsofuse="x"></items>`) : undefined;
}

function answerFirst(count: number, status: number): Route {
  let remaining = count;
  return () => (remaining-- > 0 ? new Response("busy", { status }) : undefined);
}

async function sleepsDuringRequests(statuses: { count: number; status: number }) {
  const sleeps: number[] = [];
  const web = fakeWeb(answerFirst(statuses.count, statuses.status), thingsAnswer());
  const client = new BggClient({
    apiToken: "token",
    fetch: web.fetch,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      vi.setSystemTime(Date.now() + milliseconds);
    },
    minRequestGapMs: 1000,
  });
  for (let request = 0; request < 3; request++) await client.fetchThings([request + 1]);
  return sleeps;
}

describe("the request gap", () => {
  // Only the fake sleep moves the date, so the speed of the computer cannot change the waits.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("grows after a 429 answer, and stays longer for later requests", async () => {
    const sleeps = await sleepsDuringRequests({ count: 1, status: 429 });

    // The backoff wait also covers the gap before the retry, so the retry adds no wait.
    // Each of the two later requests then waits the longer gap.
    expect(sleeps).toEqual([2000, 1500, 1500]);
  });

  it("stays the same after a 503 answer", async () => {
    const sleeps = await sleepsDuringRequests({ count: 1, status: 503 });

    expect(sleeps).toEqual([2000, 1000, 1000]);
  });
});

describe("finding the current game of a merged ID", () => {
  function lookUp(route: Route, oldBggId: number) {
    const web = fakeWeb(route);
    const client = new BggClient({
      apiToken: "secret-token",
      fetch: web.fetch,
      sleep: noSleep,
      minRequestGapMs: 0,
    });
    return { web, result: client.findCurrentBggId(oldBggId) };
  }

  it("gives the ID of the game that BGG merged it into", async () => {
    const { result } = lookUp(geekItems({ 305985: { objectid: 63975 } }), 305985);

    expect(await result).toBe(63975);
  });

  it("reads an ID that BGG sends as a string, and accepts an expansion", async () => {
    const { result } = lookUp(
      () => Response.json({ item: { objectid: "325", subtype: "boardgameexpansion" } }),
      999,
    );

    expect(await result).toBe(325);
  });

  it("gives nothing for an ID that was not merged", async () => {
    const { result } = lookUp(geekItems({ 13: { objectid: 13 } }), 13);

    expect(await result).toBeNull();
  });

  it("gives nothing for an item that is not a board game", async () => {
    const { result } = lookUp(geekItems({ 5: { objectid: 6, subtype: "rpgitem" } }), 5);

    expect(await result).toBeNull();
  });

  it("gives nothing for an ID that does not exist", async () => {
    const { result } = lookUp(geekItems(), 1044994);

    expect(await result).toBeNull();
  });

  it("fails when the answer holds no item", async () => {
    const { result } = lookUp(() => Response.json({}), 13);

    await expect(result).rejects.toThrow("no item");
  });

  it("sends the API token to no one but BGG", async () => {
    const { web, result } = lookUp(geekItems(), 13);
    await result;

    expect(web.requests.map((request) => request.url.hostname)).toEqual(["api.geekdo.com"]);
    expect(web.requests[0]?.headers.has("Authorization")).toBe(false);
    expect(web.requests[0]?.headers.has("Cookie")).toBe(false);
  });

  it("fails after a few tries when the host stays busy", async () => {
    const { web, result } = lookUp(() => new Response("busy", { status: 503 }), 13);

    await expect(result).rejects.toThrow("503");
    expect(web.requests).toHaveLength(3);
  });
});
