import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test/database";

// bg-shortlist reads the "bgg" schema.
// See docs/decisions/0011-shared-bgg-schema.md and 0022-bg-shortlist-organizer-role.md.
const owner = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} });

class Rollback extends Error {}

/**
 * Adds a game with a category and a publisher, and a user with a play, a collection item, and a
 * tag. Then runs `work` as `bg_shortlist_organizer`, and rolls back.
 */
async function asOrganizer(
  work: (transaction: postgres.TransactionSql) => Promise<postgres.Row[]>,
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
      await transaction`
        INSERT INTO bgg.users (username) VALUES ('access-test-user')`;
      await transaction`
        INSERT INTO bgg.plays (play_id, username, bgg_id) VALUES (987001, 'access-test-user', 987001)`;
      await transaction`
        INSERT INTO bgg.collection_items (collection_item_id, username, bgg_id, own)
        VALUES (987001, 'access-test-user', 987001, true)`;
      await transaction`
        INSERT INTO bgg.game_tags (username, bgg_id, tag)
        VALUES ('access-test-user', 987001, 'Access Test Tag')`;
      await transaction.unsafe("SET LOCAL ROLE bg_shortlist_organizer");
      rows = await work(transaction);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return rows;
}

/** Runs `work` as `authenticated`, the role of each signed-in user. */
async function asAuthenticated(
  work: (transaction: postgres.TransactionSql) => Promise<postgres.Row[]>,
) {
  return owner.begin(async (transaction) => {
    await transaction.unsafe("SET LOCAL ROLE authenticated");
    return work(transaction);
  });
}

afterAll(async () => {
  await owner.end();
});

describe("the authenticated role", () => {
  it("cannot read the games", async () => {
    const read = asAuthenticated((transaction) => transaction`SELECT * FROM bgg.games`);

    await expect(read).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot read the plays", async () => {
    const read = asAuthenticated((transaction) => transaction`SELECT * FROM bgg.plays`);

    await expect(read).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot read the items of a BGG collection", async () => {
    const read = asAuthenticated((transaction) => transaction`SELECT * FROM bgg.collection_items`);

    await expect(read).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot read the BGG tags", async () => {
    const read = asAuthenticated((transaction) => transaction`SELECT * FROM bgg.game_tags`);

    await expect(read).rejects.toMatchObject({ code: "42501" });
  });
});

describe("the bg_shortlist_organizer role", () => {
  it("reads the games", async () => {
    const rows = await asOrganizer(
      (transaction) => transaction`
        SELECT name FROM bgg.games WHERE bgg_id = 987001`,
    );

    expect(rows).toEqual([{ name: "Access Test Game" }]);
  });

  it("reads the category and the primary publisher of a game", async () => {
    const rows = await asOrganizer(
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

  it("reads the plays", async () => {
    const rows = await asOrganizer(
      (transaction) => transaction`
        SELECT username, bgg_id FROM bgg.plays WHERE play_id = 987001`,
    );

    expect(rows).toEqual([{ username: "access-test-user", bgg_id: 987001 }]);
  });

  it("reads the items of a BGG collection", async () => {
    const rows = await asOrganizer(
      (transaction) => transaction`
        SELECT username, own FROM bgg.collection_items WHERE collection_item_id = 987001`,
    );

    expect(rows).toEqual([{ username: "access-test-user", own: true }]);
  });

  it("reads the BGG tags", async () => {
    const rows = await asOrganizer(
      (transaction) => transaction`
        SELECT tag FROM bgg.game_tags WHERE username = 'access-test-user'`,
    );

    expect(rows).toEqual([{ tag: "Access Test Tag" }]);
  });

  it("cannot insert a play", async () => {
    const insert = asOrganizer(
      (transaction) =>
        transaction`INSERT INTO bgg.plays (play_id, username, bgg_id) VALUES (987002, 'access-test-user', 987001)`,
    );

    await expect(insert).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot update a game", async () => {
    const update = asOrganizer((transaction) => transaction`UPDATE bgg.games SET name = 'Changed'`);

    await expect(update).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot delete a tag", async () => {
    const remove = asOrganizer((transaction) => transaction`DELETE FROM bgg.game_tags`);

    await expect(remove).rejects.toMatchObject({ code: "42501" });
  });
});
