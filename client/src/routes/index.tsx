import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { AccountControl } from "@/components/account-control";
import { FilterSwitch } from "@/components/filter-switch";
import { GameRow, GameRowsSkeleton } from "@/components/game-row";
import { PageButtons } from "@/components/page-buttons";
import { SearchInput } from "@/components/search-input";
import { Badge } from "@/components/ui/badge";
import { mayKeepData, pageQueryKey, useAdmin } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

type GameSearch = {
  q?: string;
  expansions?: true;
  available?: true;
  page?: number;
};

export const Route = createFileRoute("/")({
  // Leave out default values, so that shared URLs stay short.
  validateSearch: (search: Record<string, unknown>): GameSearch => ({
    q: typeof search.q === "string" && search.q.trim() !== "" ? search.q.trim() : undefined,
    expansions: search.expansions === true || search.expansions === "true" ? true : undefined,
    available: search.available === true || search.available === "true" ? true : undefined,
    page:
      Number.isInteger(search.page) && Number(search.page) > 1 ? Number(search.page) : undefined,
  }),
  component: GameSearchPage,
});

function GameSearchPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <main className="relative mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <div className="absolute top-3 right-4">
        <AccountControl />
      </div>
      <header className="flex flex-col items-center gap-2 text-center">
        <img src="/logo.png" alt="" className="size-24 sm:size-28" />
        <h1 className="text-4xl font-bold tracking-tight text-brand-navy sm:text-5xl">
          Where to Play
        </h1>
        <p className="text-muted-foreground">
          Find a board game, then see the cafes and conventions that have it.
        </p>
        <Link
          to="/places"
          className="text-sm font-medium text-brand-teal underline underline-offset-4"
        >
          Browse all places
        </Link>
      </header>

      <div className="flex flex-col gap-4">
        <SearchInput
          label="Search for a board game"
          value={search.q}
          onSearch={(q) =>
            navigate({ search: (previous) => ({ ...previous, q, page: undefined }), replace: true })
          }
          autoFocus
        />
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <FilterSwitch
            id="available"
            label="Only games in a collection"
            checked={search.available === true}
            onCheckedChange={(checked) =>
              navigate({
                search: (previous) => ({
                  ...previous,
                  available: checked || undefined,
                  page: undefined,
                }),
              })
            }
          />
          <FilterSwitch
            id="expansions"
            label="Include expansions"
            checked={search.expansions === true}
            onCheckedChange={(checked) =>
              navigate({
                search: (previous) => ({
                  ...previous,
                  expansions: checked || undefined,
                  page: undefined,
                }),
              })
            }
          />
        </div>
      </div>

      {search.q ? <SearchResults search={{ ...search, q: search.q }} /> : null}
    </main>
  );
}

type SearchResponse = InferResponseType<typeof apiClient.api.games.$get, 200>;

function SearchResults({ search }: { search: GameSearch & { q: string } }) {
  const navigate = useNavigate({ from: Route.fullPath });
  const page = search.page ?? 1;
  const admin = useAdmin();
  const games = useQuery({
    queryKey: pageQueryKey(admin, "games", search.q, search.expansions, search.available, page),
    queryFn: async () => {
      const input = {
        query: {
          q: search.q,
          expansions: search.expansions,
          available: search.available,
          page,
        },
      };
      const response = admin
        ? await sendAsUser(admin.auth, (options) => apiClient.api.admin.games.$get(input, options))
        : await apiClient.api.games.$get(input);
      if (!response.ok) throw new RequestFailedError(response.status);
      return (await response.json()) as SearchResponse;
    },
    // Keeps the last results on the screen while the next ones load.
    placeholderData: (previousData, previousQuery) =>
      previousQuery && mayKeepData(previousQuery.queryKey, admin) ? previousData : undefined,
  });

  if (games.isPending) return <GameRowsSkeleton label="Loading results" />;

  if (games.isError) {
    return (
      <p role="alert" className="text-center text-destructive">
        The search did not work. BoardGameGeek can be slow, so try again in a moment.
      </p>
    );
  }

  const { results, total, pageSize } = games.data;
  if (results.length === 0) {
    return (
      <p className="text-center text-muted-foreground">
        No games match “{search.q}”{search.available ? " in the collections we know about" : ""}.
      </p>
    );
  }

  const pageCount = Math.ceil(total / pageSize);
  const goToPage = (newPage: number) =>
    navigate({ search: (previous) => ({ ...previous, page: newPage > 1 ? newPage : undefined }) });

  return (
    <section className="flex flex-col gap-4" aria-busy={games.isPlaceholderData}>
      <p className="text-sm text-muted-foreground">{total === 1 ? "1 game" : `${total} games`}</p>
      <ul className="flex flex-col gap-1">
        {results.map((game) => (
          <li key={game.bggId} data-testid={`search-result-${game.bggId}`}>
            <GameRow game={game}>
              <span className="flex flex-wrap gap-1">
                {game.isExpansion ? <Badge variant="outline">Expansion</Badge> : null}
                {game.placeCount > 0 ? (
                  <Badge>
                    {game.placeCount === 1 ? "At 1 place" : `At ${game.placeCount} places`}
                  </Badge>
                ) : null}
              </span>
            </GameRow>
          </li>
        ))}
      </ul>
      <PageButtons page={page} pageCount={pageCount} onPageChange={goToPage} />
    </section>
  );
}
