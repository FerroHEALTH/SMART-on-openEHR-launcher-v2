// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  ANY_ORIGIN,
  allowedMethods,
  answerOptions,
  type MethodPolicy,
  methodPolicyHandlers,
  refuseMethod,
  SAME_ORIGIN,
} from "./method-policy";

const getOnly: MethodPolicy = { declared: ["GET"], crossOrigin: SAME_ORIGIN };
const getPost: MethodPolicy = { declared: ["GET", "POST"], crossOrigin: SAME_ORIGIN };
const publicGet: MethodPolicy = { declared: ["GET"], crossOrigin: ANY_ORIGIN };

describe("allowedMethods", () => {
  it("adds HEAD after GET (RFC 9110 §9.3.2) and OPTIONS last (§9.3.7)", () => {
    expect(allowedMethods(getPost)).toEqual(["GET", "HEAD", "POST", "OPTIONS"]);
  });

  it("adds no HEAD to a route without GET", () => {
    expect(allowedMethods({ declared: ["POST"], crossOrigin: SAME_ORIGIN })).toEqual([
      "POST",
      "OPTIONS",
    ]);
  });
});

describe("refuseMethod", () => {
  it.each(["POST", "PUT", "DELETE", "TRACE", "CONNECT"])(
    "answers %s with 405 and an Allow header (RFC 9110 §15.5.6)",
    async (method) => {
      const response = refuseMethod(method, getOnly);
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.text()).toBe(
        `${method} is not allowed on this resource; it allows GET, HEAD, OPTIONS.\n`,
      );
    },
  );

  it("answers HEAD with 405 on a route without GET (RFC 9110 §9.3.2)", () => {
    const response = refuseMethod("HEAD", { declared: ["POST"], crossOrigin: SAME_ORIGIN });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it.each(["PATCH", "PROPFIND"])(
    "answers %s, a method RFC 9110 does not define, with 501 (§9.1, §15.6.2)",
    async (method) => {
      const response = refuseMethod(method, getOnly);
      expect(response.status).toBe(501);
      expect(response.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe(
        `${method} is not a method this server implements; this resource allows GET, HEAD, OPTIONS.\n`,
      );
    },
  );

  it("matches the method case-insensitively", () => {
    expect(refuseMethod("delete", getOnly).status).toBe(405);
  });

  it("lets a script on another origin read the refusal of a public route", () => {
    expect(refuseMethod("POST", publicGet).headers.get("access-control-allow-origin")).toBe("*");
  });

  it("sends no CORS header on a same-origin route", () => {
    expect(refuseMethod("POST", getOnly).headers.get("access-control-allow-origin")).toBeNull();
  });

  it("throws when the policy allows the method, because the route lacks its handler", () => {
    expect(() => refuseMethod("POST", getPost)).toThrow(Error);
    expect(() => refuseMethod("GET", getOnly)).toThrow(Error);
  });
});

describe("answerOptions", () => {
  it("answers 204 with the Allow header (RFC 9110 §9.3.7)", async () => {
    const response = answerOptions(getPost);
    expect(response.status).toBe(204);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST, OPTIONS");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("access-control-allow-methods")).toBeNull();
    expect(await response.text()).toBe("");
  });

  it("answers a CORS preflight on a public route with its methods and no extra headers", () => {
    const response = answerOptions(publicGet);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, HEAD, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBeNull();
  });

  it("names the request headers a public route allows", () => {
    const response = answerOptions({
      declared: ["POST"],
      crossOrigin: { kind: "any-origin", allowHeaders: ["Authorization"] },
    });
    expect(response.headers.get("access-control-allow-headers")).toBe("Authorization");
  });
});

describe("methodPolicyHandlers", () => {
  const handlers = methodPolicyHandlers(publicGet);

  it("routes OPTIONS to the options answer", () => {
    const request = new Request("https://launch.example.test/x", { method: "OPTIONS" });
    expect(handlers.OPTIONS({ request }).status).toBe(204);
  });

  it("routes any other method to the refusal", () => {
    const request = new Request("https://launch.example.test/x", { method: "DELETE" });
    expect(handlers.ANY({ request }).status).toBe(405);
  });
});
