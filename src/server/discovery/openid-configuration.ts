// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { type Feature, isServed } from "./features";
import type { Issuer } from "./issuer";
import {
  buildSmartConfiguration,
  INTROSPECTION_AUTH_METHOD_VALUES,
  introspectionAuthIssues,
  TOKEN_AUTH_METHOD_VALUES,
} from "./smart-configuration";

const absoluteUrl = z.url({ protocol: /^https?$/, error: "must be an absolute http(s) URL" });
const nonEmpty = <T extends z.ZodType>(item: T) => z.array(item).min(1);

/**
 * The schema of the `.well-known/openid-configuration` document as the launcher publishes it
 * (OpenID Connect Discovery 1.0 §3), refusing any field the launcher does not offer.
 */
export const openIdConfigurationSchema = z
  .strictObject({
    issuer: absoluteUrl,
    authorization_endpoint: absoluteUrl,
    token_endpoint: absoluteUrl,
    introspection_endpoint: absoluteUrl.optional(),
    // NOTE: RFC 8414 §2 defines the introspection members; OpenID Connect Discovery 1.0 §3 allows
    // members it does not define, and the two documents of one issuer state the same methods.
    introspection_endpoint_auth_methods_supported: nonEmpty(
      z.enum(INTROSPECTION_AUTH_METHOD_VALUES),
    ).optional(),
    introspection_endpoint_auth_signing_alg_values_supported: nonEmpty(
      z.enum(["RS384", "ES384"]),
    ).optional(),
    userinfo_endpoint: absoluteUrl.optional(),
    jwks_uri: absoluteUrl,
    scopes_supported: nonEmpty(z.string()).refine(
      (scopes) => scopes.includes("openid"),
      "must list openid (OpenID Connect Discovery 1.0 section 3, scopes_supported)",
    ),
    response_types_supported: nonEmpty(z.literal("code")),
    // NOTE: OpenID Connect Discovery 1.0 §3: an omitted list means ["query", "fragment"], and the
    // authorize endpoint answers in the query only.
    response_modes_supported: z.tuple([z.literal("query")]),
    grant_types_supported: nonEmpty(z.enum(["authorization_code", "client_credentials"])),
    token_endpoint_auth_methods_supported: nonEmpty(z.enum(TOKEN_AUTH_METHOD_VALUES)).optional(),
    code_challenge_methods_supported: nonEmpty(z.literal("S256")),
    subject_types_supported: nonEmpty(z.literal("public")),
    // NOTE: OpenID Connect Discovery 1.0 §3: "The algorithm RS256 MUST be included".
    id_token_signing_alg_values_supported: nonEmpty(z.literal("RS256")),
    claims_supported: nonEmpty(z.string()),
  })
  .superRefine((document, context) => {
    introspectionAuthIssues(document).forEach((issue) => {
      context.addIssue({ code: "custom", path: [...issue.path], message: issue.message });
    });
  });

/** A `.well-known/openid-configuration` document. */
export type OpenIdConfiguration = z.infer<typeof openIdConfigurationSchema>;

/** The claims of the `id_token` (OpenID Connect Core 1.0 §2). */
const ID_TOKEN_CLAIMS = ["iss", "sub", "aud", "exp", "iat", "auth_time", "nonce"] as const;
/** The `profile` claims the UserInfo endpoint returns (OpenID Connect Core 1.0 §5.4). */
const PROFILE_CLAIMS = ["name", "given_name", "family_name"] as const;

/** The features the document rests on: OpenID Connect needs the authorize, token and id_token steps. */
export const OPENID_FEATURES: readonly Feature[] = ["authorize", "token", "id-token"];

/**
 * Builds the `.well-known/openid-configuration` document of an issuer, or `undefined` while the
 * launcher issues no `id_token`.
 *
 * The shared fields come from {@link buildSmartConfiguration}, so the two documents of one
 * issuer never disagree.
 */
export function buildOpenIdConfiguration(
  issuer: Issuer,
  features: ReadonlySet<Feature>,
): OpenIdConfiguration | undefined {
  if (!isServed(OPENID_FEATURES, features)) {
    return undefined;
  }
  const smart = buildSmartConfiguration(issuer, features);
  const userinfo = isServed(["userinfo"], features);
  // NOTE: OpenID Connect Discovery 1.0 §3; the shared fields are the ones SMART on openEHR,
  // Service Discovery, "Authentication Endpoints" says must match.
  return openIdConfigurationSchema.parse({
    issuer: smart.issuer,
    authorization_endpoint: smart.authorization_endpoint,
    token_endpoint: smart.token_endpoint,
    introspection_endpoint: smart.introspection_endpoint,
    introspection_endpoint_auth_methods_supported:
      smart.introspection_endpoint_auth_methods_supported,
    introspection_endpoint_auth_signing_alg_values_supported:
      smart.introspection_endpoint_auth_signing_alg_values_supported,
    userinfo_endpoint: smart.userinfo_endpoint,
    jwks_uri: smart.jwks_uri,
    scopes_supported: smart.scopes_supported,
    response_types_supported: smart.response_types_supported,
    response_modes_supported: ["query"],
    grant_types_supported: smart.grant_types_supported,
    token_endpoint_auth_methods_supported: smart.token_endpoint_auth_methods_supported,
    code_challenge_methods_supported: smart.code_challenge_methods_supported,
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    claims_supported: [...ID_TOKEN_CLAIMS, ...(userinfo ? PROFILE_CLAIMS : [])],
  });
}
