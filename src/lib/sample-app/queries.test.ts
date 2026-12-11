// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { BASE, json, ORIGIN } from "../../../tests/fixtures/sample-app";
import { messageOf } from "./problems";
import {
  keySetQueryOptions,
  proxyCallMutationOptions,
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
      serviceBaseUrl: BASE,
      tokenResponseText: "{}",
      tokenResponse: {},
      accessToken: "a",
    });
    const result = await options.mutationFn({ kind: "ehr-read", ehrId: "e" });
    expect(result.ok && result.value.request.url).toBe(`${BASE}/ehr/e`);
    spy.mockRestore();
  });

  it("names a thrown value that is not an Error", () => {
    expect(messageOf("plain")).toBe("plain");
  });
});
