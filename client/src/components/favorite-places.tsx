import { Link } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { Coffee, House, Lock, type LucideIcon, Monitor, Ticket } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FavoriteButton } from "@/components/favorite-button";
import { useSession } from "@/components/session";
import { SignInDialog } from "@/components/sign-in-dialog";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { apiClient } from "@/lib/api";
import { digitalPlatformUrl } from "@/lib/digital-platforms";
import {
  type Favorites,
  isFavorite,
  type Place,
  useFavorites,
  useSetFavorite,
} from "@/lib/favorites";

type PlacesResponse = InferResponseType<typeof apiClient.api.places.$get, 200>;
type Collection = PlacesResponse["collections"][number];
type DigitalPlatform = PlacesResponse["digitalPlatforms"][number];

type CollectionKind = Collection["kind"];

const collectionKinds: Record<
  CollectionKind,
  { label: string; icon: LucideIcon; badgeClassName: string }
> = {
  cafe: { label: "Cafe", icon: Coffee, badgeClassName: "bg-cafe text-cafe-foreground" },
  convention: {
    label: "Convention",
    icon: Ticket,
    badgeClassName: "bg-convention text-convention-foreground",
  },
  individual: {
    label: "Personal collection",
    icon: House,
    badgeClassName: "bg-individual text-individual-foreground",
  },
};

type ListedPlace = { place: Place; name: string; details: ReactNode };

export function collectionPlace(collection: Collection): ListedPlace {
  return {
    place: { kind: "collection", slug: collection.slug },
    name: collection.name,
    details: <CollectionDetails collection={collection} />,
  };
}

export function digitalPlatformPlace({ bggFamilyId, name }: DigitalPlatform): ListedPlace {
  return {
    place: { kind: "digitalPlatform", bggFamilyId },
    name,
    details: <DigitalImplementation platform={name} />,
  };
}

export function PlacesSkeleton() {
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Loading places">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

type FavoritePlacesProps = {
  /**
   * Renders the page's lists with the "list" function that it gets. All lists share one set of
   * messages about favorites and one sign-in dialog.
   */
  children: (list: (places: ListedPlace[]) => ReactNode) => ReactNode;
};

/** Lists of places with a star for each place. Favorites come first in each list. */
export function FavoritePlaces({
  listKey,
  children,
}: FavoritePlacesProps & {
  /** The lists start in a new order when this changes. */
  listKey?: string | number;
}) {
  const session = useSession();
  const favorites = useFavorites();

  // Wait for the first answer, so that the order does not change after the list shows. A later
  // retry must not hide the list again.
  if (session.status === "loading" || (session.status === "signedIn" && !favorites.isFetched)) {
    return <PlacesSkeleton />;
  }

  // New lists for each user too, so that each one starts in its own order.
  const userId = session.status === "signedIn" ? session.user.id : null;
  return (
    <LoadedPlaces key={`${listKey}:${userId}`} favorites={favorites.data}>
      {children}
    </LoadedPlaces>
  );
}

function LoadedPlaces({
  favorites,
  children,
}: FavoritePlacesProps & {
  /** Undefined when nobody is signed in, or when the favorites did not load. */
  favorites: Favorites | undefined;
}) {
  const session = useSession();
  const { setFavorite, failed } = useSetFavorite();
  const [signInOpen, setSignInOpen] = useState(false);
  // The order uses the favorites from when the list appeared, so that a row does not move away
  // from the pointer when the user selects its star.
  const [favoritesForOrder] = useState(favorites);

  // With no answer from the server, a star could not say whether the place is a favorite.
  const loadFailed = session.status === "signedIn" && favorites === undefined;

  const isFirst = ({ place }: ListedPlace) =>
    favoritesForOrder !== undefined && isFavorite(favoritesForOrder, place);

  const list = (places: ListedPlace[]) => (
    <ul className="flex flex-col gap-3">
      {[...places.filter(isFirst), ...places.filter((place) => !isFirst(place))].map(
        ({ place, name, details }) => {
          const favorited = favorites !== undefined && isFavorite(favorites, place);
          const key = place.kind === "collection" ? place.slug : place.bggFamilyId;
          return (
            <li
              key={key}
              data-testid={place.kind === "collection" ? `collection-${place.slug}` : undefined}
              className="flex items-center gap-2"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{details}</div>
              {loadFailed || session.status === "unavailable" ? null : (
                <FavoriteButton
                  placeName={name}
                  pressed={favorited}
                  onClick={() =>
                    session.status === "signedIn"
                      ? setFavorite(place, !favorited)
                      : setSignInOpen(true)
                  }
                />
              )}
            </li>
          );
        },
      )}
    </ul>
  );

  return (
    <div className="flex flex-col gap-3">
      {loadFailed ? (
        <p role="alert" className="text-sm text-destructive">
          Your favorites did not load. Reload the page to try again.
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          We could not save your favorite. Try again.
        </p>
      ) : null}
      {children(list)}
      {session.status === "signedOut" ? (
        <SignInDialog auth={session.auth} open={signInOpen} onOpenChange={setSignInOpen} />
      ) : null}
    </div>
  );
}

function CollectionDetails({ collection }: { collection: Collection }) {
  return (
    <>
      <Link
        to="/places/$slug"
        params={{ slug: collection.slug }}
        className="font-medium underline-offset-4 hover:underline"
      >
        {collection.name}
      </Link>
      <CollectionFacts collection={collection} />
    </>
  );
}

/** What a list of places and the page of a collection say about a collection after its name. */
export function CollectionFacts({ collection }: { collection: Collection }) {
  return (
    <>
      {collection.isPrivate ? (
        <Badge variant="outline">
          <Lock aria-hidden />
          Private
        </Badge>
      ) : null}
      <CollectionKindBadge kind={collection.kind} />
      {collection.city ? (
        <span className="text-sm text-muted-foreground">
          {collection.city}, {collection.country}
        </span>
      ) : null}
    </>
  );
}

function DigitalImplementation({ platform }: { platform: string }) {
  const url = digitalPlatformUrl(platform);
  return (
    <>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline-offset-4 hover:underline"
        >
          {platform}
        </a>
      ) : (
        <span className="font-medium">{platform}</span>
      )}
      <Badge className="bg-digital text-digital-foreground">
        <Monitor aria-hidden />
        Digital
      </Badge>
    </>
  );
}

function CollectionKindBadge({ kind }: { kind: CollectionKind }) {
  const { label, icon: Icon, badgeClassName } = collectionKinds[kind];
  return (
    <Badge className={badgeClassName}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}
