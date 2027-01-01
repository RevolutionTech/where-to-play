import { type QueryKey, skipToken, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useSession } from "@/components/session";
import { apiClient } from "@/lib/api";
import type { Auth } from "@/lib/auth";
import { sendAsUser } from "@/lib/send-as-user";

/** Starts the key of each query whose data only one user may see. */
export const ACCOUNT_QUERY_PREFIX = "account";

export function accountQueryKey(userId: string | null, ...key: unknown[]) {
  return [ACCOUNT_QUERY_PREFIX, userId, ...key];
}

export type Admin = { userId: string; auth: Auth };

/**
 * The signed-in admin, who is null for everybody else. "isSettled" is false until the session and
 * the server have said whether the user is an admin.
 */
export function useAdminCheck(): { admin: Admin | null; isSettled: boolean } {
  const session = useSession();
  const signedIn = session.status === "signedIn" ? session : null;
  const me = useQuery({
    queryKey: accountQueryKey(signedIn?.user.id ?? null, "me"),
    queryFn: signedIn
      ? async () => {
          const response = await sendAsUser(signedIn.auth, (options) =>
            apiClient.api.me.$get(undefined, options),
          );
          return (await response.json()) as InferResponseType<typeof apiClient.api.me.$get, 200>;
        }
      : skipToken,
  });
  return {
    admin: signedIn && me.data?.isAdmin ? { userId: signedIn.user.id, auth: signedIn.auth } : null,
    isSettled: signedIn ? !me.isPending : session.status !== "loading",
  };
}

/** The signed-in admin. Null for everybody else, and until the server confirms the admin. */
export function useAdmin(): Admin | null {
  return useAdminCheck().admin;
}

/** The key of page data. An admin's data is not the same as everybody's, so it has its own key. */
export function pageQueryKey(admin: Admin | null, ...key: unknown[]) {
  return admin ? accountQueryKey(admin.userId, ...key) : key;
}

/**
 * Whether data from the query with "previousKey" may stay on the screen while other data loads.
 * A query keeps its last data after the cache removes it, so an admin's data must not carry over
 * to anybody else.
 */
export function mayKeepData(previousKey: QueryKey, admin: Admin | null) {
  return previousKey[0] !== ACCOUNT_QUERY_PREFIX || previousKey[1] === admin?.userId;
}
