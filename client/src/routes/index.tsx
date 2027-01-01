import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { Dices, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountControl } from "@/components/account-control";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { mayKeepData, pageQueryKey, useAdmin } from "@/lib/admin";
import { apiClient } from "@/lib/api";
import { RequestFailedError, sendAsUser } from "@/lib/send-as-user";

type GameSearch = {
  q?: string;
  expansions?: true;
  available?: true;
  page?: number;
};

const SEARCH_DELAY_MS = 300;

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
  const [searchText, setSearchText] = useState(search.q ?? "");

  // Follow the URL when it changes from outside the text box, for example on "Back".
  useEffect(() => {
    setSearchText((current) => (current.trim() === (search.q ?? "") ? current : (search.q ?? "")));
  }, [search.q]);

  useEffect(() => {
    const q = searchText.trim() || undefined;
    if (q === search.q) return;
    const timer = setTimeout(() => {
      navigate({ search: (previous) => ({ ...previous, q, page: undefined }), replace: true });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, search.q, navigate]);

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
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-brand-teal" />
          <Input
            type="search"
            aria-label="Search for a board game"
            placeholder="Search for a board game"
            className="h-11 pl-9 text-base"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            autoFocus
          />
        </div>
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

function FilterSwitch(props: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onCheckedChange} />
      <Label htmlFor={props.id}>{props.label}</Label>
    </div>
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

  if (games.isPending) {
    return (
      <ul className="flex flex-col gap-2" aria-label="Loading results">
        {Array.from({ length: 5 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
          <li key={index} className="flex items-center gap-4 rounded-lg p-2">
            <Skeleton className="size-16 rounded-md" />
            <Skeleton className="h-5 w-48" />
          </li>
        ))}
      </ul>
    );
  }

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
            <Link
              to="/games/$bggId"
              params={{ bggId: String(game.bggId) }}
              className="flex items-center gap-4 rounded-lg p-2 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <Thumbnail url={game.thumbnailUrl} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-medium">
                  {game.name}
                  {game.yearPublished ? (
                    <span className="font-normal text-muted-foreground">
                      {` (${game.yearPublished})`}
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-wrap gap-1">
                  {game.isExpansion ? <Badge variant="outline">Expansion</Badge> : null}
                  {game.placeCount > 0 ? (
                    <Badge>
                      {game.placeCount === 1 ? "At 1 place" : `At ${game.placeCount} places`}
                    </Badge>
                  ) : null}
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {pageCount > 1 ? (
        <nav className="flex items-center justify-between" aria-label="Pages">
          <Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {pageCount}
          </span>
          <Button variant="outline" disabled={page >= pageCount} onClick={() => goToPage(page + 1)}>
            Next
          </Button>
        </nav>
      ) : null}
    </section>
  );
}

function Thumbnail({ url }: { url: string | null }) {
  if (!url) {
    return (
      <div className="flex size-16 shrink-0 items-center justify-center rounded-md bg-muted">
        <Dices className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      className="size-16 shrink-0 rounded-md bg-muted object-contain"
    />
  );
}
