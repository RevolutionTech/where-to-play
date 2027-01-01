import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useCallback, useEffect, useState } from "react";
import { accountQueryKey } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import type { Auth } from "@/lib/auth";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

type AccountResponse = InferResponseType<(typeof apiClient.api.me)["bgg-account"]["$get"], 200>;

export type BggAccount = NonNullable<AccountResponse["account"]>;

/** How long to wait before we ask again for a list that BGG is still preparing. */
const RETRY_INTERVAL_MS = 3000;
// A time limit, not a number of tries, because each try also waits for the server.
const MAX_WAIT_MS = 60_000;

class ListNotReadyError extends Error {}

const accountKey = (userId: string) => accountQueryKey(userId, "bgg-account");

/** The linked BoardGameGeek account of the signed-in user, or null when there is none. */
export function useBggAccount(auth: Auth, userId: string) {
  return useQuery({
    queryKey: accountKey(userId),
    queryFn: async () => {
      const response = await sendAsUser(auth, (options) =>
        apiClient.api.me["bgg-account"].$get(undefined, options),
      );
      return (await response.json()) as AccountResponse;
    },
  });
}

function wait(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

type ListRequest = {
  userId: string;
  /** Links this username. Without it, the list of the linked account is read again. */
  username?: string;
  onSuccess?: () => void;
};

/**
 * Links an account or reads its list again, and asks again while BGG prepares the list. It stops
 * when the component that uses it unmounts, or when another user signs in.
 */
export function useBggListRequest(auth: Auth, userId: string) {
  const queryClient = useQueryClient();
  const [request, setRequest] = useState<ListRequest | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    // A request of an earlier user must not go out with the token of this one.
    if (!request || request.userId !== userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { username } = request;

    const readList = async () => {
      const deadline = Date.now() + MAX_WAIT_MS;
      while (true) {
        signal.throwIfAborted();
        // The two requests have different answer types, and both give an account.
        const response = await sendAsUser<Pick<Response, "ok" | "status" | "json">>(
          auth,
          (options) =>
            username === undefined
              ? apiClient.api.me["bgg-account"].refresh.$post(undefined, options)
              : apiClient.api.me["bgg-account"].$put({ json: { username } }, options),
        );
        if (response.status !== 202) return (await response.json()) as AccountResponse;
        if (Date.now() + RETRY_INTERVAL_MS >= deadline) throw new ListNotReadyError();
        await wait(RETRY_INTERVAL_MS, signal);
      }
    };

    const run = async () => {
      const answer = await readList();
      // An earlier read that finishes now would overwrite the new account.
      await queryClient.cancelQueries({ queryKey: accountKey(userId) });
      signal.throwIfAborted();
      queryClient.setQueryData(accountKey(userId), answer);
      setRequest(null);
      request.onSuccess?.();
    };

    run().catch((runError: Error) => {
      if (signal.aborted) return;
      // The account can be gone, because the user unlinked it on another device.
      if (runError instanceof RequestFailedError && runError.status === 404) {
        queryClient.invalidateQueries({ queryKey: accountKey(userId) });
      }
      setError(runError);
      setRequest(null);
    });
    return () => controller.abort();
  }, [request, auth, userId, queryClient]);

  const start = useCallback(
    (options: Omit<ListRequest, "userId"> = {}) => {
      setError(null);
      setRequest({ ...options, userId });
    },
    [userId],
  );

  return {
    start,
    isPending: request?.userId === userId,
    error,
  };
}

export function listRequestMessage(error: Error) {
  if (error instanceof ListNotReadyError) {
    return "BoardGameGeek is still preparing your list. Try again in a few minutes.";
  }
  if (error instanceof RequestFailedError && error.status === 404) {
    return "BoardGameGeek has no user with this username.";
  }
  if (error instanceof RequestFailedError && error.status === 502) {
    return "BoardGameGeek is not available. Try again later.";
  }
  return "That did not work. Try again.";
}

export function useUnlinkBggAccount(auth: Auth, userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await sendAsUser(auth, (options) =>
        apiClient.api.me["bgg-account"].$delete(undefined, options),
      );
    },
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: accountKey(userId) });
      queryClient.setQueryData<AccountResponse>(accountKey(userId), { account: null });
    },
  });
}
