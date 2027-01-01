import { Button } from "@/components/ui/button";

export function PageButtons(props: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}) {
  const { page, pageCount, onPageChange } = props;
  // A shared URL can name a page after the last one, which needs a way back.
  if (pageCount <= 1 && page <= 1) return null;

  return (
    <nav className="flex items-center justify-between" aria-label="Pages">
      <Button
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPageChange(Math.min(page - 1, pageCount))}
      >
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page} of {pageCount}
      </span>
      <Button variant="outline" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
        Next
      </Button>
    </nav>
  );
}
