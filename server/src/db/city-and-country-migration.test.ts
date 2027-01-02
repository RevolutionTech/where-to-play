import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigration, createDatabaseBeforeMigration } from "../test/migrations";

// Migration 0027 splits the location of a collection into a city and a country. This test applies
// the migrations before it to a database of its own, adds locations, and applies 0027 to them.
const SPLIT_LOCATION = 27;

type OldDatabase = Awaited<ReturnType<typeof createDatabaseBeforeMigration>>;

function addCollection(sql: postgres.Sql, slug: string, location: string | null) {
  return sql`
    INSERT INTO where_to_play.collections (slug, name, kind, location, source_kind, source_config)
    VALUES (${slug}, ${slug}, 'cafe', ${location}, 'csv', '{}')`;
}

describe("splitting locations into a city and a country", () => {
  let database: OldDatabase;

  beforeAll(async () => {
    database = await createDatabaseBeforeMigration(SPLIT_LOCATION);
    const { sql } = database;
    await addCollection(sql, "us-state", "Oakland, CA");
    await addCollection(sql, "us-district", "Washington, DC");
    await addCollection(sql, "canada", "Kitchener, ON, Canada");
    await addCollection(sql, "uk", "London, England, UK");
    await addCollection(sql, "japan", "Tokyo, Japan");
    await addCollection(sql, "nowhere", null);
    await applyMigration(sql, SPLIT_LOCATION);
  });

  afterAll(async () => {
    await database?.drop();
  });

  it("puts US states in the USA, and takes the last part of each other location as the country", async () => {
    const rows = await database.sql`
      SELECT slug, city, country, location FROM where_to_play.collections ORDER BY id`;

    expect(rows.map((row) => ({ ...row }))).toEqual([
      { slug: "us-state", city: "Oakland, CA", country: "USA", location: "Oakland, CA, USA" },
      {
        slug: "us-district",
        city: "Washington, DC",
        country: "USA",
        location: "Washington, DC, USA",
      },
      {
        slug: "canada",
        city: "Kitchener, ON",
        country: "Canada",
        location: "Kitchener, ON, Canada",
      },
      {
        slug: "uk",
        city: "London, England",
        country: "UK",
        location: "London, England, UK",
      },
      { slug: "japan", city: "Tokyo", country: "Japan", location: "Tokyo, Japan" },
      { slug: "nowhere", city: null, country: null, location: null },
    ]);
  });
});

describe("a location with no country", () => {
  let database: OldDatabase;

  beforeAll(async () => {
    database = await createDatabaseBeforeMigration(SPLIT_LOCATION);
    await addCollection(database.sql, "us-state", "Oakland, CA");
    await addCollection(database.sql, "one-part", "Oakland");
  });

  afterAll(async () => {
    await database?.drop();
  });

  it("fails the migration, and changes nothing", async () => {
    await expect(applyMigration(database.sql, SPLIT_LOCATION)).rejects.toThrow(/one-part/);

    const rows = await database.sql`SELECT * FROM where_to_play.collections ORDER BY id`;
    expect(rows.map((row) => row.location)).toEqual(["Oakland, CA", "Oakland"]);
    expect(rows[0]).not.toHaveProperty("city");
  });
});
