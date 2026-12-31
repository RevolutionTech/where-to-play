import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, type Sleep } from "../../http";
import type { SourceGame } from "./index";
import { itemsAt, MAX_PAGES, PAGE_GAP_MS, toSourceGames, valueAt } from "./json-items";

/** Reads one GraphQL response, or all pages by cursor. See docs/decisions/0019-graphql-source.md. */
export async function fetchGraphql(
  {
    url,
    query,
    headers,
    itemsPath,
    namePath,
    bggIdPath,
    where,
    pageInfoPath,
  }: SourceConfigByKind["graphql"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  async function fetchBody(variables?: { cursor: string | null }) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ query, variables }),
    });
    const body: unknown = await (await ensureOk(response)).json();
    // GraphQL reports errors in a 200 response, sometimes next to partial data.
    const errors = valueAt(body, "errors");
    if (Array.isArray(errors) && errors.length > 0) {
      throw new Error(`The GraphQL API returned errors: ${errors.map(describeError).join("; ")}`);
    }
    return body;
  }

  const items: unknown[] = [];
  if (!pageInfoPath) {
    items.push(...itemsAt(await fetchBody(), itemsPath));
  } else {
    let cursor: string | null = null;
    for (let pageCount = 0; ; pageCount++) {
      if (pageCount === MAX_PAGES) {
        throw new Error(`The page limit of ${MAX_PAGES} pages was reached.`);
      }
      if (pageCount > 0) await sleep(PAGE_GAP_MS);
      const body: unknown = await fetchBody({ cursor });
      items.push(...itemsAt(body, itemsPath));
      const pageInfo = valueAt(body, pageInfoPath);
      const hasNextPage = valueAt(pageInfo, "hasNextPage");
      if (typeof hasNextPage !== "boolean") {
        throw new Error(`The GraphQL response has no "hasNextPage" at "${pageInfoPath}".`);
      }
      if (!hasNextPage) break;
      const endCursor = valueAt(pageInfo, "endCursor");
      if (typeof endCursor !== "string" || endCursor === "" || endCursor === cursor) {
        throw new Error(`The GraphQL response has a next page, but no new "endCursor".`);
      }
      cursor = endCursor;
    }
  }

  return toSourceGames(items, { namePath, bggIdPath, where });
}

function describeError(error: unknown) {
  for (const path of ["message", "extensions.code"]) {
    const text = valueAt(error, path);
    if (typeof text === "string" && text.trim() !== "") return text;
  }
  return "(no message)";
}
