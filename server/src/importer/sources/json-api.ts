import * as cheerio from "cheerio";
import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, redactUrl, type Sleep } from "../../http";
import type { SourceGame } from "./index";
import { itemsAt, MAX_PAGES, PAGE_GAP_MS, toSourceGames, valueAt } from "./json-items";

/** Reads one JSON response, or all pages of a paged API. See docs/decisions/0008-json-api-source.md. */
export async function fetchJsonApi(
  {
    url,
    itemsPath,
    namePath,
    bggIdPath,
    where,
    form,
    jsonBody,
    tokenRequest,
    pagination,
    nameFormat,
  }: SourceConfigByKind["json_api"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  const headers: Record<string, string> = {};
  if (jsonBody) headers["content-type"] = "application/json";
  if (tokenRequest) headers[tokenRequest.header] = await fetchToken(tokenRequest, fetch);
  const requestBody = jsonBody ? JSON.stringify(jsonBody) : form && new URLSearchParams(form);
  const request = { headers, ...(requestBody && { method: "POST", body: requestBody }) };

  async function fetchPage(pageUrl: string) {
    const response = await ensureOk(await fetch(pageUrl, request));
    const responseBody: unknown = await response.json();
    return {
      items: itemsAt(responseBody, itemsPath),
      body: responseBody,
      headers: response.headers,
    };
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
      const totalItems = pagination.totalItemsPath
        ? wholeNumberAt(page.body, pagination.totalItemsPath)
        : undefined;
      if (page.items.length === 0) {
        // A stop here would import only a part of the list.
        if (totalItems !== undefined && items.length < totalItems) {
          throw new Error(
            `The API gave an empty page after ${items.length} items, but "${pagination.totalItemsPath}" is ${totalItems}.`,
          );
        }
        break;
      }
      items.push(...page.items);
      if (totalPages !== undefined && pageCount + 1 >= totalPages) break;
      if (totalItems !== undefined && items.length >= totalItems) break;
    }
  }

  const sourceGames = toSourceGames(items, { namePath, bggIdPath, where });
  if (nameFormat !== "html") return sourceGames;
  return sourceGames.map((game) => ({ ...game, name: htmlToText(game.name) }));
}

// The errors here leave out the response body, because it can hold a token and the import logs are public.
async function fetchToken({ url, tokenPath }: { url: string; tokenPath: string }, fetch: Fetch) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} from ${redactUrl(url)}`);
  }
  // A parse error quotes the body, so it must not reach the caller.
  const body: unknown = await response.json().catch(() => undefined);
  const token = valueAt(body, tokenPath);
  // fetch quotes a header value that it refuses, so refuse such a token first.
  if (typeof token !== "string" || !token.trim() || /[^\x20-\x7e]/.test(token)) {
    throw new Error(`The token response has no token at "${tokenPath}".`);
  }
  return token;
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

function wholeNumberAt(body: unknown, path: string) {
  const value = valueAt(body, path);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(
      `The response must hold a whole number at "${path}", but it ${value === undefined ? "is missing" : `is ${JSON.stringify(value)}`}.`,
    );
  }
  return value;
}

function htmlToText(html: string) {
  // Parses a fragment, so the parser adds no document elements around the text.
  return cheerio.load(html, null, false).text();
}
