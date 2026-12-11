// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { BASE, json, ORIGIN } from "../../../tests/fixtures/sample-app";
import { messageOf } from "./problems";
import {
  keySetQueryOptions,
  proxyCallMutationOptions,
  readQueryOptions,
  refreshMutationOptions,
  sampleAppKeys,
  tokenCheckQueryOptions,
} from "./queries";

const JWKS = `${ORIGIN}/.well-known/jwks.json`;

describe("the sample app's queries", () => {
  it("keys every read under sample-app", () => {
    expect(keySetQueryOptions(JWKS).queryKey).toEqual(["sample-app", "key-set", JWKS]);
    expect(sampleAppKeys.tokenCheck("t", JWKS)).toEqual(["sample-app", "token-check", JWKS, "t"]);
  });

  it("reads the key set through the browser's fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ keys: [] }));
    const client = new QueryClient();
    expect(await client.fetchQuery(keySetQueryOptions(JWKS))).toEqual({
      ok: true,
      value: { keys: [] },
    });
    spy.mockRestore();
  });

  it("checks a token as invalid when the key set cannot be read", async () => {
    const client = new QueryClient();
    const check = await client.fetchQuery(
      tokenCheckQueryOptions("t", JWKS, { issuer: ORIGIN }, async () => ({
        ok: false,
        error: "The key set answered 500",
      })),
    );
    expect(check).toEqual({ kind: "invalid", message: "The key set answered 500" });
  });

  it("checks a token against the key set it read", async () => {
    const client = new QueryClient();
    const check = await client.fetchQuery(
      tokenCheckQueryOptions("not-a-jwt", JWKS, { issuer: ORIGIN }, async () => ({
        ok: true,
        value: { keys: [] },
      })),
    );
    expect(check.kind).toBe("invalid");
  });

  it("sends a proxy call with the session's token", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}));
    const options = proxyCallMutationOptions({
      iss: ORIGIN,
      clientId: "sample-app",
      launchType: "ehr",
      serviceBaseUrl: BASE,
      tokenEndpoint: `${ORIGIN}/auth/token`,
      grant: "authorization_code",
      receivedAt: 1_765_400_000,
      tokenResponseText: "{}",
      tokenResponse: {},
      accessToken: "a",
    });
    const result = await options.mutationFn({ kind: "ehr-read", ehrId: "e" });
    expect(result.ok && result.value.request.url).toBe(`${BASE}/ehr/e`);
    spy.mockRestore();
  });

  it("keys a read by what it reads and the token it sends, so a refresh reads again", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ solution: "stub" }));
    const options = readQueryOptions("server", { method: "OPTIONS", url: `${BASE}/` }, "a");
    expect(options.queryKey).toEqual(["sample-app", "read", "server", "a"]);
    expect(readQueryOptions("doc", { method: "GET", url: BASE }).queryKey).toEqual([
      "sample-app",
      "read",
      "doc",
      "",
    ]);
    const result = await new QueryClient().fetchQuery(options);
    expect(result.ok && result.value.json).toEqual({ solution: "stub" });
    spy.mockRestore();
  });

  it("refreshes through the flow with the environment it is given", async () => {
    const options = refreshMutationOptions(() => ({
      origin: ORIGIN,
      fetch: async () => json({}),
      store: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      now: () => 0,
    }));
    const result = await options.mutationFn({
      iss: ORIGIN,
      clientId: "sample-app",
      launchType: "ehr",
      serviceBaseUrl: BASE,
      tokenEndpoint: `${ORIGIN}/auth/token`,
      grant: "authorization_code",
      receivedAt: 0,
      tokenResponseText: "{}",
      tokenResponse: {},
      accessToken: "a",
    });
    expect(result.ok === false && result.error.kind).toBe("response");
  });

  it("names a thrown value that is not an Error", () => {
    expect(messageOf("plain")).toBe("plain");
  });
});
