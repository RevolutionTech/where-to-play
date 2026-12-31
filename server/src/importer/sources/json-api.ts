import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, type Sleep } from "../../http";
import type { SourceGame } from "./index";
import { itemsAt, MAX_PAGES, PAGE_GAP_MS, toSourceGames } from "./json-items";

/** Reads one JSON response, or all pages of a paged API. See docs/decisions/0008-json-api-source.md. */
export async function fetchJsonApi(
  { url, itemsPath, namePath, bggIdPath, where, form, pagination }: SourceConfigByKind["json_api"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  const request = form ? { method: "POST", body: new URLSearchParams(form) } : {};

  async function fetchItems(pageUrl: string) {
    const body: unknown = await (await ensureOk(await fetch(pageUrl, request))).json();
    return itemsAt(body, itemsPath);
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

  return toSourceGames(items, { namePath, bggIdPath, where });
}
