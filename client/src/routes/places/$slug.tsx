import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { InferRequestType, InferResponseType } from "hono/client";
import { ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BestAtHelp } from "@/components/best-at-help";
import { BggAccountDialog } from "@/components/bgg-account-dialog";
import { CollectionFacts, FavoritePlaces } from "@/components/favorite-places";
import { FilterSwitch } from "@/components/filter-switch";
import { GameRow, GameRowsSkeleton } from "@/components/game-row";
import { PageButtons } from "@/components/page-buttons";
import { SearchInput } from "@/components/search-input";
import { useSession } from "@/components/session";
import { SignInDialog } from "@/components/sign-in-dialog";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useWantToPlayRefresh, WantToPlayStatus } from "@/components/want-to-play";
import { MAX_WEIGHT, MIN_WEIGHT, WeightFilter, type WeightRange } from "@/components/weight-filter";
import { accountQueryKey, useAdminCheck } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import type { Auth } from "@/lib/auth";
import { useBggAccount } from "@/lib/bgg-account";
import { type Collection, useCollection } from "@/lib/collection";
import { countOf } from "@/lib/count-of";
import { formatDate } from "@/lib/format-date";
import { formatRange } from "@/lib/format-range";
import { sendAsUser } from "@/lib/send-as-user";

type GamesSort = NonNullable<
  InferRequestType<(typeof apiClient.api.places)[":slug"]["games"]["$get"]>["query"]["sort"]
>;

// The select shows the sorts in this order.
const SORT_LABELS: Record<GamesSort, string> = {
  name: "Name",
  rating: "BGG rating",
  rank: "BGG rank",
  newest: "Newest",
  lightest: "Lightest",
  heaviest: "Heaviest",
};

type CollectionSearch = {
  q?: string;
  expansions?: true;
  players?: number;
  bestAt?: number;
  maxPlaytime?: number;
  minWeight?: number;
  maxWeight?: number;
  wantToPlay?: true;
  sort?: Exclude<GamesSort, "name">;
  page?: number;
};

const PLAYER_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const MAX_PLAYTIMES = [30, 45, 60, 90, 120, 180, 240];

/** The server refuses a larger number. */
const MAX_INTEGER = 2_147_483_647;

function wholeNumber(value: unknown, min: number) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= MAX_INTEGER ? number : undefined;
}

/** Returns undefined for the default sort and for an unknown one. */
function nonDefaultSort(value: unknown): CollectionSearch["sort"] {
  const isKnown = typeof value === "string" && Object.hasOwn(SORT_LABELS, value);
  return isKnown && value !== "name" ? (value as CollectionSearch["sort"]) : undefined;
}

function weightBound(value: unknown) {
  const number = Number(value);
  return number >= MIN_WEIGHT && number <= MAX_WEIGHT ? Math.round(number * 10) / 10 : undefined;
}

/** A bound at an end of the scale is left out, because it must not hide games with no weight. */
function weightRange(minValue: unknown, maxValue: unknown): WeightRange {
  const min = weightBound(minValue);
  const max = weightBound(maxValue);
  if (min !== undefined && max !== undefined && min > max) {
    return { minWeight: undefined, maxWeight: undefined };
  }
  return {
    minWeight: min === MIN_WEIGHT ? undefined : min,
    maxWeight: max === MAX_WEIGHT ? undefined : max,
  };
}

export const Route = createFileRoute("/places/$slug")({
  // Leave out default values, so that shared URLs stay short.
  validateSearch: (search: Record<string, unknown>): CollectionSearch => ({
    q: typeof search.q === "string" && search.q.trim() !== "" ? search.q.trim() : undefined,
    expansions: search.expansions === true || search.expansions === "true" ? true : undefined,
    players: wholeNumber(search.players, 1),
    bestAt: wholeNumber(search.bestAt, 1),
    maxPlaytime: wholeNumber(search.maxPlaytime, 1),
    ...weightRange(search.minWeight, search.maxWeight),
    wantToPlay: search.wantToPlay === true || search.wantToPlay === "true" ? true : undefined,
    sort: nonDefaultSort(search.sort),
    page: wholeNumber(search.page, 2),
  }),
  component: CollectionPage,
  staticData: { footerPrompt: "reportOutdatedCollection" },
});

function CollectionPage() {
  const { slug } = Route.useParams();
  const state = useCollection(slug);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <SiteHeader />
      {state.status === "loading" ? (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading collection">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : state.status === "notFound" ? (
        <p role="alert" className="text-destructive">
          We could not find this collection.
        </p>
      ) : state.status === "failed" ? (
        <p role="alert" className="text-destructive">
          This collection did not load. Reload the page to try again.
        </p>
      ) : (
        <>
          <CollectionHeader slug={slug} collection={state.collection} />
          <GameList slug={slug} collection={state.collection} />
        </>
      )}
    </main>
  );
}

function CollectionHeader({ slug, collection }: { slug: string; collection: Collection }) {
  const { lastImportedAt, websiteUrl, gameCount, expansionCount } = collection;
  const details = (
    <>
      <CollectionFacts collection={collection} />
      {websiteUrl ? (
        <a
          href={websiteUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Visit website
          <ExternalLink className="size-4" aria-hidden />
        </a>
      ) : null}
    </>
  );

  return (
    <header className="flex flex-col gap-3">
      <h1 className="text-3xl font-bold tracking-tight">{collection.name}</h1>
      <FavoritePlaces listKey={slug}>
        {(list) => list([{ place: { kind: "collection", slug }, name: collection.name, details }])}
      </FavoritePlaces>
      <p className="text-muted-foreground">
        {countOf(gameCount, "game")}
        {expansionCount > 0 ? ` and ${countOf(expansionCount, "expansion")}` : ""}
      </p>
      {lastImportedAt ? (
        <p className="text-sm text-muted-foreground">Last synced on {formatDate(lastImportedAt)}</p>
      ) : null}
    </header>
  );
}

function GameList({ slug, collection }: { slug: string; collection: Collection }) {
  const session = useSession();

  if (collection.gameCount + collection.expansionCount === 0) {
    return <p className="text-muted-foreground">We do not know of any games here yet.</p>;
  }
  if (session.status === "loading") return <GameRowsSkeleton label="Loading games" />;
  if (session.status === "unavailable") {
    return <p className="text-muted-foreground">The list of games is not available.</p>;
  }
  if (session.status === "signedOut") return <SignInPrompt auth={session.auth} />;
  return <SignedInGameList slug={slug} auth={session.auth} userId={session.user.id} />;
}

function SignInPrompt({ auth }: { auth: Auth }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border px-4 py-8 text-center">
      <p>Sign in to search and filter the games in this collection.</p>
      <Button size="lg" onClick={() => setDialogOpen(true)}>
        Sign in to see the games
      </Button>
      <SignInDialog
        auth={auth}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title="See the games in this collection"
        description="Sign in, then search and filter the games."
      />
    </div>
  );
}

type GamesResponse = InferResponseType<
  (typeof apiClient.api.places)[":slug"]["games"]["$get"],
  200
>;

function SignedInGameList({ slug, auth, userId }: { slug: string; auth: Auth; userId: string }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { admin, isSettled } = useAdminCheck();
  const page = search.page ?? 1;
  const wantToPlay = search.wantToPlay === true;
  const account = useBggAccount(auth, userId);
  // Undefined while the account loads.
  const bggAccount = account.data?.account;
  const listRefresh = useWantToPlayRefresh(auth, userId, (wantToPlay && bggAccount) || null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);

  // Each change of a filter starts at the first page again.
  const setFilter = (filter: Partial<CollectionSearch>, options?: { replace: boolean }) =>
    navigate({
      search: (previous) => ({ ...previous, ...filter, page: undefined }),
      ...options,
    });

  const collectionKey = accountQueryKey(userId, "collection-games", slug);
  const games = useQuery({
    queryKey: [
      ...collectionKey,
      search.q,
      search.expansions,
      search.players,
      search.bestAt,
      search.maxPlaytime,
      search.minWeight,
      search.maxWeight,
      search.sort,
      // A new list on the server can match other games.
      wantToPlay ? bggAccount?.syncedAt : false,
      page,
    ],
    queryFn: async () => {
      const input = {
        param: { slug },
        query: {
          q: search.q,
          expansions: search.expansions,
          players: search.players,
          bestAt: search.bestAt,
          maxPlaytime: search.maxPlaytime,
          minWeight: search.minWeight,
          maxWeight: search.maxWeight,
          wantToPlay: search.wantToPlay,
          sort: search.sort,
          page,
        },
      };
      const response = await sendAsUser(auth, (options) =>
        admin
          ? apiClient.api.admin.places[":slug"].games.$get(input, options)
          : apiClient.api.places[":slug"].games.$get(input, options),
      );
      return (await response.json()) as GamesResponse;
    },
    // Only an admin's URL has a private collection, so wait until we know which URL to use.
    // The server refuses the filter while no account is linked.
    enabled: isSettled && (!wantToPlay || Boolean(bggAccount)),
    // Keeps the last games on the screen while the next ones of the same collection load.
    placeholderData: (previousData, previousQuery) =>
      collectionKey.every((part, index) => previousQuery?.queryKey[index] === part)
        ? previousData
        : undefined,
  });

  return (
    <div className="flex flex-col gap-4">
      <SearchInput
        label="Search this collection"
        value={search.q}
        onSearch={(q) => setFilter({ q }, { replace: true })}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <NumberFilter
          id="players"
          label="Players"
          choices={PLAYER_COUNTS}
          choiceLabel={(count) => String(count)}
          value={search.players}
          onChange={(players) => setFilter({ players })}
        />
        <NumberFilter
          id="best-at"
          label="Best at"
          choices={PLAYER_COUNTS}
          choiceLabel={(count) => countOf(count, "player")}
          value={search.bestAt}
          onChange={(bestAt) => setFilter({ bestAt })}
          help={<BestAtHelp />}
        />
        <NumberFilter
          id="max-playtime"
          label="Maximum playtime"
          choices={MAX_PLAYTIMES}
          choiceLabel={(minutes) => `${minutes} min`}
          value={search.maxPlaytime}
          onChange={(maxPlaytime) => setFilter({ maxPlaytime })}
        />
        <WeightFilter
          minWeight={search.minWeight}
          maxWeight={search.maxWeight}
          onCommit={(range) => setFilter(range)}
        />
        <div className="flex items-center gap-2">
          <Label htmlFor="sort">Sort by</Label>
          <NativeSelect
            id="sort"
            value={search.sort ?? "name"}
            onChange={(event) => setFilter({ sort: nonDefaultSort(event.target.value) })}
          >
            {Object.entries(SORT_LABELS).map(([sort, label]) => (
              <NativeSelectOption key={sort} value={sort}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <FilterSwitch
          id="expansions"
          label="Include expansions"
          checked={search.expansions === true}
          onCheckedChange={(checked) => setFilter({ expansions: checked || undefined })}
        />
        <FilterSwitch
          id="want-to-play"
          label="Want to Play"
          checked={wantToPlay}
          onCheckedChange={(checked) => {
            if (checked && bggAccount === null) setLinkDialogOpen(true);
            else setFilter({ wantToPlay: checked || undefined });
          }}
        />
      </div>
      <BggAccountDialog
        auth={auth}
        userId={userId}
        open={linkDialogOpen}
        onOpenChange={setLinkDialogOpen}
        onLinked={() => {
          setLinkDialogOpen(false);
          setFilter({ wantToPlay: true });
        }}
      />
      {wantToPlay && bggAccount ? (
        <WantToPlayStatus account={bggAccount} refresh={listRefresh} />
      ) : null}

      {wantToPlay && bggAccount === null ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border px-4 py-8 text-center">
          <p>Link your BoardGameGeek account to see the games that you want to play.</p>
          <Button size="lg" onClick={() => setLinkDialogOpen(true)}>
            Link BoardGameGeek account
          </Button>
        </div>
      ) : wantToPlay && !bggAccount && account.isError ? (
        <p role="alert" className="text-destructive">
          Your BoardGameGeek account did not load. Reload the page to try again.
        </p>
      ) : games.isPending ? (
        <GameRowsSkeleton label="Loading games" />
      ) : games.isError ? (
        <p role="alert" className="text-destructive">
          The games did not load. Reload the page to try again.
        </p>
      ) : games.data.total === 0 ? (
        <p className="text-muted-foreground">
          {wantToPlay
            ? `No games here match your Want to Play list and filters.${
                search.expansions ? "" : " Expansions are hidden."
              }`
            : "No games match these filters."}
        </p>
      ) : (
        <section className="flex flex-col gap-4" aria-busy={games.isPlaceholderData}>
          <p className="text-sm text-muted-foreground">{countOf(games.data.total, "result")}</p>
          <ul className="flex flex-col gap-1">
            {games.data.results.map((game) => (
              <li key={game.bggId} data-testid={`collection-game-${game.bggId}`}>
                <GameRow game={game}>
                  <GameFacts game={game} />
                </GameRow>
              </li>
            ))}
          </ul>
          <PageButtons
            page={page}
            pageCount={Math.ceil(games.data.total / games.data.pageSize)}
            onPageChange={(newPage) =>
              navigate({
                search: (previous) => ({
                  ...previous,
                  page: newPage > 1 ? newPage : undefined,
                }),
              })
            }
          />
        </section>
      )}
    </div>
  );
}

function NumberFilter(props: {
  id: string;
  label: string;
  choices: number[];
  choiceLabel: (choice: number) => string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  help?: ReactNode;
}) {
  // A shared URL can have a number that is not a usual choice.
  const choices =
    props.value === undefined || props.choices.includes(props.value)
      ? props.choices
      : [...props.choices, props.value].sort((a, b) => a - b);
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      <NativeSelect
        id={props.id}
        value={props.value ?? ""}
        onChange={(event) => props.onChange(Number(event.target.value) || undefined)}
      >
        <NativeSelectOption value="">Any</NativeSelectOption>
        {choices.map((choice) => (
          <NativeSelectOption key={choice} value={choice}>
            {props.choiceLabel(choice)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {props.help}
    </div>
  );
}

function GameFacts({ game }: { game: GamesResponse["results"][number] }) {
  const players = formatRange(game.minPlayers, game.maxPlayers);
  const playtime = formatRange(game.minPlaytimeMinutes, game.maxPlaytimeMinutes);
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {game.isExpansion ? <Badge variant="outline">Expansion</Badge> : null}
      {players ? <span>{players === "1" ? "1 player" : `${players} players`}</span> : null}
      {playtime ? <span>{playtime} min</span> : null}
      {game.bggRating ? <span>BGG rating {game.bggRating.toFixed(1)}</span> : null}
      {game.weight ? <span>Weight {game.weight.toFixed(1)}</span> : null}
    </span>
  );
}
