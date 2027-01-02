import { CircleQuestionMark } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

export function BestAtHelp() {
  const titleId = useId();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="About the Best at filter">
          <CircleQuestionMark aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-labelledby={titleId} collisionPadding={16}>
        <PopoverTitle id={titleId}>Best at</PopoverTitle>
        <p>
          This filter uses votes from BoardGameGeek users. A game is best at a number of players
          when “Best” gets more votes than “Recommended”, and more than “Not recommended”.
        </p>
        <p>A game can be best at more than one number of players, or at none.</p>
        <p>
          We leave out a game when fewer than 5 people voted on that number of players. A result
          with few votes is less reliable.
        </p>
      </PopoverContent>
    </Popover>
  );
}
