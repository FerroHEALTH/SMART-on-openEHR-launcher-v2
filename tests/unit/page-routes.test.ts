// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { routeTree } from "../../src/routeTree.gen";
import { PAGE_ROUTES } from "../fixtures/page-routes";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

// Walks the generated route tree and returns the id of every route a URL reaches without server
// handlers: the pages. A pathless layout route has no `path` and is never a target.
function pageRouteIds(route: unknown, isRoot = true): string[] {
  if (!isRecord(route)) {
    return [];
  }
  const found: string[] = [];
  const options = route["options"];
  const server = isRecord(options) ? options["server"] : undefined;
  const handlers = isRecord(server) ? server["handlers"] : undefined;
  const id = isRecord(options) ? options["id"] : undefined;
  const path = isRecord(options) ? options["path"] : undefined;
  if (!isRoot && handlers === undefined && typeof id === "string" && typeof path === "string") {
    found.push(id);
  }
  const children = route["children"];
  if (Array.isArray(children)) {
    for (const child of children) {
      found.push(...pageRouteIds(child, false));
    }
  }
  return found;
}

describe("every page route answers unsupported methods", () => {
  it("lists each page route in the page fixture, so the HTTP tests cover it", () => {
    expect(pageRouteIds(routeTree).sort()).toEqual(
      PAGE_ROUTES.map((route) => route.routeId).sort(),
    );
  });

  it("puts the page method and unserved path middleware on the root route, which every page request passes", async () => {
    const { pageMethodMiddleware } = await import("../../src/server/http/page-methods");
    const { unservedPathMiddleware } = await import("../../src/server/http/unserved-path");
    const options: unknown = routeTree.options;
    const server = isRecord(options) ? options["server"] : undefined;
    const middleware = isRecord(server) ? server["middleware"] : undefined;
    expect(middleware).toEqual([pageMethodMiddleware, unservedPathMiddleware]);
  });
});
