import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { Auth } from "@/lib/auth";
import { type BggAccount, useBggListRequest } from "@/lib/bgg-account";
import { formatDate } from "@/lib/format-date";

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * The date of the list that the filter uses. It reads an old list again once, without a click.
 * "account" is null while the filter is off or nothing is linked.
 */
export function useWantToPlayRefresh(auth: Auth, userId: string, account: BggAccount | null) {
  const refresh = useBggListRequest(auth, userId);
  const refreshedForUser = useRef<string>(undefined);
  const isOld = account !== null && Date.now() - Date.parse(account.syncedAt) > STALE_AFTER_MS;

  useEffect(() => {
    if (!isOld || refreshedForUser.current === userId) return;
    refreshedForUser.current = userId;
    refresh.start();
  }, [isOld, userId, refresh.start]);

  return refresh;
}

export function WantToPlayStatus({
  account,
  refresh,
}: {
  account: BggAccount;
  refresh: ReturnType<typeof useBggListRequest>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span>Your Want to Play list from {formatDate(account.syncedAt)}.</span>
      <Button
        variant="link"
        className="h-auto p-0"
        disabled={refresh.isPending}
        onClick={() => refresh.start()}
      >
        Refresh
      </Button>
      <span role="status">
        {refresh.isPending
          ? "Updating your list…"
          : refresh.error
            ? "We could not update it from BoardGameGeek."
            : null}
      </span>
    </div>
  );
}
