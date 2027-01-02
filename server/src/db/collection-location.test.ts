import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test/database";

const CHECK_VIOLATION = "23514";

const owner = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} });

class Rollback extends Error {}

/** Adds a collection in a transaction that always rolls back, so the test leaves no data behind. */
async function addCollection(city: string | null, country: string | null) {
  try {
    await owner.begin(async (transaction) => {
      await transaction`
        INSERT INTO where_to_play.collections (slug, name, kind, city, country, source_kind, source_config)
        VALUES ('location-test', 'Location Test', 'cafe', ${city}, ${country}, 'csv', '{}')`;
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

afterAll(async () => {
  await owner.end();
});

describe("the city and country of a collection", () => {
  it.each([
    ["Oakland, CA", "USA"],
    [null, null],
  ])("accepts the city %j with the country %j", async (city, country) => {
    await expect(addCollection(city, country)).resolves.toBeUndefined();
  });

  it.each([
    ["Oakland, CA", null],
    [null, "USA"],
    ["", "USA"],
    ["Oakland, CA", "  "],
  ])("refuses the city %j with the country %j", async (city, country) => {
    await expect(addCollection(city, country)).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });
});
