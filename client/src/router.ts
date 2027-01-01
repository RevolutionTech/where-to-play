import { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";
import type { Auth } from "./lib/auth";
import { routeTree } from "./routeTree.gen";

export function createAppRouter(
  queryClient: QueryClient,
  auth: Auth | null,
  history?: RouterHistory,
) {
  return createRouter({ routeTree, context: { queryClient, auth }, history });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface StaticDataRouteOption {
    /**
     * What the footer asks: for missing places on pages that list places, or for errors on the
     * page of one collection.
     */
    footerPrompt?: "requestCollection" | "reportOutdatedCollection";
  }
}

export function createAppQueryClient() {
  // The server already retries BGG, so more retries here only delay the error message.
  return new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
}
