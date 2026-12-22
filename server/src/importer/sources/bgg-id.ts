/**
 * Reads a BGG ID from a number, a string with one, or a link to the game's BGG page.
 * Sources use 0, null, or a blank string when a game has no BGG ID.
 */
export function toBggId(value: unknown): number | null {
  const text = typeof value === "string" ? value.trim() : value;
  const id =
    typeof text === "string"
      ? (text.match(/^\d+$/)?.[0] ??
        text.match(/boardgamegeek\.com\/boardgame(?:expansion)?\/(\d+)/)?.[1])
      : text;
  const bggId = Number(id);
  return Number.isInteger(bggId) && bggId > 0 ? bggId : null;
}
