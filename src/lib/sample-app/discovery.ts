// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../result";
import { isLoopbackHttp } from "./config";
import { type LaunchProblem, messageOf } from "./problems";

const urlText = z.string().refine((value) => URL.canParse(value), "must be an absolute URL");

const smartConfigurationSchema = z.looseObject({
  issuer: urlText.optional(),
  authorization_endpoint: urlText,
  token_endpoint: urlText,
  jwks_uri: urlText.optional(),
  userinfo_endpoint: urlText.optional(),
  code_challenge_methods_supported: z.array(z.string()),
  capabilities: z.array(z.string()),
  services: z.looseObject({
    "org.openehr.rest": z.looseObject({ baseUrl: urlText }),
  }),
});

/** What the sample app reads from a SMART on openEHR discovery document. */
export interface SampleDiscovery {
  readonly url: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string | undefined;
  /** The OpenID Connect UserInfo endpoint (OpenID Connect Discovery 1.0 §3), when listed. */
  readonly userinfoEndpoint: string | undefined;
  /** The `baseUrl` of the `org.openehr.rest` service, the proxy the app calls. */
  readonly serviceBaseUrl: string;
  readonly capabilities: readonly string[];
}

/** Returns the URL of the discovery document of an issuer (SMART App Launch 2.2, "Conformance"). */
export function discoveryUrlOf(iss: string): string {
  return `${iss}/.well-known/smart-configuration`;
}

function fail(url: string, message: string): Result<never, LaunchProblem> {
  return err({ kind: "discovery", url, message });
}

/**
 * Reads and checks the discovery document of `iss`.
 *
 * Every endpoint must be on the launcher's own origin, `S256` must be listed (SMART App Launch
 * 2.2, "Conformance") and an `issuer`, when listed, must equal `iss` (OpenID Connect Discovery
 * 1.0 §4.3). SMART on openEHR, "Services", puts the openEHR base in `services`.
 */
export async function readDiscovery(
  iss: string,
  origin: string,
  fetchImpl: typeof fetch,
): Promise<Result<SampleDiscovery, LaunchProblem>> {
  const url = discoveryUrlOf(iss);
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { Accept: "application/json" } });
  } catch (thrown) {
    return err({ kind: "network", url, message: messageOf(thrown) });
  }
  if (response.status !== 200) {
    return fail(url, `The discovery document answered ${response.status}, not 200`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return fail(url, "The discovery document is not JSON");
  }
  const parsed = smartConfigurationSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue === undefined ? "" : issue.path.map(String).join(".");
    return fail(url, `The discovery document member ${path} ${issue?.message ?? "is invalid"}`);
  }
  const document = parsed.data;
  if (document.issuer !== undefined && document.issuer !== iss) {
    return fail(url, `The discovery document names the issuer ${document.issuer}, not ${iss}`);
  }
  if (!document.code_challenge_methods_supported.includes("S256")) {
    return fail(
      url,
      "The discovery document does not list S256 in code_challenge_methods_supported",
    );
  }
  const endpoints = {
    authorization_endpoint: document.authorization_endpoint,
    token_endpoint: document.token_endpoint,
    "services.org.openehr.rest.baseUrl": document.services["org.openehr.rest"].baseUrl,
    ...(document.jwks_uri === undefined ? {} : { jwks_uri: document.jwks_uri }),
    ...(document.userinfo_endpoint === undefined
      ? {}
      : { userinfo_endpoint: document.userinfo_endpoint }),
  };
  for (const [name, value] of Object.entries(endpoints)) {
    const endpoint = new URL(value);
    if (endpoint.origin !== origin) {
      return fail(url, `${name} ${value} is not on this launcher (${origin})`);
    }
    if (endpoint.protocol !== "https:" && !isLoopbackHttp(endpoint)) {
      return fail(url, `${name} ${value} must be https`);
    }
  }
  return ok({
    url,
    authorizationEndpoint: document.authorization_endpoint,
    tokenEndpoint: document.token_endpoint,
    jwksUri: document.jwks_uri,
    userinfoEndpoint: document.userinfo_endpoint,
    serviceBaseUrl: document.services["org.openehr.rest"].baseUrl.replace(/\/+$/, ""),
    capabilities: document.capabilities,
  });
}
