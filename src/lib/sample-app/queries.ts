// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { STALE_TIME } from "../stale-time";
import { type FlowEnvironment, refreshSession } from "./flow";
import { type HttpRequest, type ProxyCall, runProxyCall, sendRequest } from "./proxy-call";
import type { SampleSession } from "./storage";
import { checkToken, readKeySet, type TokenCheck, type TokenExpectation } from "./tokens";

/** The query keys of the sample app, from wide to narrow. */
export const sampleAppKeys = {
  all: ["sample-app"] as const,
  keySets: () => [...sampleAppKeys.all, "key-set"] as const,
  keySet: (url: string) => [...sampleAppKeys.keySets(), url] as const,
  tokenChecks: () => [...sampleAppKeys.all, "token-check"] as const,
  tokenCheck: (token: string, keySetUrl: string) =>
    [...sampleAppKeys.tokenChecks(), keySetUrl, token] as const,
  calls: () => [...sampleAppKeys.all, "call"] as const,
  refreshes: () => [...sampleAppKeys.all, "refresh"] as const,
  reads: () => [...sampleAppKeys.all, "read"] as const,
  /** One read, by what it reads and the access token it sends, or `""` for none. */
  read: (what: string, accessToken: string) =>
    [...sampleAppKeys.reads(), what, accessToken] as const,
};

/**
 * The query that sends one read the app makes as it opens (discovery, the system options,
 * UserInfo, the EHR and the episode); every answer, a refusal too, is a value the page shows.
 */
export function readQueryOptions(what: string, request: HttpRequest, accessToken?: string) {
  return queryOptions({
    queryKey: sampleAppKeys.read(what, accessToken ?? ""),
    queryFn: () => sendRequest(request, accessToken, (input, init) => fetch(input, init)),
    staleTime: STALE_TIME.sampleAppReads,
    retry: false,
  });
}

/**
 * The mutation that runs the refresh grant; the new access token keys new reads, so nothing
 * cached needs invalidating.
 */
export function refreshMutationOptions(environment: () => FlowEnvironment) {
  return {
    mutationKey: sampleAppKeys.refreshes(),
    mutationFn: (session: SampleSession) => refreshSession(session, environment()),
  };
}

/**
 * The query that reads the issuer's key set in the browser, as the app itself would; a failed
 * read is a value the page shows, never an empty key set.
 */
export function keySetQueryOptions(url: string) {
  return queryOptions({
    queryKey: sampleAppKeys.keySet(url),
    queryFn: () => readKeySet(url, (input, init) => fetch(input, init)),
    staleTime: STALE_TIME.sampleAppKeySet,
  });
}

/** The mutation that sends one call through the proxy; it writes nothing the cache holds. */
export function proxyCallMutationOptions(session: SampleSession) {
  return {
    mutationKey: sampleAppKeys.calls(),
    mutationFn: (call: ProxyCall) =>
      runProxyCall(session.serviceBaseUrl, session.accessToken, call, (input, init) =>
        fetch(input, init),
      ),
  };
}

/**
 * The query that checks one token against the issuer's key set read from `keySetUrl`; a key set
 * that cannot be read is an `invalid` check naming why.
 */
export function tokenCheckQueryOptions(
  token: string,
  keySetUrl: string,
  expected: Omit<TokenExpectation, "keySet">,
  readSet: (url: string) => Promise<Awaited<ReturnType<typeof readKeySet>>>,
) {
  return queryOptions({
    queryKey: sampleAppKeys.tokenCheck(token, keySetUrl),
    queryFn: async (): Promise<TokenCheck> => {
      const keySet = await readSet(keySetUrl);
      if (!keySet.ok) return { kind: "invalid", message: keySet.error };
      return checkToken(token, { ...expected, keySet: keySet.value });
    },
    staleTime: STALE_TIME.sampleAppKeySet,
  });
}
