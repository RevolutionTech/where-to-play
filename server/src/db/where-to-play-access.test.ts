import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test/database";

// bg-shortlist reads "collections" and "collection_games".
// See docs/decisions/0013-shared-collections-read-access.md and 0022-bg-shortlist-organizer-role.md.
const INSUFFICIENT_PRIVILEGE = "42501";

const owner = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} });

class Rollback extends Error {}

/**
 * Adds one private collection with one game as the table owner, then runs `work` in the given
 * role. The transaction always rolls back, so the test leaves no data behind.
 */
async function asRole<Result>(
  role: "authenticated" | "bg_shortlist_organizer" | "anon",
  work: (transaction: postgres.TransactionSql) => Promise<Result>,
): Promise<Result> {
  let result: Result | undefined;
  try {
    await owner.begin(async (transaction) => {
      await transaction`
        INSERT INTO bgg.games (bgg_id, name) VALUES (987001, 'Access Test Game')`;
      await transaction`
        INSERT INTO where_to_play.collections (id, slug, name, kind, is_private, location, source_kind, source_config)
        OVERRIDING SYSTEM VALUE
        VALUES (987001, 'access-test', 'Access Test Collection', 'cafe', true, 'Oakland, CA',
                'csv', '{"url":"https://example.com/games.csv","nameColumn":"Name"}')`;
      await transaction`
        INSERT INTO where_to_play.collection_games (collection_id, bgg_id) VALUES (987001, 987001)`;
      await transaction`
        INSERT INTO where_to_play.bgg_tag_removals (bgg_tag, bgg_id) VALUES ('access-test', 987001)`;
      await transaction`
        INSERT INTO where_to_play.unmatched_names (name) VALUES ('Access Test Name')`;
      await transaction`
        INSERT INTO bgg.families (id, name) VALUES (987001, 'Digital Implementations: Access Test')`;
      await transaction`
        INSERT INTO where_to_play.favorite_collections (user_id, collection_id)
        VALUES ('00000000-0000-4000-8000-000000000001', 987001)`;
      await transaction`
        INSERT INTO where_to_play.favorite_digital_platforms (user_id, bgg_family_id)
        VALUES ('00000000-0000-4000-8000-000000000001', 987001)`;
      await transaction.unsafe(`SET LOCAL ROLE ${role}`);
      result = await work(transaction);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return result as Result;
}

beforeAll(async () => {
  await owner`SELECT 1`;
});

afterAll(async () => {
  await owner.end();
});

describe("the authenticated role", () => {
  it("reads the collections", async () => {
    const rows = await asRole(
      "authenticated",
      (transaction) =>
        transaction`SELECT id::int AS id, name, kind, location, is_private FROM where_to_play.collections WHERE id = 987001`,
    );

    expect(rows).toEqual([
      {
        id: 987001,
        name: "Access Test Collection",
        kind: "cafe",
        location: "Oakland, CA",
        is_private: true,
      },
    ]);
  });

  it("reads the games in the collections", async () => {
    const rows = await asRole(
      "authenticated",
      (transaction) =>
        transaction`SELECT collection_id::int AS collection_id, bgg_id FROM where_to_play.collection_games WHERE collection_id = 987001`,
    );

    expect(rows).toEqual([{ collection_id: 987001, bgg_id: 987001 }]);
  });

  it("cannot insert a collection", async () => {
    const insert = asRole(
      "authenticated",
      (transaction) => transaction`
        INSERT INTO where_to_play.collections (slug, name, kind, source_kind, source_config)
        VALUES ('other', 'Other', 'cafe', 'csv', '{}')`,
    );

    await expect(insert).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot update a collection", async () => {
    const update = asRole(
      "authenticated",
      (transaction) => transaction`UPDATE where_to_play.collections SET name = 'Changed'`,
    );

    await expect(update).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot delete a collection", async () => {
    const remove = asRole(
      "authenticated",
      (transaction) => transaction`DELETE FROM where_to_play.collections`,
    );

    await expect(remove).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot insert a game into a collection", async () => {
    const insert = asRole(
      "authenticated",
      (transaction) =>
        transaction`INSERT INTO where_to_play.collection_games (collection_id, bgg_id) VALUES (987001, 13)`,
    );

    await expect(insert).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot update a game in a collection", async () => {
    const update = asRole(
      "authenticated",
      (transaction) => transaction`UPDATE where_to_play.collection_games SET bgg_id = 13`,
    );

    await expect(update).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot delete a game from a collection", async () => {
    const remove = asRole(
      "authenticated",
      (transaction) => transaction`DELETE FROM where_to_play.collection_games`,
    );

    await expect(remove).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the pending BGG tag removals", async () => {
    const read = asRole(
      "authenticated",
      (transaction) => transaction`SELECT * FROM where_to_play.bgg_tag_removals`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the unmatched names", async () => {
    const read = asRole(
      "authenticated",
      (transaction) => transaction`SELECT * FROM where_to_play.unmatched_names`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite collections", async () => {
    const read = asRole(
      "authenticated",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_collections`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite digital platforms", async () => {
    const read = asRole(
      "authenticated",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_digital_platforms`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });
});

describe("the bg_shortlist_organizer role", () => {
  it("reads a private collection", async () => {
    const rows = await asRole(
      "bg_shortlist_organizer",
      (transaction) =>
        transaction`SELECT id::int AS id, name, kind, location, is_private FROM where_to_play.collections WHERE id = 987001`,
    );

    expect(rows).toEqual([
      {
        id: 987001,
        name: "Access Test Collection",
        kind: "cafe",
        location: "Oakland, CA",
        is_private: true,
      },
    ]);
  });

  it("reads the games in the collections", async () => {
    const rows = await asRole(
      "bg_shortlist_organizer",
      (transaction) =>
        transaction`SELECT collection_id::int AS collection_id, bgg_id FROM where_to_play.collection_games WHERE collection_id = 987001`,
    );

    expect(rows).toEqual([{ collection_id: 987001, bgg_id: 987001 }]);
  });

  it("cannot insert a collection", async () => {
    const insert = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`
        INSERT INTO where_to_play.collections (slug, name, kind, source_kind, source_config)
        VALUES ('other', 'Other', 'cafe', 'csv', '{}')`,
    );

    await expect(insert).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot update a collection", async () => {
    const update = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`UPDATE where_to_play.collections SET name = 'Changed'`,
    );

    await expect(update).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot delete a collection", async () => {
    const remove = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`DELETE FROM where_to_play.collections`,
    );

    await expect(remove).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot insert a game into a collection", async () => {
    const insert = asRole(
      "bg_shortlist_organizer",
      (transaction) =>
        transaction`INSERT INTO where_to_play.collection_games (collection_id, bgg_id) VALUES (987001, 13)`,
    );

    await expect(insert).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot update a game in a collection", async () => {
    const update = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`UPDATE where_to_play.collection_games SET bgg_id = 13`,
    );

    await expect(update).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot delete a game from a collection", async () => {
    const remove = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`DELETE FROM where_to_play.collection_games`,
    );

    await expect(remove).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the pending BGG tag removals", async () => {
    const read = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`SELECT * FROM where_to_play.bgg_tag_removals`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the unmatched names", async () => {
    const read = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`SELECT * FROM where_to_play.unmatched_names`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite collections", async () => {
    const read = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_collections`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite digital platforms", async () => {
    const read = asRole(
      "bg_shortlist_organizer",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_digital_platforms`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });
});

describe("the anon role", () => {
  it("cannot read the collections", async () => {
    const read = asRole(
      "anon",
      (transaction) => transaction`SELECT * FROM where_to_play.collections`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the games in the collections", async () => {
    const read = asRole(
      "anon",
      (transaction) => transaction`SELECT * FROM where_to_play.collection_games`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite collections", async () => {
    const read = asRole(
      "anon",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_collections`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  it("cannot read the favorite digital platforms", async () => {
    const read = asRole(
      "anon",
      (transaction) => transaction`SELECT * FROM where_to_play.favorite_digital_platforms`,
    );

    await expect(read).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });
});
