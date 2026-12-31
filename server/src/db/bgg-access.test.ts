import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test/database";

// bg-shortlist reads the "bgg" schema as the `authenticated` role.
// See docs/decisions/0011-shared-bgg-schema.md.
const owner = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} });

class Rollback extends Error {}

/** Adds a game with a category and a publisher, then reads as `authenticated`, and rolls back. */
async function readAsAuthenticated(
  read: (transaction: postgres.TransactionSql) => Promise<postgres.Row[]>,
) {
  let rows: postgres.Row[] = [];
  try {
    await owner.begin(async (transaction) => {
      await transaction`
        INSERT INTO bgg.publishers (id, name) VALUES (987001, 'Access Test Publisher')`;
      await transaction`
        INSERT INTO bgg.categories (id, name) VALUES (987001, 'Access Test Category')`;
      await transaction`
        INSERT INTO bgg.games (bgg_id, name, primary_publisher_id)
        VALUES (987001, 'Access Test Game', 987001)`;
      await transaction`
        INSERT INTO bgg.game_categories (bgg_id, category_id) VALUES (987001, 987001)`;
      await transaction.unsafe("SET LOCAL ROLE authenticated");
      rows = await read(transaction);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return rows;
}

afterAll(async () => {
  await owner.end();
});

describe("the authenticated role", () => {
  it("reads the category and the primary publisher of a game", async () => {
    const rows = await readAsAuthenticated(
      (transaction) => transaction`
        SELECT categories.name AS category, publishers.name AS publisher
        FROM bgg.games
        JOIN bgg.publishers ON publishers.id = games.primary_publisher_id
        JOIN bgg.game_categories ON game_categories.bgg_id = games.bgg_id
        JOIN bgg.categories ON categories.id = game_categories.category_id
        WHERE games.bgg_id = 987001`,
    );

    expect(rows).toEqual([
      { category: "Access Test Category", publisher: "Access Test Publisher" },
    ]);
  });
});
