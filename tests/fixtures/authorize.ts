// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { EHR_1, ehrLaunchInput } from "./launch-options";

/** A PKCE code_verifier of the synthetic set (RFC 7636 §4.1: 43 to 128 unreserved characters). */
export const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

/** Returns the S256 code_challenge of a verifier (RFC 7636 §4.2). */
export async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url.encode(new Uint8Array(digest));
}

/** The redirect URI the synthetic clients register. */
export const REDIRECT_URI = "https://app.example.test/callback";

/** Builds a GET authorize request to `url` with `parameters` in its query. */
export function getRequest(
  url: string,
  parameters: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(`${url}?${new URLSearchParams(parameters).toString()}`, { headers });
}

/** Builds a form-encoded POST authorize request. */
export function postRequest(url: string, parameters: Readonly<Record<string, string>>): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(parameters).toString(),
  });
}

/** Reads the query parameters of a `Location` header. */
export function locationQuery(response: Response): URLSearchParams {
  const location = response.headers.get("location");
  if (location === null) throw new Error("expected a Location header");
  return new URL(location).searchParams;
}

/** The origin the authorize tests run under. */
export const AUTH_ORIGIN = "https://launch.ferrohealth.eu";

/** The time the authorize tests start at, in whole seconds. */
export const T0 = 1_797_000_000;

/** Untrusted options of a standalone launch that needs no simulated step. */
export function directStandaloneInput(): Record<string, unknown> {
  return {
    launchType: "standalone",
    cdr: { kind: "configured" },
    client: {
      mode: "registered",
      clientId: "my-app",
      redirectUris: [REDIRECT_URI, "https://app.example.test/cb?tenant=a"],
      scope:
        "launch/patient launch/episode openid profile offline_access patient/composition-*.rs patient/aql-*.rs user/composition-*.rs",
      auth: { type: "public" },
    },
    ehrIds: [EHR_1],
    userType: "practitioner",
    practitionerIds: ["practitioner-01"],
    skipLogin: true,
    skipConsent: true,
    pkce: "s256-required",
  };
}

/** Untrusted options of an embedded launch that needs no simulated step. */
export function directEhrInput(): Record<string, unknown> {
  return { ...ehrLaunchInput(), skipConsent: true };
}
