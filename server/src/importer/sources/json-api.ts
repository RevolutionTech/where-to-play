import type { JsonApiCondition, SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, type Sleep } from "../../http";
import { toBggId } from "./bgg-id";
import type { SourceGame } from "./index";

const PAGE_GAP_MS = 1000;
// Stops an API that ignores the page parameter and returns the same page forever.
const MAX_PAGES = 500;

/** Reads one JSON response, or all pages of a paged API. See docs/decisions/0008-json-api-source.md. */
export async function fetchJsonApi(
  {
    url,
    itemsPath,
    namePath,
    bggIdPath,
    where = [],
    form,
    pagination,
  }: SourceConfigByKind["json_api"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  const request = form ? { method: "POST", body: new URLSearchParams(form) } : {};

  async function fetchItems(pageUrl: string) {
    const body: unknown = await (await ensureOk(await fetch(pageUrl, request))).json();
    const items = itemsPath ? valueAt(body, itemsPath) : body;
    if (!Array.isArray(items)) {
      throw new Error(`The JSON response has no array at "${itemsPath ?? "(root)"}".`);
    }
    return items;
  }

  const items: unknown[] = [];
  if (!pagination) {
    items.push(...(await fetchItems(url)));
  } else {
    for (let pageCount = 0; ; pageCount++) {
      if (pageCount === MAX_PAGES) {
        throw new Error(
          `The page limit of ${MAX_PAGES} pages was reached. The API may ignore the "${pagination.param}" parameter.`,
        );
      }
      if (pageCount > 0) await sleep(PAGE_GAP_MS);
      const pageUrl = new URL(url);
      pageUrl.searchParams.set(pagination.param, String(pagination.start + pageCount));
      const pageItems = await fetchItems(pageUrl.href);
      if (pageItems.length === 0) break;
      items.push(...pageItems);
    }
  }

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

function valueAt(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function matches(item: unknown, { path, greaterThan }: JsonApiCondition) {
  const value = valueAt(item, path);
  return typeof value === "number" && value > greaterThan;
}
