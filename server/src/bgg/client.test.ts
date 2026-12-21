import { describe, expect, it } from "vitest";
import { fakeWeb, type Route } from "../test/fake-web";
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
    },
    minRequestGapMs: 1000,
  });
  for (let request = 0; request < 3; request++) await client.fetchThings([request + 1]);
  return sleeps;
}

describe("the request gap", () => {
  it("grows after a 429 answer, and stays longer for later requests", async () => {
    const sleeps = await sleepsDuringRequests({ count: 1, status: 429 });

    // The backoff wait comes first. Each later request then waits the longer gap.
    const gapSleeps = sleeps.slice(1);
    expect(gapSleeps.length).toBeGreaterThanOrEqual(2);
    for (const gapSleep of gapSleeps) {
      expect(gapSleep).toBeGreaterThan(1400);
      expect(gapSleep).toBeLessThanOrEqual(1500);
    }
  });

  it("stays the same after a 503 answer", async () => {
    const sleeps = await sleepsDuringRequests({ count: 1, status: 503 });

    for (const gapSleep of sleeps.slice(1)) expect(gapSleep).toBeLessThanOrEqual(1000);
  });
});
