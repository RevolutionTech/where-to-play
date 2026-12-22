import { ensureOk, type Fetch } from "../../http";
import type { SourceGame } from "./index";

// Notion has no public API for a public database. This uses the requests that the page makes in
// a browser, so Notion can change them without notice. See docs/decisions/0016-notion-database-source.md.

type NotionFilter = Record<string, unknown>;

type RecordEntry = { spaceId?: string; value?: unknown };

type ViewValue = {
  format?: {
    property_filters?: { filter: NotionFilter }[];
    collection_pointer?: { id: string };
  };
  query2?: { filter?: NotionFilter };
};

type BlockValue = { alive?: boolean; properties?: { title?: string[][] } };

/** Reads the title of each row that a public Notion database view shows. */
export async function fetchNotionDatabase(
  { url }: { url: string },
  { fetch }: { fetch: Fetch },
): Promise<SourceGame[]> {
  const pageUrl = new URL(url);
  const viewHex = pageUrl.searchParams.get("v")?.replaceAll("-", "").toLowerCase();
  if (!viewHex || !/^[0-9a-f]{32}$/.test(viewHex)) {
    throw new Error(`Not a Notion database view URL: ${url}. It needs ?v=<view id>.`);
  }
  const viewId = viewHex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  const apiUrl = (endpoint: string) => `${pageUrl.origin}/api/v3/${endpoint}`;
  const postJson = async (endpoint: string, body: unknown) =>
    ensureOk(
      await fetch(apiUrl(endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  // Cloudflare refuses the older syncRecordValues endpoint from clients that are not browsers.
  const viewResponse = await postJson("syncRecordValuesMain", {
    requests: [{ pointer: { table: "collection_view", id: viewId }, version: -1 }],
  });
  const viewEntry = (
    (await viewResponse.json()) as { recordMap?: { collection_view?: Record<string, RecordEntry> } }
  ).recordMap?.collection_view?.[viewId];
  const view = recordValue<ViewValue>(viewEntry);
  if (!viewEntry || !view) {
    throw new Error(`The Notion view ${viewId} was not found. Is the page public?`);
  }
  const collectionId = view.format?.collection_pointer?.id;
  if (!collectionId) throw new Error(`The Notion view ${viewId} has no database.`);

  const filters = [
    ...(view.format?.property_filters ?? []).map(({ filter }) => filter),
    ...(view.query2?.filter ? [view.query2.filter] : []),
  ];
  const spaceId = viewEntry.spaceId;
  const queryResponse = await postJson("queryCollection", {
    collection: { id: collectionId, spaceId },
    collectionView: { id: viewId, spaceId },
    loader: {
      type: "reducer",
      reducers: { collection_group_results: { type: "results", limit: 10000 } },
      ...(filters.length > 0 && { filter: { operator: "and", filters } }),
      searchQuery: "",
      userTimeZone: "UTC",
    },
  });
  const result = (await queryResponse.json()) as {
    result?: {
      reducerResults?: {
        collection_group_results?: { blockIds: string[]; hasMore: boolean };
      };
    };
    recordMap?: { block?: Record<string, RecordEntry> };
  };
  const rows = result.result?.reducerResults?.collection_group_results;
  if (!rows) throw new Error("Notion returned no rows for the view.");
  if (rows.hasMore) throw new Error("The Notion view has more rows than one response holds.");

  return rows.blockIds.flatMap((blockId) => {
    const block = recordValue<BlockValue>(result.recordMap?.block?.[blockId]);
    if (!block || block.alive === false) return [];
    const name = (block.properties?.title ?? []).map(([text]) => text).join("");
    return [{ name, bggId: null }];
  });
}

/** The record is in `value.value`. Some responses have it in `value`. */
function recordValue<Value>(entry: RecordEntry | undefined) {
  const outer = entry?.value as { value?: Value } | undefined;
  return (outer?.value ?? outer) as Value | undefined;
}
