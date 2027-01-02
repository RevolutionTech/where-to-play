import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import {
  collectionPlace,
  digitalPlatformPlace,
  FavoritePlaces,
  PlacesSkeleton,
} from "@/components/favorite-places";
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { mayKeepData, pageQueryKey, useAdmin } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

type PlacesSearch = {
  country?: string;
};

export const Route = createFileRoute("/places/")({
  validateSearch: (search: Record<string, unknown>): PlacesSearch => ({
    country:
      typeof search.country === "string" && search.country.trim() !== ""
        ? search.country.trim()
        : undefined,
  }),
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
  const { country } = Route.useSearch();
  const collections = country
    ? places.collections.filter((collection) => collection.country === country)
    : places.collections;
  // The page still shows the Collections card when the filter leaves no collection in it.
  const sections = [
    {
      title: "Collections",
      isShown: places.collections.length > 0,
      filter: <CountryFilter collections={places.collections} />,
      places: collections.map(collectionPlace),
      emptyMessage: `We do not know of any collections in ${country}.`,
    },
    {
      title: "Digital platforms",
      isShown: places.digitalPlatforms.length > 0,
      places: places.digitalPlatforms.map(digitalPlatformPlace),
    },
  ].filter((section) => section.isShown);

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
              <CardContent className="flex flex-col gap-4">
                {section.filter}
                {section.places.length > 0 ? (
                  list(section.places)
                ) : (
                  <p className="text-muted-foreground">{section.emptyMessage}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </FavoritePlaces>
  );
}

function CountryFilter({ collections }: { collections: PlacesResponse["collections"] }) {
  const { country } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // The country in the URL is an option even with no collection, so that the select can show it.
  const countries = [
    ...new Set(
      [...collections.map((collection) => collection.country), country].filter(
        (name) => name !== null && name !== undefined,
      ),
    ),
  ].sort((first, second) => first.localeCompare(second));

  if (countries.length === 0) return null;

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="country">Country</Label>
      <NativeSelect
        id="country"
        value={country ?? ""}
        onChange={(event) =>
          navigate({
            search: (previous) => ({ ...previous, country: event.target.value || undefined }),
          })
        }
      >
        <NativeSelectOption value="">Any</NativeSelectOption>
        {countries.map((name) => (
          <NativeSelectOption key={name} value={name}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}
