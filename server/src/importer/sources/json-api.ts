import * as cheerio from "cheerio";
import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, type Sleep } from "../../http";
import type { SourceGame } from "./index";
import { itemsAt, MAX_PAGES, PAGE_GAP_MS, toSourceGames } from "./json-items";

/** Reads one JSON response, or all pages of a paged API. See docs/decisions/0008-json-api-source.md. */
export async function fetchJsonApi(
  {
    url,
    itemsPath,
    namePath,
    bggIdPath,
    where,
    form,
    pagination,
    nameFormat,
  }: SourceConfigByKind["json_api"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  const request = form ? { method: "POST", body: new URLSearchParams(form) } : {};

  async function fetchPage(pageUrl: string) {
    const response = await ensureOk(await fetch(pageUrl, request));
    const body: unknown = await response.json();
    return { items: itemsAt(body, itemsPath), headers: response.headers };
  }

  const items: unknown[] = [];
  if (!pagination) {
    items.push(...(await fetchPage(url)).items);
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
      const page = await fetchPage(pageUrl.href);
      const totalPages = pagination.totalPagesHeader
        ? wholeNumberHeader(page.headers, pagination.totalPagesHeader)
        : undefined;
      if (page.items.length === 0) break;
      items.push(...page.items);
      if (totalPages !== undefined && pageCount + 1 >= totalPages) break;
    }
  }

  const sourceGames = toSourceGames(items, { namePath, bggIdPath, where });
  if (nameFormat !== "html") return sourceGames;
  return sourceGames.map((game) => ({ ...game, name: htmlToText(game.name) }));
}

// A missing count fails the import, because a guess could read only a part of the list.
function wholeNumberHeader(headers: Headers, headerName: string) {
  const value = headers.get(headerName);
  if (value === null || !/^\d+$/.test(value)) {
    throw new Error(
      `The response header "${headerName}" must hold a whole number, but it ${value === null ? "is missing" : `is "${value}"`}.`,
    );
  }
  return Number(value);
}

function htmlToText(html: string) {
  // Parses a fragment, so the parser adds no document elements around the text.
  return cheerio.load(html, null, false).text();
}
