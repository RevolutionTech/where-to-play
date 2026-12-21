import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { BggClient } from "../src/bgg/client";
import type { SyncJobName, SyncJobReport } from "../src/bgg-sync/run-job";
import { ALL_SYNC_JOBS, DEFAULT_THINGS_LIMIT, syncBgg } from "../src/bgg-sync/sync-bgg";
import { createDatabase } from "../src/db/client";

const { values: args } = parseArgs({
  options: {
    job: { type: "string", multiple: true },
    limit: { type: "string", default: String(DEFAULT_THINGS_LIMIT) },
  },
});

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

const jobs = (args.job ?? ALL_SYNC_JOBS).map((job) => {
  if (!ALL_SYNC_JOBS.includes(job as SyncJobName)) {
    throw new Error(`Unknown job ${job}. Use ${ALL_SYNC_JOBS.join(", ")}.`);
  }
  return job as SyncJobName;
});
const thingsLimit = Number(args.limit);
if (!Number.isInteger(thingsLimit) || thingsLimit < 1) {
  throw new Error("--limit must be a positive whole number.");
}

const apiToken = requiredEnv("BGG_API_TOKEN");
const { BGG_USERNAME: bggUsername, BGG_PASSWORD: bggPassword } = process.env;
const credentials =
  bggUsername && bggPassword ? { username: bggUsername, password: bggPassword } : undefined;

const db = createDatabase(requiredEnv("DATABASE_URL"));
let reports: SyncJobReport[];
try {
  reports = await syncBgg({
    db,
    bgg: new BggClient({ apiToken, credentials }),
    username: requiredEnv("BGG_SYNC_USERNAME"),
    privateInfo: credentials !== undefined,
    secrets: [apiToken, bggPassword ?? ""],
    thingsLimit,
    jobs,
  });
} finally {
  await db.$client.end();
}

const summary = formatSummary(reports, credentials !== undefined);
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exitCode = reports.some((report) => report.outcome === "failed") ? 1 : 0;

function formatSummary(reports: SyncJobReport[], privateInfo: boolean) {
  const lines = [
    `## BGG sync${privateInfo ? " (with private info)" : ""}`,
    "",
    "| Job | Outcome | Counts | Skipped BGG IDs |",
    "| --- | --- | --- | --- |",
    ...reports.map(
      (report) =>
        `| ${report.job} | ${report.outcome} | ${Object.entries(report.counts)
          .map(([name, count]) => `${name}: ${count}`)
          .join(", ")} | ${report.skippedBggIds.length} |`,
    ),
    "",
  ];
  for (const report of reports) {
    if (report.error) lines.push(`- ${report.job}: ${report.error}`);
    if (report.skippedBggIds.length > 0) {
      lines.push(`- ${report.job} skipped BGG IDs: ${report.skippedBggIds.join(", ")}`);
    }
  }
  return lines.join("\n");
}
