import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { testDatabaseUrl } from "./database";

type JournalEntry = { tag: string };

const journal: { entries: JournalEntry[] } = JSON.parse(
  readFileSync("./drizzle/meta/_journal.json", "utf8"),
);

function migrationStatements(entry: JournalEntry) {
  return readFileSync(`./drizzle/${entry.tag}.sql`, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

async function applyEntry(connection: postgres.Sql, entry: JournalEntry) {
  await connection.begin(async (transaction) => {
    for (const statement of migrationStatements(entry)) await transaction.unsafe(statement);
  });
}

/** Applies one migration in a transaction, so a failed migration changes nothing. */
export async function applyMigration(connection: postgres.Sql, index: number) {
  const entry = journal.entries[index];
  if (!entry) throw new Error(`The journal has no migration ${index}.`);
  await applyEntry(connection, entry);
}

/**
 * Creates a database of its own with the migrations before the given one, so that a test can add
 * data in the old shape and then apply that migration to it.
 */
export async function createDatabaseBeforeMigration(index: number) {
  const name = `where_to_play_migration_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(testDatabaseUrl(), { max: 1 });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = new URL(testDatabaseUrl());
  url.pathname = `/${name}`;
  const sql = postgres(url.href, { max: 1, onnotice: () => {} });

  const drop = async () => {
    await sql.end();
    await admin.unsafe(`DROP DATABASE ${name}`);
    await admin.end();
  };
  try {
    // The Drizzle migrator makes this table before the migrations, and migration 0014 changes it.
    await sql`CREATE SCHEMA drizzle`;
    await sql`CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`;
    for (const entry of journal.entries.slice(0, index)) await applyEntry(sql, entry);
  } catch (error) {
    await drop();
    throw error;
  }
  return { sql, drop };
}
