// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { RequestTarget } from "./page-methods";
import { answerUnservedPath, UNSERVED_PATH_BODY, unservedPathResponse } from "./unserved-path";

function rendered(status: number): { readonly response: Response } {
  return { response: new Response("rendered", { status }) };
}

function target(value: RequestTarget): () => Promise<RequestTarget> {
  return () => Promise.resolve(value);
}

describe("unservedPathResponse", () => {
  it("is a plain 404 a cache does not keep (RFC 9110 §15.5.5)", async () => {
    const response = unservedPathResponse();
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(UNSERVED_PATH_BODY);
  });
});

describe("answerUnservedPath", () => {
  it("turns the framework's 406 for a path with no route into a 404 (RFC 9110 §15.5.5)", async () => {
    const result = await answerUnservedPath(target("not-found"), () => rendered(406));
    expect(result).toBeInstanceOf(Response);
    expect(result instanceof Response ? result.status : undefined).toBe(404);
  });

  it("keeps the 406 of a page that has no representation the request accepts", async () => {
    for (const kind of ["page", "server-route"] as const) {
      const result = await answerUnservedPath(target(kind), () => rendered(406));
      expect(result instanceof Response ? undefined : result.response.status).toBe(406);
    }
  });

  it("passes every other answer on without looking the path up", async () => {
    for (const status of [200, 404, 405, 500]) {
      let looked = false;
      const result = await answerUnservedPath(
        () => {
          looked = true;
          return Promise.resolve("not-found");
        },
        () => rendered(status),
      );
      expect(result instanceof Response ? undefined : result.response.status).toBe(status);
      expect(looked).toBe(false);
    }
  });
});
