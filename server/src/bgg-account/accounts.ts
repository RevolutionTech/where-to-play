import { eq } from "drizzle-orm";
import { chunk } from "../chunk";
import type { Database } from "../db/client";
import { bggAccounts, wantToPlayGames } from "../db/schema";

const INSERT_BATCH_SIZE = 1000;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Every query here must filter by the user ID from the verified token. The server connects as the
// table owner, so row level security does not do this.

export async function findBggAccount(db: Database, userId: string) {
  const [account] = await db
    .select({
      username: bggAccounts.username,
      syncedAt: bggAccounts.syncedAt,
      gameCount: db.$count(wantToPlayGames, eq(wantToPlayGames.userId, userId)),
    })
    .from(bggAccounts)
    .where(eq(bggAccounts.userId, userId));
  return account ? { ...account, syncedAt: account.syncedAt.toISOString() } : null;
}

/** Links the user to the username, or replaces the link, and saves its list. */
export async function linkBggAccount(
  db: Database,
  userId: string,
  username: string,
  bggIds: number[],
) {
  await db.transaction(async (transaction) => {
    const syncedAt = new Date();
    await transaction
      .insert(bggAccounts)
      .values({ userId, username, syncedAt })
      .onConflictDoUpdate({ target: bggAccounts.userId, set: { username, syncedAt } });
    await replaceList(transaction, userId, bggIds);
  });
}

/** Saves a new list, unless the user unlinked or changed the username in the meantime. */
export async function updateWantToPlayList(
  db: Database,
  userId: string,
  username: string,
  bggIds: number[],
) {
  await db.transaction(async (transaction) => {
    // The lock makes an unlink or a relink wait until the new list is saved.
    const [account] = await transaction
      .select({ username: bggAccounts.username })
      .from(bggAccounts)
      .where(eq(bggAccounts.userId, userId))
      .for("update");
    if (account?.username !== username) return;
    await transaction
      .update(bggAccounts)
      .set({ syncedAt: new Date() })
      .where(eq(bggAccounts.userId, userId));
    await replaceList(transaction, userId, bggIds);
  });
}

export async function unlinkBggAccount(db: Database, userId: string) {
  // The list goes with the account.
  await db.delete(bggAccounts).where(eq(bggAccounts.userId, userId));
}

async function replaceList(transaction: Transaction, userId: string, bggIds: number[]) {
  await transaction.delete(wantToPlayGames).where(eq(wantToPlayGames.userId, userId));
  for (const batch of chunk(bggIds, INSERT_BATCH_SIZE)) {
    await transaction.insert(wantToPlayGames).values(batch.map((bggId) => ({ userId, bggId })));
  }
}
