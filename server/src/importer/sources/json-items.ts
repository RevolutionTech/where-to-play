import type { JsonCondition } from "../../db/schema";
import { toBggId } from "./bgg-id";
import type { SourceGame } from "./index";

export const PAGE_GAP_MS = 1000;
// Stops an API that never ends its pages, for example one that ignores the page parameter.
export const MAX_PAGES = 500;

export function valueAt(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** Returns the array of items at the path, or the body itself when there is no path. */
export function itemsAt(body: unknown, path: string | undefined): unknown[] {
  const items = path ? valueAt(body, path) : body;
  if (!Array.isArray(items)) {
    throw new Error(`The JSON response has no array at "${path ?? "(root)"}".`);
  }
  return items;
}

/** Maps the items that pass every condition to games. */
export function toSourceGames(
  items: unknown[],
  {
    namePath,
    bggIdPath,
    where = [],
  }: { namePath: string; bggIdPath?: string; where?: JsonCondition[] },
): SourceGame[] {
  return items
    .filter((item) => where.every((condition) => matches(item, condition)))
    .map((item) => {
      const name = valueAt(item, namePath);
      return {
        name: typeof name === "string" ? name : "",
        bggId: bggIdPath ? toBggId(valueAt(item, bggIdPath)) : null,
      };
    });
}

function matches(item: unknown, condition: JsonCondition) {
  const value = valueAt(item, condition.path);
  if ("greaterThan" in condition) {
    return typeof value === "number" && value > condition.greaterThan;
  }
  if ("some" in condition) {
    const { path, equals } = condition.some;
    return Array.isArray(value) && value.some((element) => valueAt(element, path) === equals);
  }
  const isContained =
    (typeof value === "string" || Array.isArray(value)) && value.includes(condition.notContains);
  return !isContained;
}
