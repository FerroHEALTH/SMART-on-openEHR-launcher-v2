// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** What one launcher feature is, and the issue that builds it. */
export interface FeatureInfo {
  readonly issue: number;
  readonly summary: string;
}

/**
 * Every launcher feature the discovery documents can advertise, with the issue that builds it.
 *
 * The documents list an endpoint, a scope, a grant type or a capability only when every feature
 * it rests on is in {@link IMPLEMENTED_FEATURES}, because a client may rely on all of them (SMART
 * App Launch 2.2, Conformance: "The server SHALL support all scopes listed here").
 */
export const FEATURES = {
  "launch-code": {
    issue: 10,
    summary: "the sealed launch options code and the base64url JSON launch value",
  },
  authorize: { issue: 14, summary: "GET {iss}/auth/authorize with response_type=code and PKCE" },
  "authorize-post": { issue: 14, summary: "POST {iss}/auth/authorize" },
  token: {
    issue: 15,
    summary: "POST {iss}/auth/token: the authorization_code grant and the launch context",
  },
  "episode-context": {
    issue: 15,
    summary: "launch/episode and the episodeId token response parameter",
  },
  refresh: { issue: 15, summary: "offline and online refresh tokens" },
  "id-token": { issue: 15, summary: "the openid scope and the id_token" },
  "client-public": { issue: 16, summary: "public clients with PKCE" },
  "client-secret-basic": { issue: 16, summary: "client_secret_basic client authentication" },
  "private-key-jwt": { issue: 16, summary: "private_key_jwt client authentication (RS384, ES384)" },
  "client-credentials": { issue: 18, summary: "the client_credentials grant with system/ scopes" },
  introspection: { issue: 19, summary: "POST {iss}/auth/introspect (RFC 7662)" },
  userinfo: { issue: 43, summary: "GET and POST {iss}/auth/userinfo and the profile scope" },
  "openehr-proxy": {
    issue: 22,
    summary: "the openEHR ITS-REST and AQL proxy at {iss}/openehr/rest/v1",
  },
} as const satisfies Record<string, FeatureInfo>;

/** One launcher feature the discovery documents can advertise. */
export type Feature = keyof typeof FEATURES;

/**
 * The features the launcher serves today; the issue that builds a feature adds it here.
 *
 * The discovery tests fail when a feature listed here advertises an endpoint no route serves.
 */
// TODO(#10): add "launch-code" with the launch options codec.
// TODO(#14): add "authorize" and "authorize-post" with the authorize endpoint.
// TODO(#15): add "token", "episode-context", "refresh" and "id-token" with the token endpoint.
// TODO(#16): add "client-public", "client-secret-basic" and "private-key-jwt".
// TODO(#18): add "client-credentials" with backend services.
// TODO(#19): add "introspection"; TODO(#43) adds "userinfo".
// TODO(#22): add "openehr-proxy" with the proxy.
export const IMPLEMENTED_FEATURES: ReadonlySet<Feature> = new Set<Feature>([]);

/** Every feature, for a test that builds the complete documents. */
export const ALL_FEATURES: ReadonlySet<Feature> = new Set<Feature>(
  Object.keys(FEATURES).filter((key): key is Feature => key in FEATURES),
);

/** A value the documents advertise only when every feature it rests on is implemented. */
export interface Gated<T> {
  readonly value: T;
  readonly requires: readonly Feature[];
}

/** Returns whether every feature a gated value rests on is in `features`. */
export function isServed(requires: readonly Feature[], features: ReadonlySet<Feature>): boolean {
  return requires.every((feature) => features.has(feature));
}

/** Returns the values whose features are all in `features`, in table order. */
export function served<T>(table: readonly Gated<T>[], features: ReadonlySet<Feature>): T[] {
  return table.filter((item) => isServed(item.requires, features)).map((item) => item.value);
}
