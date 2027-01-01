import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { mayKeepData, pageQueryKey, useAdminCheck } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

export type Collection = InferResponseType<(typeof apiClient.api.places)[":slug"]["$get"], 200>;

export type CollectionState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "failed" }
  | { status: "loaded"; collection: Collection };

function isCollectionNotFound(error: Error | null) {
  return error instanceof RequestFailedError && error.status === 404;
}

export function useCollection(slug: string): CollectionState {
  const { admin, isSettled } = useAdminCheck();
  const query = useQuery({
    queryKey: pageQueryKey(admin, "collection", slug),
    queryFn: async () => {
      const input = { param: { slug } };
      const response = admin
        ? await sendAsUser(admin.auth, (options) =>
            apiClient.api.admin.places[":slug"].$get(input, options),
          )
        : await apiClient.api.places[":slug"].$get(input);
      if (!response.ok) throw new RequestFailedError(response.status);
      return (await response.json()) as Collection;
    },
    // Keeps the public details on the screen while an admin's details of the same collection load.
    placeholderData: (previousData, previousQuery) =>
      previousQuery &&
      previousQuery.queryKey.at(-1) === slug &&
      mayKeepData(previousQuery.queryKey, admin)
        ? previousData
        : undefined,
    retry: (failureCount, error) => !isCollectionNotFound(error) && failureCount < 1,
  });

  const notFound = isCollectionNotFound(query.error);
  if (query.data && !notFound) return { status: "loaded", collection: query.data };
  // The public routes do not know a private collection, so an error can be wrong until we know
  // that the user is not an admin.
  if (!query.isError || !isSettled) return { status: "loading" };
  return { status: notFound ? "notFound" : "failed" };
}
