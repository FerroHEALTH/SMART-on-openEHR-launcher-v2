// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { NotFound, RouteError } from "./components/layout/status-pages";
import { parseSearch, stringifySearch } from "./lib/search-params";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // One QueryClient per request on the server, so no request sees another's data.
  const queryClient = new QueryClient();
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    // The Query cache decides freshness, not the router's own preload cache.
    defaultPreloadStaleTime: 0,
    // A route without its own error or not-found page shows the launcher's, on the server too.
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
    // A JSON structure in the URL stays text, so the launch form's strict JSON parse sees it.
    parseSearch,
    stringifySearch,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
