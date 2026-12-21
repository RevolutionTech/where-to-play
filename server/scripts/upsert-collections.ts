import { readFileSync } from "node:fs";
import { createDatabase } from "../src/db/client";
import type { collections } from "../src/db/schema";
import { upsertCollections } from "../src/importer/upsert-collections";

// The collection list is a JSON file outside version control, because private collections can
// name individuals. Running the script again changes each collection to match the file, by
// slug, and leaves its games as they are.
const [listPath] = process.argv.slice(2);
if (!listPath) throw new Error("Usage: pnpm collections:upsert <collections.json>");
const collectionList = JSON.parse(
  readFileSync(listPath, "utf8"),
) as (typeof collections.$inferInsert)[];

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set.");

const db = createDatabase(databaseUrl);
try {
  await upsertCollections(db, collectionList);
  console.log(`Upserted ${collectionList.length} collections.`);
} finally {
  await db.$client.end();
}
