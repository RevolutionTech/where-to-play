import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { Clock, ExternalLink, Star, Trophy, Users } from "lucide-react";
import type { ReactNode } from "react";
import {
  collectionPlace,
  digitalPlatformPlace,
  FavoritePlaces,
} from "@/components/favorite-places";
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { mayKeepData, pageQueryKey, useAdmin } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

export const Route = createFileRoute("/games/$bggId")({
  component: GameDetailsPage,
  staticData: { showsCollectionRequest: true },
});

function isGameNotFound(error: Error) {
  return error instanceof RequestFailedError && error.status === 404;
}

function GameDetailsPage() {
  const { bggId } = Route.useParams();
  const admin = useAdmin();
  const game = useQuery({
    queryKey: pageQueryKey(admin, "game", bggId),
    queryFn: async () => {
      const input = { param: { bggId } };
      const response = admin
        ? await sendAsUser(admin.auth, (options) =>
            apiClient.api.admin.games[":bggId"].$get(input, options),
          )
        : await apiClient.api.games[":bggId"].$get(input);
      if (!response.ok) throw new RequestFailedError(response.status);
      return (await response.json()) as GameDetailsResponse;
    },
    // Keeps the public details on the screen while an admin's details of the same game load.
    placeholderData: (previousData, previousQuery) =>
      previousQuery &&
      previousQuery.queryKey.at(-1) === bggId &&
      mayKeepData(previousQuery.queryKey, admin)
        ? previousData
        : undefined,
    // A missing game stays missing, so only retry other errors.
    retry: (failureCount, error) => !isGameNotFound(error) && failureCount < 1,
  });

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <SiteHeader />
      {game.isPending ? (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading game">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : game.isError ? (
        <p role="alert" className="text-destructive">
          {isGameNotFound(game.error)
            ? "We could not find this game on BoardGameGeek."
            : "This game did not load. BoardGameGeek can be slow, so try again in a moment."}
        </p>
      ) : (
        <GameDetails game={game.data} />
      )}
    </main>
  );
}

type GameDetailsResponse = InferResponseType<(typeof apiClient.api.games)[":bggId"]["$get"], 200>;

function GameDetails({ game }: { game: GameDetailsResponse }) {
  const players = formatRange(game.minPlayers, game.maxPlayers);
  const playtime = formatRange(game.minPlaytimeMinutes, game.maxPlaytimeMinutes);

  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-6 sm:flex-row">
        {game.imageUrl ? (
          <img
            src={game.imageUrl}
            alt={`Box art for ${game.name}`}
            className="max-h-64 w-full rounded-lg bg-muted object-contain sm:w-56"
          />
        ) : null}
        <div className="flex flex-col gap-4">
          <h1 className="text-3xl font-bold tracking-tight">
            {game.name}
            {game.yearPublished ? (
              <span className="font-normal text-muted-foreground">{` (${game.yearPublished})`}</span>
            ) : null}
          </h1>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {players ? (
              <Fact icon={<Users />} label="Players">
                {players}
              </Fact>
            ) : null}
            {playtime ? (
              <Fact icon={<Clock />} label="Playtime">
                {playtime} min
              </Fact>
            ) : null}
            {game.bggRating ? (
              <Fact icon={<Star />} label="BGG rating">
                {game.bggRating.toFixed(1)}
              </Fact>
            ) : null}
            {game.bggRank ? (
              <Fact icon={<Trophy />} label="BGG rank">
                #{game.bggRank}
              </Fact>
            ) : null}
          </dl>
          <a
            href={game.bggUrl}
            target="_blank"
            rel="noreferrer"
            className="flex w-fit items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            View on BoardGameGeek
            <ExternalLink className="size-4" />
          </a>
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Where to play it</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PlacesToPlay game={game} />
        </CardContent>
      </Card>

      {game.description ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">About the game</h2>
          <p className="whitespace-pre-line text-muted-foreground">{game.description}</p>
        </section>
      ) : null}
    </article>
  );
}

function PlacesToPlay({ game }: { game: GameDetailsResponse }) {
  if (game.collections.length === 0 && game.digitalImplementations.length === 0) {
    return <p className="text-muted-foreground">No collections that we know of have this game.</p>;
  }

  const places = [
    ...game.collections.map(collectionPlace),
    ...game.digitalImplementations.map(digitalPlatformPlace),
  ];
  return <FavoritePlaces listKey={game.bggId}>{(list) => list(places)}</FavoritePlaces>;
}

function Fact(props: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-brand-teal [&>svg]:size-4" aria-hidden>
        {props.icon}
      </span>
      <dt className="sr-only">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

function formatRange(min: number | null, max: number | null) {
  if (min && max && min !== max) return `${min}–${max}`;
  return min || max ? String(min || max) : null;
}
