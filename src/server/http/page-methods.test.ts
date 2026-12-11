// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { answerPageMethod, checkPageMethod, classifyTarget } from "./page-methods";

describe("classifyTarget", () => {
  it("calls a route without server handlers a page", () => {
    expect(classifyTarget({}, { options: {} })).toBe("page");
    expect(classifyTarget({}, { options: { server: {} } })).toBe("page");
  });

  it("leaves a route with server handlers to its own method policy", () => {
    expect(classifyTarget({}, { options: { server: { handlers: {} } } })).toBe("server-route");
  });

  it("calls a fuzzy match or no match no resource, so it keeps its 404", () => {
    expect(classifyTarget({ "**": "nope" }, { options: {} })).toBe("not-found");
    expect(classifyTarget({}, undefined)).toBe("not-found");
  });
});

describe("answerPageMethod", () => {
  it("lets GET and HEAD render the page", () => {
    expect(answerPageMethod("GET")).toBeUndefined();
    expect(answerPageMethod("HEAD")).toBeUndefined();
  });

  it("answers OPTIONS with 204 and Allow, without CORS headers (RFC 9110 §9.3.7)", () => {
    const response = answerPageMethod("OPTIONS");
    expect(response?.status).toBe(204);
    expect(response?.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    expect(response?.headers.get("access-control-allow-origin")).toBeNull();
  });

  for (const method of ["POST", "PUT", "DELETE", "CONNECT", "TRACE"]) {
    it(`refuses ${method} with 405 and Allow (RFC 9110 §15.5.6)`, async () => {
      const response = answerPageMethod(method);
      expect(response?.status).toBe(405);
      expect(response?.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
      expect(response?.headers.get("cache-control")).toBe("no-store");
      expect(await response?.text()).toBe(
        `${method} is not allowed on this resource; it allows GET, HEAD, OPTIONS.\n`,
      );
    });
  }

  it("refuses PATCH, a method RFC 9110 does not define, with 501 (§9.1, §15.6.2)", () => {
    const response = answerPageMethod("PATCH");
    expect(response?.status).toBe(501);
    expect(response?.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
  });
});

describe("checkPageMethod", () => {
  const NEXT = "rendered";

  it("renders GET and HEAD without looking the target up", async () => {
    for (const method of ["GET", "HEAD"]) {
      let looked = false;
      const result = await checkPageMethod(
        method,
        () => {
          looked = true;
          return Promise.resolve("page");
        },
        () => NEXT,
      );
      expect(result).toBe(NEXT);
      expect(looked).toBe(false);
    }
  });

  it("refuses POST on a page with 405 (RFC 9110 §15.5.6)", async () => {
    const result = await checkPageMethod(
      "POST",
      () => Promise.resolve("page"),
      () => NEXT,
    );
    expect(result).toBeInstanceOf(Response);
    expect(result instanceof Response ? result.status : undefined).toBe(405);
  });

  it("answers OPTIONS on a page with 204 (RFC 9110 §9.3.7)", async () => {
    const result = await checkPageMethod(
      "OPTIONS",
      () => Promise.resolve("page"),
      () => NEXT,
    );
    expect(result instanceof Response ? result.status : undefined).toBe(204);
  });

  it("leaves a server route and a path with no route to the next handler", async () => {
    for (const target of ["server-route", "not-found"] as const) {
      expect(
        await checkPageMethod(
          "DELETE",
          () => Promise.resolve(target),
          () => NEXT,
        ),
      ).toBe(NEXT);
    }
  });
});
