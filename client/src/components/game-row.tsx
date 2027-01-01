import { Link } from "@tanstack/react-router";
import { Dices } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

type ListedGame = {
  bggId: number;
  name: string;
  yearPublished: number | null;
  thumbnailUrl: string | null;
};

/** One game in a list, as a link to its page. "children" shows below the name. */
export function GameRow({ game, children }: { game: ListedGame; children: ReactNode }) {
  return (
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
            <span className="font-normal text-muted-foreground">{` (${game.yearPublished})`}</span>
          ) : null}
        </span>
        {children}
      </div>
    </Link>
  );
}

export function GameRowsSkeleton({ label }: { label: string }) {
  return (
    <ul className="flex flex-col gap-2" aria-label={label}>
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
