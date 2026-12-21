import { eq } from "drizzle-orm";
import type { Database } from "../db/client";
import { syncRuns } from "../db/schema";

export type SyncJobName = "collection" | "plays" | "things" | "tags";

export type SyncJobOutcome = {
  /** Counts for the summary, such as `{ items: 1537 }`. */
  counts: Record<string, number>;
  /** BGG IDs that the job could not store, because BGG does not return them as a game. */
  skippedBggIds: number[];
};

export type SyncJobReport = SyncJobOutcome & {
  job: SyncJobName;
  outcome: "succeeded" | "failed";
  error?: string;
};

const MAX_ERROR_LENGTH = 500;

/**
 * Records the job in `bgg.sync_runs`. The row is `running` until the job's data is committed.
 * A failure is recorded and returned, so the next job still runs.
 */
export async function runSyncJob(
  db: Database,
  job: SyncJobName,
  secrets: string[],
  work: () => Promise<SyncJobOutcome>,
): Promise<SyncJobReport> {
  console.log(`Syncing ${job}...`);
  let runId: number | undefined;
  try {
    // Not in the job's transaction, so the row stays when the job rolls back.
    const [run] = await db
      .insert(syncRuns)
      .values({ job, status: "running" })
      .returning({ id: syncRuns.id });
    if (!run) throw new Error("The sync run row was not saved.");
    runId = run.id;
    const outcome = await work();
    await db
      .update(syncRuns)
      .set({ status: "succeeded", finishedAt: new Date() })
      .where(eq(syncRuns.id, runId));
    return { job, outcome: "succeeded", ...outcome };
  } catch (error) {
    const message = describeError(error, secrets);
    console.error(`The ${job} sync failed: ${message}`);
    if (runId !== undefined) {
      await db
        .update(syncRuns)
        .set({ status: "failed", finishedAt: new Date(), error: message })
        .where(eq(syncRuns.id, runId))
        .catch((updateError) => console.error(describeError(updateError, secrets)));
    }
    return { job, outcome: "failed", error: message, counts: {}, skippedBggIds: [] };
  }
}

/**
 * Error messages go to a table that other apps read, and to public workflow logs. They must
 * hold no secret, and no URL query string.
 */
export function describeError(error: unknown, secrets: string[]) {
  let message = error instanceof Error ? error.message : String(error);
  message = message.replace(/https?:\/\/[^\s"')]+/g, (url) => url.split("?")[0] ?? "");
  for (const secret of secrets) {
    if (secret) message = message.split(secret).join("[hidden]");
  }
  message = message.replace(/(cookie|bearer|authorization)[:=\s]+\S+/gi, "$1 [hidden]");
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}...` : message;
}
