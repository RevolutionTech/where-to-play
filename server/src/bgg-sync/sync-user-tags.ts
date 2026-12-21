import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { chunk } from "../chunk";
import type { Database } from "../db/client";
import { gameTags, users } from "../db/schema";
import { storedBggIds } from "../importer/import-collections";
import type { SyncJobOutcome } from "./run-job";

/** The value that `scripts/export-bgg-user-tags.browser.js` produces. */
export type UserTagExport = {
  exportedAt: string;
  username: string;
  tags: { tag: string; bggIds: number[] }[];
  sha256: string;
};

const COLLECTION_TAG_PREFIX = "collection:-";
const ROWS_PER_STATEMENT = 500;

/**
 * Replaces the user's rows in `bgg.game_tags` with the tags in an export file. The browser script
 * reads the tags, because BGG has no API that lists them and its firewall blocks other clients.
 * The file is checked before the transaction opens, so a bad file changes nothing.
 */
export async function syncUserTags(
  db: Database,
  username: string,
  filePath: string,
): Promise<SyncJobOutcome> {
  const tagExport = readUserTagExport(filePath, username);

  // Collection tags belong to Where to Play and are in `where_to_play.collection_games`.
  const rowKeys = new Map<string, { bggId: number; tag: string }>();
  for (const { tag, bggIds } of tagExport.tags) {
    if (tag.toLowerCase().startsWith(COLLECTION_TAG_PREFIX)) continue;
    for (const bggId of bggIds) rowKeys.set(`${bggId}\n${tag}`, { bggId, tag });
  }
  const wantedRows = [...rowKeys.values()];

  const storedIds = await storedBggIds(db, [...new Set(wantedRows.map((row) => row.bggId))]);
  const rows = wantedRows
    .filter((row) => storedIds.has(row.bggId))
    .map((row) => ({ username, ...row }));
  const skippedBggIds = [
    ...new Set(wantedRows.filter((row) => !storedIds.has(row.bggId)).map((row) => row.bggId)),
  ];
  if (skippedBggIds.length > 0) {
    console.log(`  Skipped tagged games that the database lacks: ${skippedBggIds.join(", ")}`);
  }

  await db.transaction(async (tx) => {
    await tx.insert(users).values({ username }).onConflictDoNothing();
    await tx.delete(gameTags).where(eq(gameTags.username, username));
    for (const batch of chunk(rows, ROWS_PER_STATEMENT)) {
      await tx.insert(gameTags).values(batch);
    }
  });

  return {
    counts: {
      games: new Set(rows.map((row) => row.bggId)).size,
      tags: new Set(rows.map((row) => row.tag)).size,
    },
    skippedBggIds,
  };
}

function readUserTagExport(filePath: string, username: string): UserTagExport {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`The tag file ${filePath} is not readable JSON: ${(error as Error).message}`);
  }
  if (!isUserTagExport(value)) {
    throw new Error(
      "The tag file has the wrong shape. Make it with export-bgg-user-tags.browser.js.",
    );
  }
  if (value.username.toLowerCase() !== username.toLowerCase()) {
    throw new Error(`The tag file belongs to another BGG user, not ${username}.`);
  }
  const { username: fileUsername, tags } = value;
  const expectedHash = createHash("sha256")
    .update(JSON.stringify({ username: fileUsername, tags }))
    .digest("hex");
  if (value.sha256 !== expectedHash) {
    throw new Error("The tag file is damaged: its checksum does not match its tags.");
  }
  return value;
}

function isUserTagExport(value: unknown): value is UserTagExport {
  if (typeof value !== "object" || value === null) return false;
  const { exportedAt, username, tags, sha256 } = value as Record<string, unknown>;
  return (
    typeof exportedAt === "string" &&
    typeof username === "string" &&
    typeof sha256 === "string" &&
    Array.isArray(tags) &&
    tags.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.tag === "string" &&
        entry.tag !== "" &&
        Array.isArray(entry.bggIds) &&
        entry.bggIds.every((bggId: unknown) => Number.isInteger(bggId) && (bggId as number) > 0),
    )
  );
}
