import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";

export function FavoriteButton(props: {
  placeName: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      // The negative margin keeps the button from making its row taller than the text.
      className="-my-1 shrink-0 text-muted-foreground aria-pressed:text-amber-500"
      aria-label={`Add ${props.placeName} to favorites`}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      <Star className={props.pressed ? "size-5 fill-current" : "size-5"} />
    </Button>
  );
}
