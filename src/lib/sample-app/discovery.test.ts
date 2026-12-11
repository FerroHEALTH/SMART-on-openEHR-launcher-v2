// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BASE,
  discoveryDocument,
  json,
  ORIGIN,
  routedFetch,
} from "../../../tests/fixtures/sample-app";
import { readDiscovery } from "./discovery";

const URL_ = `${ORIGIN}/.well-known/smart-configuration`;

async function read(answer: () => Response | Promise<Response>) {
  const { fetchImpl } = routedFetch({ [URL_]: answer });
  return readDiscovery(ORIGIN, ORIGIN, fetchImpl);
}

async function refusal(answer: () => Response | Promise<Response>): Promise<string> {
  const result = await read(answer);
  if (result.ok) throw new Error("expected a refusal");
  return "message" in result.error ? result.error.message : result.error.kind;
}

describe("readDiscovery (SMART App Launch 2.2, Conformance; SMART on openEHR, Services)", () => {
  it("reads the endpoints and the org.openehr.rest base", async () => {
    const result = await read(() => json(discoveryDocument()));
    expect(result).toEqual({
      ok: true,
      value: {
        url: URL_,
        authorizationEndpoint: `${ORIGIN}/auth/authorize`,
        tokenEndpoint: `${ORIGIN}/auth/token`,
        jwksUri: `${ORIGIN}/.well-known/jwks.json`,
        serviceBaseUrl: BASE,
        capabilities: ["launch-ehr", "launch-standalone"],
      },
    });
  });

  it("accepts a document without issuer or jwks_uri, which are conditional", async () => {
    const { issuer: _i, jwks_uri: _j, ...rest } = discoveryDocument();
    const result = await read(() => json(rest));
    expect(result.ok && result.value.jwksUri).toBeUndefined();
  });

  it("refuses an answer other than 200", async () => {
    expect(await refusal(() => json({}, 404))).toContain("answered 404");
  });

  it("refuses a body that is not JSON", async () => {
    expect(await refusal(() => new Response("<html>"))).toBe("The discovery document is not JSON");
  });

  it("names a missing member", async () => {
    const { token_endpoint: _t, ...rest } = discoveryDocument();
    expect(await refusal(() => json(rest))).toContain("member token_endpoint");
  });

  it("refuses an issuer other than iss (OpenID Connect Discovery 1.0 §4.3)", async () => {
    const message = await refusal(() =>
      json(discoveryDocument(ORIGIN, { issuer: `${ORIGIN}/other` })),
    );
    expect(message).toContain(`names the issuer ${ORIGIN}/other`);
  });

  it("refuses a server without S256", async () => {
    const message = await refusal(() =>
      json(discoveryDocument(ORIGIN, { code_challenge_methods_supported: ["plain"] })),
    );
    expect(message).toContain("S256");
  });

  it("reads the UserInfo endpoint when listed (OpenID Connect Discovery 1.0 §3)", async () => {
    const result = await read(() =>
      json(discoveryDocument(ORIGIN, { userinfo_endpoint: `${ORIGIN}/auth/userinfo` })),
    );
    expect(result.ok && result.value.userinfoEndpoint).toBe(`${ORIGIN}/auth/userinfo`);
  });

  it("refuses a UserInfo endpoint on another origin", async () => {
    const message = await refusal(() =>
      json(
        discoveryDocument(ORIGIN, { userinfo_endpoint: "https://elsewhere.example.test/userinfo" }),
      ),
    );
    expect(message).toContain("userinfo_endpoint https://elsewhere.example.test/userinfo");
  });

  it("refuses an endpoint on another origin", async () => {
    const message = await refusal(() =>
      json(
        discoveryDocument(ORIGIN, {
          authorization_endpoint: "https://elsewhere.example.test/authorize",
        }),
      ),
    );
    expect(message).toContain("authorization_endpoint https://elsewhere.example.test/authorize");
  });

  it("refuses a plain http endpoint off loopback", async () => {
    const origin = "http://launch.example.test";
    const { fetchImpl } = routedFetch({
      [`${origin}/.well-known/smart-configuration`]: () => json(discoveryDocument(origin)),
    });
    const result = await readDiscovery(origin, origin, fetchImpl);
    expect(!result.ok && "message" in result.error && result.error.message).toContain(
      "must be https",
    );
  });

  it("reports a request that got no answer as a network problem", async () => {
    const result = await read(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: "network", url: URL_, message: "Failed to fetch" },
    });
  });
});
