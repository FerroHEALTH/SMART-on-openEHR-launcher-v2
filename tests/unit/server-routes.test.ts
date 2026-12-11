// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { routeTree } from "../../src/routeTree.gen";
import { expectedAllow, PROBED_METHODS, SERVER_ROUTES } from "../fixtures/server-routes";

type Handler = (context: { readonly request: Request }) => unknown;

interface ServerRoute {
  readonly id: string;
  readonly handlers: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

function isHandler(value: unknown): value is Handler {
  return typeof value === "function";
}

// Walks the generated route tree and returns every route that declares server handlers.
function serverRoutes(route: unknown): ServerRoute[] {
  if (!isRecord(route)) {
    return [];
  }
  const found: ServerRoute[] = [];
  const options = route["options"];
  const server = isRecord(options) ? options["server"] : undefined;
  const handlers = isRecord(server) ? server["handlers"] : undefined;
  // The route's own id is set only when a router initialises the tree; the options carry it.
  const id = isRecord(options) ? options["id"] : undefined;
  if (isRecord(handlers) && typeof id === "string") {
    found.push({ id, handlers });
  }
  const children = route["children"];
  if (Array.isArray(children)) {
    for (const child of children) {
      found.push(...serverRoutes(child));
    }
  }
  return found;
}

const routes = serverRoutes(routeTree);

describe("every server route answers unsupported methods", () => {
  it("lists each server route in the method fixture, so the HTTP tests cover it", () => {
    expect(routes.map((route) => route.id).sort()).toEqual(
      SERVER_ROUTES.map((route) => route.routeId).sort(),
    );
  });

  for (const route of routes) {
    const fixture = SERVER_ROUTES.find((entry) => entry.routeId === route.id);

    it(`${route.id} declares exactly the fixture's methods plus OPTIONS and ANY`, () => {
      expect(Object.keys(route.handlers).sort()).toEqual(
        [...(fixture?.declared ?? []), "ANY", "OPTIONS"].sort(),
      );
    });

    it(`${route.id} refuses an undeclared method with 405 and its Allow header (RFC 9110 §15.5.6)`, () => {
      const any = route.handlers["ANY"];
      expect(isHandler(any)).toBe(true);
      expect(fixture).toBeDefined();
      if (!isHandler(any) || fixture === undefined) {
        return;
      }
      const method = PROBED_METHODS.find(
        (probe) => probe !== "HEAD" && !expectedAllow(fixture).split(", ").includes(probe),
      );
      expect(method).toBeDefined();
      if (method === undefined) {
        return;
      }
      const response = any({
        request: new Request(`https://launch.example.test${fixture.path}`, { method }),
      });
      expect(response).toBeInstanceOf(Response);
      if (response instanceof Response) {
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe(expectedAllow(fixture));
      }
    });
  }
});
