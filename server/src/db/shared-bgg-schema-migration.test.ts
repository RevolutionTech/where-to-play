import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test/database";

// Migration 0012 moves games and game names into the "bgg" schema and keys collection_games by
// BGG ID. This test applies the migrations before it to a database of its own, adds data in the
// old shape, and applies 0012 to that data.
const MOVE_TO_BGG_SCHEMA = 12;

type JournalEntry = { tag: string };

function migrationStatements(entry: JournalEntry) {
  return readFileSync(`./drizzle/${entry.tag}.sql`, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

const journal: { entries: JournalEntry[] } = JSON.parse(
  readFileSync("./drizzle/meta/_journal.json", "utf8"),
);

const adminUrl = new URL(testDatabaseUrl());
const migrationDatabaseName = `where_to_play_migration_${randomUUID().replaceAll("-", "")}`;
const migrationDatabaseUrl = new URL(adminUrl);
migrationDatabaseUrl.pathname = `/${migrationDatabaseName}`;

const admin = postgres(adminUrl.href, { max: 1 });
let sql: postgres.Sql;

beforeAll(async () => {
  await admin.unsafe(`CREATE DATABASE ${migrationDatabaseName}`);
  sql = postgres(migrationDatabaseUrl.href, { max: 1, onnotice: () => {} });
});

afterAll(async () => {
  await sql.end();
  await admin.unsafe(`DROP DATABASE ${migrationDatabaseName}`);
  await admin.end();
});

async function applyMigration(connection: postgres.Sql, entry: JournalEntry) {
  await connection.begin(async (transaction) => {
    for (const statement of migrationStatements(entry)) await transaction.unsafe(statement);
  });
}

describe("moving games into the bgg schema", () => {
  beforeAll(async () => {
    for (const entry of journal.entries.slice(0, MOVE_TO_BGG_SCHEMA))
      await applyMigration(sql, entry);

    // The internal IDs (1, 2, 3) differ from the BGG IDs on purpose.
    await sql`
      INSERT INTO where_to_play.games (name, bgg_id, year_published, description, bgg_rank)
      VALUES ('Catan', 13, 1995, 'Trade and build.', 575),
             ('Carcassonne', 822, 2000, NULL, NULL),
             ('Azul', 230802, 2017, NULL, NULL)`;
    await sql`
      INSERT INTO where_to_play.game_names (game_id, name)
      SELECT id, name FROM where_to_play.games`;
    await sql`
      INSERT INTO where_to_play.game_names (game_id, name)
      SELECT id, 'The Settlers of Catan' FROM where_to_play.games WHERE bgg_id = 13`;
    await sql`
      INSERT INTO where_to_play.collections (slug, name, kind, source_kind, source_config)
      VALUES ('parlour', 'Parlour', 'cafe', 'bgg_collection', '{"username": "parlour"}'),
             ('kublacon', 'KublaCon', 'convention', 'bgg_collection', '{"username": "kubla"}')`;
    await sql`
      INSERT INTO where_to_play.collection_games (collection_id, game_id, bgg_tagged_at)
      SELECT c.id, g.id, CASE WHEN g.bgg_id = 13 THEN now() END
      FROM where_to_play.collections c
      JOIN where_to_play.games g
        ON (c.slug = 'parlour' AND g.bgg_id IN (13, 822))
        OR (c.slug = 'kublacon' AND g.bgg_id IN (13, 230802))`;

    const entry = journal.entries[MOVE_TO_BGG_SCHEMA];
    if (!entry) throw new Error("The journal has no migration to test.");
    await applyMigration(sql, entry);
  });

  it("keeps every game, with its details, under its BGG ID", async () => {
    const games = await sql`
      SELECT bgg_id, name, year_published, description, bgg_rank, type, image_url
      FROM bgg.games ORDER BY bgg_id`;

    expect(games.map((game) => ({ ...game }))).toEqual([
      {
        bgg_id: 13,
        name: "Catan",
        year_published: 1995,
        description: "Trade and build.",
        bgg_rank: 575,
        type: null,
        image_url: null,
      },
      {
        bgg_id: 822,
        name: "Carcassonne",
        year_published: 2000,
        description: null,
        bgg_rank: null,
        type: null,
        image_url: null,
      },
      {
        bgg_id: 230802,
        name: "Azul",
        year_published: 2017,
        description: null,
        bgg_rank: null,
        type: null,
        image_url: null,
      },
    ]);
  });

  it("keeps every name with the game that had it", async () => {
    const names = await sql`SELECT bgg_id, name FROM bgg.game_names ORDER BY bgg_id, name`;

    expect(names.map((row) => ({ ...row }))).toEqual([
      { bgg_id: 13, name: "Catan" },
      { bgg_id: 13, name: "The Settlers of Catan" },
      { bgg_id: 822, name: "Carcassonne" },
      { bgg_id: 230802, name: "Azul" },
    ]);
  });

  it("keeps each collection linked to the same games, and keeps their tag state", async () => {
    const links = await sql`
      SELECT c.slug, cg.bgg_id, cg.bgg_tagged_at IS NOT NULL AS tagged
      FROM where_to_play.collection_games cg
      JOIN where_to_play.collections c ON c.id = cg.collection_id
      ORDER BY c.slug, cg.bgg_id`;

    expect(links.map((link) => ({ ...link }))).toEqual([
      { slug: "kublacon", bgg_id: 13, tagged: true },
      { slug: "kublacon", bgg_id: 230802, tagged: false },
      { slug: "parlour", bgg_id: 13, tagged: true },
      { slug: "parlour", bgg_id: 822, tagged: false },
    ]);
  });

  it("removes the old game tables from where_to_play", async () => {
    const oldTables = await sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'where_to_play' AND table_name IN ('games', 'game_names')`;

    expect(oldTables).toHaveLength(0);
  });

  it("turns on row level security for every table in bgg", async () => {
    const tables = await sql`
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'bgg' AND c.relkind = 'r'`;

    expect(tables.length).toBeGreaterThan(0);
    expect(tables.filter((table) => !table.relrowsecurity).map((table) => table.relname)).toEqual(
      [],
    );
  });

  it("lets the authenticated role read the games", async () => {
    const [readable] = await sql.begin(async (transaction) => {
      await transaction.unsafe("SET LOCAL ROLE authenticated");
      return transaction`SELECT count(*)::int AS count FROM bgg.games`;
    });

    expect(readable?.count).toBe(3);
  });

  it("does not let the authenticated role change the games", async () => {
    const change = sql.begin(async (transaction) => {
      await transaction.unsafe("SET LOCAL ROLE authenticated");
      await transaction`UPDATE bgg.games SET name = 'Changed'`;
    });

    // 42501 is insufficient_privilege.
    await expect(change).rejects.toMatchObject({ code: "42501" });
  });
});

describe("a database with a game that has no BGG ID", () => {
  const databaseName = `${migrationDatabaseName}_no_id`;
  let other: postgres.Sql | undefined;

  beforeAll(async () => {
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    const url = new URL(adminUrl);
    url.pathname = `/${databaseName}`;
    other = postgres(url.href, { max: 1, onnotice: () => {} });
    for (const entry of journal.entries.slice(0, MOVE_TO_BGG_SCHEMA)) {
      await applyMigration(other, entry);
    }
    await other`INSERT INTO where_to_play.games (name, bgg_id) VALUES ('Cafe House Trivia', NULL)`;
  });

  // Vitest runs this hook when beforeAll fails too, so the database does not stay behind.
  afterAll(async () => {
    await other?.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName}`);
  });

  it("fails the move, and keeps the old tables", async () => {
    if (!other) throw new Error("The database was not set up.");
    const entry = journal.entries[MOVE_TO_BGG_SCHEMA];
    if (!entry) throw new Error("The journal has no migration to test.");

    await expect(applyMigration(other, entry)).rejects.toThrow(/no bgg_id/);

    const [stillThere] = await other`SELECT count(*)::int AS count FROM where_to_play.games`;
    expect(stillThere?.count).toBe(1);
  });
});
