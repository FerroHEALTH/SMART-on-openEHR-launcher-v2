// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { KeyValueStore } from "../../src/lib/sample-app/storage";

/** The launcher origin the sample app tests run under. */
export const ORIGIN = "https://launch.example.test";

/** The proxy base the test discovery document names. */
export const BASE = `${ORIGIN}/openehr/rest/v1`;

/** Returns a discovery document for `iss`, with `changes` merged over it. */
export function discoveryDocument(iss = ORIGIN, changes: Record<string, unknown> = {}) {
  return {
    issuer: iss,
    authorization_endpoint: `${iss}/auth/authorize`,
    token_endpoint: `${iss}/auth/token`,
    jwks_uri: `${ORIGIN}/.well-known/jwks.json`,
    code_challenge_methods_supported: ["S256"],
    capabilities: ["launch-ehr", "launch-standalone"],
    services: { "org.openehr.rest": { baseUrl: `${iss}/openehr/rest/v1` } },
    ...changes,
  };
}

/** A `sessionStorage` stand-in over a map. */
export function memoryStore(): KeyValueStore & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

/** Answers JSON with a status. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** A fetch that answers by URL, and fails loudly for a URL it does not know. */
export function routedFetch(
  routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>,
) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    const route = routes[url.split("?")[0] ?? url];
    if (route === undefined) throw new TypeError(`no route for ${url}`);
    return route(init);
  };
  return { fetchImpl, calls };
}
