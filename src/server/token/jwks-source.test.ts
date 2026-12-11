// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LocalServer, startLocalServer } from "../../../tests/fixtures/local-server";
import type { Clock } from "../clock";
import { toNumericDate } from "../clock";
import type { OutboundPolicy, Resolver } from "../outbound/guarded-get";
import { cacheSeconds, createJwksSource, JWKS_CACHE_ENTRIES, JWKS_POLICY } from "./jwks-source";

const SET = '{"keys":[{"kty":"RSA","kid":"k1","n":"AQAB","e":"AQAB"}]}';

const neverResolve: Resolver = async () => {
  throw new Error("the test resolver must not be called");
};

const POLICY: OutboundPolicy = { ...JWKS_POLICY, ownHosts: [], allowLoopbackHttp: true };

function movableClock(start: number): Clock & { advance(seconds: number): void } {
  let now = start;
  return {
    now: () => toNumericDate(now),
    advance: (seconds) => {
      now += seconds;
    },
  };
}

describe("cacheSeconds (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
  it.each([
    [undefined, 0],
    ["no-store", 0],
    ["max-age=60, no-cache", 0],
    ["public", 0],
    ["max-age=abc", 0],
    ["max-age=60", 60],
    ["public, MAX-AGE=120", 120],
    ["max-age=86400", 300],
  ])("keeps an answer with Cache-Control %s for %i seconds", (value, seconds) => {
    expect(cacheSeconds(value)).toBe(seconds);
  });
});

describe("createJwksSource", () => {
  let server: LocalServer;

  beforeAll(async () => {
    server = await startLocalServer((request, response) => {
      const send = (status: number, type: string, body: string, cache?: string) => {
        response.writeHead(status, {
          "Content-Type": type,
          ...(cache === undefined ? {} : { "Cache-Control": cache }),
        });
        response.end(body);
      };
      const path = request.url?.split("?")[0];
      switch (path) {
        case "/cached":
          return send(200, "application/json; charset=utf-8", SET, "max-age=60");
        case "/jwk-set":
          return send(200, "application/jwk-set+json", SET, "no-store");
        case "/uncached":
          return send(200, "application/json", SET);
        case "/html":
          return send(200, "text/html", SET);
        case "/duplicate":
          return send(200, "application/json", '{"keys":[],"keys":[]}');
        case "/extra-members":
          return send(
            200,
            "application/json",
            '{"keys":[{"kty":"RSA","kid":"k1","n":"AQAB","e":"AQAB","x-vendor":1}],"x-vendor":true}',
          );
        case "/not-a-set":
          return send(200, "application/json", '{"key":[]}');
        default:
          return send(500, "application/json", "{}");
      }
    });
  });

  afterAll(async () => {
    await server.close();
  });

  const source = (clock = movableClock(1_797_000_000)) =>
    createJwksSource({ policy: POLICY, resolve: neverResolve, clock });

  it("reads a key set served as application/json", async () => {
    expect(await source().get(`${server.base}/cached`)).toMatchObject({
      ok: true,
      value: { keys: [{ kty: "RSA", kid: "k1" }] },
    });
  });

  it("ignores unknown members of the set and of its keys (RFC 7517 §4, §5)", async () => {
    expect(await source().get(`${server.base}/extra-members`)).toMatchObject({
      ok: true,
      value: { keys: [{ kty: "RSA", kid: "k1" }] },
    });
  });

  it("reads a key set served as application/jwk-set+json (RFC 7517 §8.5.1)", async () => {
    expect((await source().get(`${server.base}/jwk-set`)).ok).toBe(true);
  });

  it("serves a set from the cache within its max-age and fetches again after it", async () => {
    const clock = movableClock(1_797_000_000);
    const jwks = source(clock);
    const before = server.hits();
    await jwks.get(`${server.base}/cached`);
    clock.advance(59);
    await jwks.get(`${server.base}/cached`);
    expect(server.hits() - before).toBe(1);
    clock.advance(1);
    await jwks.get(`${server.base}/cached`);
    expect(server.hits() - before).toBe(2);
  });

  it("does not cache a set without max-age, which the client's header would not allow", async () => {
    const jwks = source();
    const before = server.hits();
    await jwks.get(`${server.base}/uncached`);
    await jwks.get(`${server.base}/uncached`);
    expect(server.hits() - before).toBe(2);
  });

  it("drops the oldest set when the cache is full", async () => {
    const jwks = source();
    for (let i = 0; i <= JWKS_CACHE_ENTRIES; i += 1) {
      await jwks.get(`${server.base}/cached?n=${i}`);
    }
    const before = server.hits();
    await jwks.get(`${server.base}/cached?n=0`);
    await jwks.get(`${server.base}/cached?n=${JWKS_CACHE_ENTRIES}`);
    expect(server.hits() - before).toBe(1);
  });

  it.each([
    ["a status other than 200", "/error", "answered 500"],
    ["a Content-Type other than JSON", "/html", "Content-Type text/html"],
    ["a repeated member (RFC 8259 §4)", "/duplicate", "more than once"],
    ["JSON that is not a JWK Set", "/not-a-set", "no JWK Set"],
  ])("refuses %s", async (_, path, why) => {
    const outcome = await source().get(`${server.base}${path}`);
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : outcome.error).toContain(why);
  });

  it("refuses a URL the SSRF rules refuse, naming the rule", async () => {
    const jwks = createJwksSource({
      policy: { ...JWKS_POLICY, ownHosts: [] },
      resolve: async () => [{ address: "169.254.169.254", family: 4 }],
      clock: movableClock(1_797_000_000),
    });
    const outcome = await jwks.get("https://app.example.test/jwks.json");
    expect(outcome.ok ? "" : outcome.error).toContain("not public unicast");
  });
});
