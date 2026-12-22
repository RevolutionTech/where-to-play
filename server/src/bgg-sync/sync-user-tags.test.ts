import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BggClient } from "../bgg/client";
import { createDatabase } from "../db/client";
import { collections, games, gameTags, syncRuns, users } from "../db/schema";
import { testDatabaseUrl } from "../test/database";
import { fakeWeb, noSleep } from "../test/fake-web";
import { syncBgg } from "./sync-bgg";

const db = createDatabase(testDatabaseUrl());

const CATAN = 13;
const CODENAMES = 178900;
const SEAFARERS = 325;
const NOT_STORED = 999999;

const folder = mkdtempSync(join(tmpdir(), "bgg-user-tags-"));

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true });
  await db.$client.end();
});

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE ${games}, ${users}, ${syncRuns}, ${collections} RESTART IDENTITY CASCADE`,
  );
  await db.insert(games).values([
    { bggId: CATAN, name: "CATAN" },
    { bggId: CODENAMES, name: "Codenames" },
    { bggId: SEAFARERS, name: "Seafarers" },
  ]);
});

type TagList = { tag: string; bggIds: number[] }[];

/** Writes a file like the one that the browser script makes, with a correct checksum. */
function writeExport(
  tags: TagList,
  { username = "organizer", sha256 }: { username?: string; sha256?: string } = {},
) {
  const path = join(folder, `bgg-tags-user-${Math.random().toString(36).slice(2)}.json`);
  const checksum =
    sha256 ?? createHash("sha256").update(JSON.stringify({ username, tags })).digest("hex");
  writeFileSync(
    path,
    JSON.stringify({ exportedAt: "2026-12-20T10:00:00.000Z", username, tags, sha256: checksum }),
  );
  return path;
}

async function importTags(path: string) {
  const web = fakeWeb();
  const reports = await syncBgg({
    db,
    bgg: new BggClient({ apiToken: "unused", fetch: web.fetch, sleep: noSleep }),
    username: "organizer",
    privateInfo: false,
    jobs: ["tags"],
    userTagsFile: path,
  });
  expect(web.requests).toHaveLength(0);
  return reports[0];
}

async function addCollection(slug: string, bggTag: string) {
  await db.insert(collections).values({
    slug,
    name: slug,
    kind: "cafe",
    bggTag,
    sourceKind: "bgg_collection",
    sourceConfig: { username: slug },
  });
}

async function storedTags() {
  const rows = await db
    .select()
    .from(gameTags)
    .orderBy(asc(gameTags.username), asc(gameTags.bggId), asc(gameTags.tag));
  return rows.map((row) => [row.username, row.bggId, row.tag]);
}

describe("the tags job", () => {
  it("saves one row for each tag and game, with the tag text as in the file", async () => {
    const report = await importTags(
      writeExport([
        { tag: "Additional-Content", bggIds: [SEAFARERS] },
        { tag: "Read-Rules", bggIds: [CATAN, CODENAMES] },
      ]),
    );

    expect(report?.outcome).toBe("succeeded");
    expect(report?.counts).toEqual({ games: 3, tags: 2 });
    expect(await storedTags()).toEqual([
      ["organizer", CATAN, "Read-Rules"],
      ["organizer", SEAFARERS, "Additional-Content"],
      ["organizer", CODENAMES, "Read-Rules"],
    ]);
  });

  it("replaces the user's old rows, and keeps the rows of another user", async () => {
    await db.insert(users).values([{ username: "organizer" }, { username: "guest" }]);
    await db.insert(gameTags).values([
      { username: "organizer", bggId: CATAN, tag: "Gone-Tag" },
      { username: "guest", bggId: CATAN, tag: "Guest-Tag" },
    ]);

    await importTags(writeExport([{ tag: "Read-Rules", bggIds: [CODENAMES] }]));

    expect(await storedTags()).toEqual([
      ["guest", CATAN, "Guest-Tag"],
      ["organizer", CODENAMES, "Read-Rules"],
    ]);
  });

  it("skips BGG IDs that the database lacks, and reports them", async () => {
    const report = await importTags(
      writeExport([{ tag: "Read-Rules", bggIds: [CATAN, NOT_STORED] }]),
    );

    expect(report?.outcome).toBe("succeeded");
    expect(report?.skippedBggIds).toEqual([NOT_STORED]);
    expect(await storedTags()).toEqual([["organizer", CATAN, "Read-Rules"]]);
  });

  it("does not store a tag that equals the bgg_tag of a collection", async () => {
    await addCollection("example-cafe", "Collection:-Example-Cafe");

    await importTags(
      writeExport([
        { tag: "Collection:-Example-Cafe", bggIds: [CATAN] },
        { tag: "Read-Rules", bggIds: [CODENAMES] },
      ]),
    );

    expect(await storedTags()).toEqual([["organizer", CODENAMES, "Read-Rules"]]);
  });

  it("does not store a collection tag whose case differs from the bgg_tag", async () => {
    await addCollection("example-cafe", "Collection:-Example-Cafe");

    await importTags(
      writeExport([
        { tag: "COLLECTION:-example-cafe", bggIds: [CATAN] },
        { tag: "Read-Rules", bggIds: [CODENAMES] },
      ]),
    );

    expect(await storedTags()).toEqual([["organizer", CODENAMES, "Read-Rules"]]);
  });

  it("stores a Collection:- tag that no collection uses", async () => {
    await addCollection("example-cafe", "Collection:-Example-Cafe");

    await importTags(
      writeExport([
        { tag: "Collection:-Example-Cafe", bggIds: [CATAN] },
        { tag: "Collection:-Added-By-Hand", bggIds: [CODENAMES] },
      ]),
    );

    expect(await storedTags()).toEqual([["organizer", CODENAMES, "Collection:-Added-By-Hand"]]);
  });

  it("does not report a game as skipped when it has only collection tags", async () => {
    await addCollection("example-cafe", "Collection:-Example-Cafe");

    const report = await importTags(
      writeExport([{ tag: "Collection:-Example-Cafe", bggIds: [NOT_STORED] }]),
    );

    expect(report?.skippedBggIds).toEqual([]);
  });

  it("fails and keeps the old rows when the file belongs to another user", async () => {
    await db.insert(users).values({ username: "organizer" });
    await db.insert(gameTags).values({ username: "organizer", bggId: CATAN, tag: "Old-Tag" });

    const report = await importTags(
      writeExport([{ tag: "Read-Rules", bggIds: [CODENAMES] }], { username: "someone-else" }),
    );

    expect(report?.outcome).toBe("failed");
    expect(await storedTags()).toEqual([["organizer", CATAN, "Old-Tag"]]);
    const [run] = await db.select().from(syncRuns);
    expect(run).toMatchObject({ job: "tags", status: "failed" });
  });

  it("fails and keeps the old rows when the checksum does not match", async () => {
    await db.insert(users).values({ username: "organizer" });
    await db.insert(gameTags).values({ username: "organizer", bggId: CATAN, tag: "Old-Tag" });

    const report = await importTags(
      writeExport([{ tag: "Read-Rules", bggIds: [CODENAMES] }], { sha256: "0".repeat(64) }),
    );

    expect(report?.outcome).toBe("failed");
    expect(report?.error).toMatch(/damaged/);
    expect(await storedTags()).toEqual([["organizer", CATAN, "Old-Tag"]]);
  });

  it("accepts a file whose username differs from the configured one only in case", async () => {
    const report = await importTags(
      writeExport([{ tag: "Read-Rules", bggIds: [CATAN] }], { username: "ORGANIZER" }),
    );

    expect(report?.outcome).toBe("succeeded");
    expect(await storedTags()).toEqual([["organizer", CATAN, "Read-Rules"]]);
  });

  it("records a succeeded tags run", async () => {
    await importTags(writeExport([{ tag: "Read-Rules", bggIds: [CATAN] }]));

    const [run] = await db.select().from(syncRuns);
    expect(run).toMatchObject({ job: "tags", status: "succeeded" });
  });
});
