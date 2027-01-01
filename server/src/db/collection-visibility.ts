import { eq } from "drizzle-orm";
import { collections } from "./schema";

/** "all" includes the private collections, which only an admin may see. */
export type CollectionVisibility = "public" | "all";

/** The query condition that keeps only the collections that may show. */
export function visibleCollections(visibility: CollectionVisibility) {
  return visibility === "all" ? undefined : eq(collections.isPrivate, false);
}
