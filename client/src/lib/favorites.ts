import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useState } from "react";
import { useSession } from "@/components/session";
import { apiClient } from "@/lib/api";
import type { Auth } from "@/lib/auth";

export type Favorites = InferResponseType<typeof apiClient.api.me.favorites.$get, 200>;

/** A collection or a digital platform, which a user can make a favorite. */
export type Place =
  | { kind: "collection"; slug: string }
  | { kind: "digitalPlatform"; bggFamilyId: number };

export function isFavorite(favorites: Favorites, place: Place) {
  return place.kind === "collection"
    ? favorites.collectionSlugs.includes(place.slug)
    : favorites.digitalPlatformIds.includes(place.bggFamilyId);
}

function withFavorite(favorites: Favorites, place: Place, favorited: boolean): Favorites {
  const toggle = <Value>(values: Value[], value: Value) => {
    const others = values.filter((other) => other !== value);
    return favorited ? [...others, value] : others;
  };
  return place.kind === "collection"
    ? { ...favorites, collectionSlugs: toggle(favorites.collectionSlugs, place.slug) }
    : { ...favorites, digitalPlatformIds: toggle(favorites.digitalPlatformIds, place.bggFamilyId) };
}

type HttpAnswer = Pick<Response, "ok" | "status">;

class SessionRejectedError extends Error {}

/** Sends a request with the user's token. */
async function sendAsUser<Answer extends HttpAnswer>(
  auth: Auth,
  send: (options: { headers: Record<string, string> }) => Promise<Answer>,
) {
  const accessToken = await auth.getAccessToken();
  if (!accessToken) throw new Error("There is no access token.");

  const response = await send({ headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) {
    // The server does not accept the session, so it is of no more use.
    await auth.signOut();
    throw new SessionRejectedError();
  }
  if (!response.ok) throw new Error(`Favorites request failed with status ${response.status}`);
  return response;
}

function useFavoritesAccess() {
  const session = useSession();
  return {
    auth: session.status === "signedIn" ? session.auth : null,
    queryKey: ["favorites", session.status === "signedIn" ? session.user.id : null],
  };
}

function requireAuth(auth: Auth | null) {
  if (!auth) throw new Error("Only a signed-in user has favorites.");
  return auth;
}

/** The favorites of the signed-in user. It stays pending while nobody is signed in. */
export function useFavorites() {
  const { auth, queryKey } = useFavoritesAccess();
  return useQuery({
    queryKey,
    queryFn: async () => {
      const response = await sendAsUser(requireAuth(auth), (options) =>
        apiClient.api.me.favorites.$get(undefined, options),
      );
      return (await response.json()) as Favorites;
    },
    enabled: auth !== null,
    retry: (failureCount, error) => !(error instanceof SessionRejectedError) && failureCount < 1,
  });
}

// Changes run one at a time, so that the server gets them in the order of the clicks.
const changeScope = { id: "favorites" };

/** Changes one favorite at once, and undoes the change when the server does not save it. */
export function useSetFavorite() {
  const { auth, queryKey } = useFavoritesAccess();
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);

  const show = (place: Place, favorited: boolean) =>
    queryClient.setQueryData<Favorites>(queryKey, (favorites) =>
      favorites ? withFavorite(favorites, place, favorited) : undefined,
    );

  const mutation = useMutation({
    scope: changeScope,
    mutationFn: async ({ place, favorited }: { place: Place; favorited: boolean }) => {
      await sendAsUser<HttpAnswer>(requireAuth(auth), (options) => {
        const favorites = apiClient.api.me.favorites;
        if (place.kind === "collection") {
          const route = favorites.collections[":slug"];
          const input = { param: { slug: place.slug } };
          return favorited ? route.$put(input, options) : route.$delete(input, options);
        }
        const route = favorites["digital-platforms"][":bggFamilyId"];
        const input = { param: { bggFamilyId: String(place.bggFamilyId) } };
        return favorited ? route.$put(input, options) : route.$delete(input, options);
      });
    },
    onMutate: async ({ place, favorited }) => {
      setFailed(false);
      // An earlier read that finishes now would overwrite the change.
      await queryClient.cancelQueries({ queryKey });
      show(place, favorited);
    },
    onError: (_error, { place, favorited }) => {
      setFailed(true);
      show(place, !favorited);
    },
  });

  return {
    setFavorite: (place: Place, favorited: boolean) => mutation.mutate({ place, favorited }),
    failed,
  };
}

export function useDeleteFavorites() {
  const { auth, queryKey } = useFavoritesAccess();
  const queryClient = useQueryClient();
  return useMutation({
    scope: changeScope,
    mutationFn: async () => {
      await sendAsUser(requireAuth(auth), (options) =>
        apiClient.api.me.favorites.$delete(undefined, options),
      );
    },
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<Favorites>(queryKey, {
        collectionSlugs: [],
        digitalPlatformIds: [],
      });
    },
  });
}
