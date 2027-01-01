import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import {
  collectionPlace,
  digitalPlatformPlace,
  FavoritePlaces,
  PlacesSkeleton,
} from "@/components/favorite-places";
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { mayKeepData, pageQueryKey, useAdmin } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

export const Route = createFileRoute("/places/")({
  component: PlacesPage,
  staticData: { footerPrompt: "requestCollection" },
});

function PlacesPage() {
  const admin = useAdmin();
  const places = useQuery({
    queryKey: pageQueryKey(admin, "places"),
    queryFn: async () => {
      const response = admin
        ? await sendAsUser(admin.auth, (options) =>
            apiClient.api.admin.places.$get(undefined, options),
          )
        : await apiClient.api.places.$get();
      if (!response.ok) throw new RequestFailedError(response.status);
      return (await response.json()) as PlacesResponse;
    },
    // Keeps the public places on the screen while an admin's places load.
    placeholderData: (previousData, previousQuery) =>
      previousQuery && mayKeepData(previousQuery.queryKey, admin) ? previousData : undefined,
  });

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <SiteHeader />
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Places</h1>
        <p className="text-muted-foreground">
          Select the star of a place to make it a favorite. Favorites show first.
        </p>
      </header>
      {places.isPending ? (
        <PlacesSkeleton />
      ) : places.isError ? (
        <p role="alert" className="text-destructive">
          The places did not load. Reload the page to try again.
        </p>
      ) : (
        <PlaceCards places={places.data} />
      )}
    </main>
  );
}

type PlacesResponse = InferResponseType<typeof apiClient.api.places.$get, 200>;

function PlaceCards({ places }: { places: PlacesResponse }) {
  const sections = [
    { title: "Collections", places: places.collections.map(collectionPlace) },
    { title: "Digital platforms", places: places.digitalPlatforms.map(digitalPlatformPlace) },
  ].filter((section) => section.places.length > 0);

  if (sections.length === 0) {
    return <p className="text-muted-foreground">We do not know of any places yet.</p>;
  }

  return (
    <FavoritePlaces>
      {(list) => (
        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <Card key={section.title}>
              <CardHeader>
                <CardTitle>
                  <h2>{section.title}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent>{list(section.places)}</CardContent>
            </Card>
          ))}
        </div>
      )}
    </FavoritePlaces>
  );
}
