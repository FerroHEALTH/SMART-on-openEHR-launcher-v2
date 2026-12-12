// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { RequestTarget } from "./page-methods";
import {
  answerUnservedPath,
  HTML_ONLY_PAGE_BODY,
  htmlOnlyPageResponse,
  UNSERVED_PATH_BODY,
  unservedPathResponse,
} from "./unserved-path";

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

describe("htmlOnlyPageResponse", () => {
  it("is a plain 406 a cache does not keep (RFC 9110 §15.5.7)", async () => {
    const response = htmlOnlyPageResponse();
    expect(response.status).toBe(406);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(HTML_ONLY_PAGE_BODY);
  });
});

describe("answerUnservedPath", () => {
  it("turns the framework's 406 for a path with no route into a 404 (RFC 9110 §15.5.5)", async () => {
    const result = await answerUnservedPath(target("not-found"), () => rendered(406));
    expect(result).toBeInstanceOf(Response);
    expect(result instanceof Response ? result.status : undefined).toBe(404);
  });

  it("answers the 406 of a page in plain text that names text/html (RFC 9110 §15.5.7)", async () => {
    const result = await answerUnservedPath(target("page"), () => rendered(406));
    expect(result).toBeInstanceOf(Response);
    if (!(result instanceof Response)) return;
    expect(result.status).toBe(406);
    expect(result.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await result.text()).toBe(HTML_ONLY_PAGE_BODY);
  });

  it("leaves a server route's 406 as the route answered it", async () => {
    const answer = rendered(406);
    const result = await answerUnservedPath(target("server-route"), () => answer);
    expect(result).toBe(answer);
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
