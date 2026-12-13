// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { parseScopeToken } from "../../lib/scopes";
import { type Feature, type Gated, isServed, served } from "./features";
import { type Issuer, openehrRestBase, USERINFO_PATH } from "./issuer";

/**
 * The SMART capabilities the launcher can ever advertise (SMART App Launch 2.2, Conformance,
 * "Capabilities"; SMART on openEHR, Service Discovery, "Capabilities").
 *
 * The FHIR context capabilities (`context-ehr-patient`, `context-standalone-patient`,
 * `context-ehr-encounter`, `context-standalone-encounter`), `permission-v1`, `permission-v2` and
 * `smart-app-state` are absent: the launcher serves no FHIR API and no app state.
 */
export const SMART_CAPABILITIES = [
  "launch-ehr",
  "launch-standalone",
  "authorize-post",
  "client-public",
  "client-confidential-symmetric",
  "client-confidential-asymmetric",
  "sso-openid-connect",
  "context-banner",
  "context-style",
  "context-openehr-ehr",
  "context-openehr-episode",
  "permission-offline",
  "permission-online",
  "permission-patient",
  "permission-user",
  "openehr-permission-v1",
  "launch-base64-json",
] as const;

/** One SMART capability the launcher can advertise. */
export type SmartCapability = (typeof SMART_CAPABILITIES)[number];

/** The capabilities, each with the features it rests on. */
export const CAPABILITIES: readonly Gated<SmartCapability>[] = [
  // NOTE: SMART App Launch 2.2, Conformance, "Launch Modes" and "Authorization Methods"; both
  // launch modes need the code exchanged at the token endpoint.
  { value: "launch-ehr", requires: ["authorize", "token"] },
  { value: "launch-standalone", requires: ["authorize", "token"] },
  { value: "authorize-post", requires: ["authorize-post"] },
  // NOTE: SMART App Launch 2.2, Conformance, "Client Types".
  { value: "client-public", requires: ["client-public"] },
  { value: "client-confidential-symmetric", requires: ["client-secret-basic"] },
  { value: "client-confidential-asymmetric", requires: ["private-key-jwt"] },
  // NOTE: SMART App Launch 2.2, Conformance, "Single Sign-on": the id_token of OpenID Connect.
  { value: "sso-openid-connect", requires: ["id-token"] },
  // NOTE: SMART App Launch 2.2, Conformance, "Launch Context for UI Integration": conveyed as
  // the need_patient_banner and smart_style_url token response parameters.
  { value: "context-banner", requires: ["token"] },
  { value: "context-style", requires: ["token"] },
  // NOTE: SMART on openEHR, Service Discovery, "Capabilities": ehrId for launch/patient and
  // episodeId for launch/episode.
  { value: "context-openehr-ehr", requires: ["token"] },
  { value: "context-openehr-episode", requires: ["episode-context"] },
  // NOTE: SMART App Launch 2.2, Conformance, "Permissions".
  { value: "permission-offline", requires: ["refresh"] },
  { value: "permission-online", requires: ["refresh"] },
  { value: "permission-patient", requires: ["token"] },
  { value: "permission-user", requires: ["token"] },
  // NOTE: SMART on openEHR, Service Discovery, "Capabilities": the openEHR resource scopes,
  // granted at authorize and carried by the token.
  { value: "openehr-permission-v1", requires: ["authorize", "token"] },
  // NOTE: SMART on openEHR, Experimental Features, "Launch Parameter as a Token".
  { value: "launch-base64-json", requires: ["launch-code", "authorize"] },
];

/**
 * The scopes a client may request, each with the features that grant it (SMART App Launch 2.2,
 * Conformance, `scopes_supported`: "The server SHALL support all scopes listed here").
 */
export const SCOPES: readonly Gated<string>[] = [
  { value: "openid", requires: ["id-token"] },
  { value: "profile", requires: ["userinfo"] },
  { value: "launch", requires: ["authorize"] },
  { value: "launch/patient", requires: ["token"] },
  { value: "launch/episode", requires: ["episode-context"] },
  { value: "offline_access", requires: ["refresh"] },
  { value: "online_access", requires: ["refresh"] },
  // NOTE: SMART on openEHR, Scopes, "Resource Scopes", the maximal table as the launcher
  // offers it: patient/template- is refused and patient/aql- holds rs only.
  { value: "patient/composition-*.cruds", requires: ["authorize", "token"] },
  { value: "patient/aql-*.rs", requires: ["authorize", "token"] },
  { value: "user/composition-*.cruds", requires: ["authorize", "token"] },
  { value: "user/template-*.crud", requires: ["authorize", "token"] },
  { value: "user/aql-*.cruds", requires: ["authorize", "token"] },
  { value: "system/composition-*.cruds", requires: ["client-credentials"] },
  { value: "system/template-*.crud", requires: ["client-credentials"] },
  { value: "system/aql-*.cruds", requires: ["client-credentials"] },
];

/** The grant types of the token endpoint, each with its features. */
export const GRANT_TYPES: readonly Gated<"authorization_code" | "client_credentials">[] = [
  // NOTE: SMART App Launch 2.2, Conformance, `grant_types_supported`: authorization_code for
  // SMART App Launch, client_credentials for SMART Backend Services.
  { value: "authorization_code", requires: ["token"] },
  { value: "client_credentials", requires: ["client-credentials"] },
];

/** The client authentication methods the token endpoint can advertise. */
export const TOKEN_AUTH_METHOD_VALUES = ["none", "client_secret_basic", "private_key_jwt"] as const;

/** One client authentication method of the token endpoint. */
export type TokenAuthMethod = (typeof TOKEN_AUTH_METHOD_VALUES)[number];

/** The client authentication methods of the token endpoint, each with its feature. */
export const TOKEN_AUTH_METHODS: readonly Gated<TokenAuthMethod>[] = [
  // NOTE: RFC 8414 §2: an omitted list means client_secret_basic, so the public client's `none`
  // (OpenID Connect Core 1.0 §9; RFC 7591 §2) is listed while it is the only method served.
  { value: "none", requires: ["client-public"] },
  // NOTE: SMART App Launch 2.2, Client Authentication: Symmetric and Asymmetric; the launcher
  // offers no client_secret_post.
  { value: "client_secret_basic", requires: ["client-secret-basic"] },
  { value: "private_key_jwt", requires: ["private-key-jwt"] },
];

/** The algorithms a client may sign its assertion with, each with its feature. */
export const TOKEN_AUTH_SIGNING_ALGS: readonly Gated<"RS384" | "ES384">[] = [
  // NOTE: SMART App Launch 2.2, Client Authentication: Asymmetric: servers SHALL support RS384
  // and ES384.
  { value: "RS384", requires: ["private-key-jwt"] },
  { value: "ES384", requires: ["private-key-jwt"] },
];

/** The authentication methods the introspection endpoint can advertise. */
export const INTROSPECTION_AUTH_METHOD_VALUES = [
  "Bearer",
  "client_secret_basic",
  "private_key_jwt",
] as const;

/** One authentication method of the introspection endpoint. */
export type IntrospectionAuthMethod = (typeof INTROSPECTION_AUTH_METHOD_VALUES)[number];

/** The authentication methods of the introspection endpoint, each with its features. */
export const INTROSPECTION_AUTH_METHODS: readonly Gated<IntrospectionAuthMethod>[] = [
  // NOTE: RFC 8414 §2, introspection_endpoint_auth_methods_supported: the values come from the
  // OAuth Token Endpoint Authentication Methods or the OAuth Access Token Types registry, and an
  // omitted list leaves the methods to "other means". Decision I1 accepts an active access token
  // of the issuer as Bearer (SMART App Launch 2.2, token-introspection) or the credential of the
  // registered confidential client; `none` is absent because a client_id alone is refused.
  { value: "Bearer", requires: ["introspection"] },
  { value: "client_secret_basic", requires: ["introspection", "client-secret-basic"] },
  { value: "private_key_jwt", requires: ["introspection", "private-key-jwt"] },
];

/** The algorithms a client may sign its introspection assertion with, each with its features. */
export const INTROSPECTION_AUTH_SIGNING_ALGS: readonly Gated<"RS384" | "ES384">[] = [
  // NOTE: RFC 8414 §2: the list MUST be present when private_key_jwt is listed; the introspection
  // endpoint verifies the assertion as the token endpoint does (RS384 or ES384).
  { value: "RS384", requires: ["introspection", "private-key-jwt"] },
  { value: "ES384", requires: ["introspection", "private-key-jwt"] },
];

/** The ITS-REST release the proxy's checks follow, documented while the CDR's is unknown. */
const PROXY_ITS_REST_RELEASE = "1.1.0";

/** Returns the specification page of an ITS-REST release. */
const itsRestDocumentation = (release: string) =>
  `https://specifications.openehr.org/releases/ITS-REST/Release-${release}`;
// NOTE: discovery answers without a CDR call, so an unreachable CDR never breaks it; the launch
// page names the CDR from its OPTIONS answer (section 3.13, U2).
const OPENEHR_REST_DESCRIPTION =
  "openEHR ITS-REST API of the configured CDR, behind the launcher's proxy. Tokens are signed with sandbox keys.";

const absoluteUrl = z.url({ protocol: /^https?$/, error: "must be an absolute http(s) URL" });
const nonEmpty = <T extends z.ZodType>(item: T) => z.array(item).min(1);

const serviceSchema = z.strictObject({
  baseUrl: absoluteUrl,
  description: z.string().optional(),
  version: z.string().optional(),
  documentation: absoluteUrl.optional(),
  openapi: absoluteUrl.optional(),
});

/** A scope the launcher grants: well-formed and not in the class it leaves out of a grant. */
const offeredScope = z.string().refine((token) => {
  const parsed = parseScopeToken(token);
  return parsed.ok && parsed.value.kind !== "unsupported";
}, "is not a scope the launcher grants");

/**
 * The schema of a complete `.well-known/smart-configuration` document as the launcher publishes
 * it (SMART App Launch 2.2, Conformance, "Metadata"; SMART on openEHR, Service Discovery).
 *
 * It requires every REQUIRED field and the `org.openehr.rest` service, applies the CONDITIONAL
 * rules, and refuses any field or value the launcher does not offer.
 */
export const smartConfigurationSchema = z
  .strictObject({
    issuer: absoluteUrl.optional(),
    jwks_uri: absoluteUrl.optional(),
    authorization_endpoint: absoluteUrl.optional(),
    token_endpoint: absoluteUrl,
    introspection_endpoint: absoluteUrl.optional(),
    introspection_endpoint_auth_methods_supported: nonEmpty(
      z.enum(INTROSPECTION_AUTH_METHOD_VALUES),
    ).optional(),
    introspection_endpoint_auth_signing_alg_values_supported: nonEmpty(
      z.enum(["RS384", "ES384"]),
    ).optional(),
    userinfo_endpoint: absoluteUrl.optional(),
    grant_types_supported: nonEmpty(z.enum(["authorization_code", "client_credentials"])),
    token_endpoint_auth_methods_supported: nonEmpty(z.enum(TOKEN_AUTH_METHOD_VALUES)).optional(),
    token_endpoint_auth_signing_alg_values_supported: nonEmpty(
      z.enum(["RS384", "ES384"]),
    ).optional(),
    response_types_supported: nonEmpty(z.literal("code")).optional(),
    response_modes_supported: z.tuple([z.literal("query")]).optional(),
    // NOTE: SMART App Launch 2.2, Conformance: "S256 SHALL be included ... plain SHALL NOT".
    code_challenge_methods_supported: nonEmpty(z.literal("S256")),
    scopes_supported: nonEmpty(offeredScope).optional(),
    capabilities: z.array(z.enum(SMART_CAPABILITIES)),
    services: z.strictObject({ "org.openehr.rest": serviceSchema }),
  })
  .superRefine((document, context) => {
    const has = (capability: SmartCapability) => document.capabilities.includes(capability);
    // NOTE: SMART App Launch 2.2, Conformance, "Metadata": issuer is required with
    // sso-openid-connect and otherwise omitted; jwks_uri is required with it.
    if (has("sso-openid-connect")) {
      if (document.issuer === undefined) {
        context.addIssue({
          code: "custom",
          path: ["issuer"],
          message: "is required with sso-openid-connect",
        });
      }
      if (document.jwks_uri === undefined) {
        context.addIssue({
          code: "custom",
          path: ["jwks_uri"],
          message: "is required with sso-openid-connect",
        });
      }
    } else if (document.issuer !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["issuer"],
        message: "is omitted without sso-openid-connect",
      });
    }
    if (
      (has("launch-ehr") || has("launch-standalone")) &&
      document.authorization_endpoint === undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["authorization_endpoint"],
        message: "is required with launch-ehr or launch-standalone",
      });
    }
    introspectionAuthIssues(document).forEach((issue) => {
      context.addIssue({ code: "custom", path: [...issue.path], message: issue.message });
    });
    // NOTE: RFC 8414 §2, response_modes_supported: "If omitted, the default is
    // ["query", "fragment"]", and the authorize endpoint answers in the query only.
    if (
      document.authorization_endpoint !== undefined &&
      document.response_modes_supported === undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["response_modes_supported"],
        message: "is required with authorization_endpoint, or it defaults to query and fragment",
      });
    }
  });

/** The fields of a discovery document that describe introspection authentication. */
interface IntrospectionAuthFields {
  readonly introspection_endpoint?: string | undefined;
  readonly introspection_endpoint_auth_methods_supported?: readonly string[] | undefined;
  readonly introspection_endpoint_auth_signing_alg_values_supported?: readonly string[] | undefined;
}

/** One schema issue on a field of a discovery document. */
interface FieldIssue {
  readonly path: readonly string[];
  readonly message: string;
}

/**
 * Returns the issues of the introspection authentication fields: the methods go with the
 * endpoint, and the signing algorithms go with private_key_jwt.
 */
export function introspectionAuthIssues(document: IntrospectionAuthFields): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const methods = document.introspection_endpoint_auth_methods_supported;
  const algorithms = document.introspection_endpoint_auth_signing_alg_values_supported;
  // NOTE: RFC 8414 §2: an omitted introspection_endpoint_auth_methods_supported leaves the
  // methods to "other means", so the launcher states them whenever it advertises the endpoint.
  if (document.introspection_endpoint === undefined) {
    if (methods !== undefined) {
      issues.push({
        path: ["introspection_endpoint_auth_methods_supported"],
        message: "is omitted without introspection_endpoint",
      });
    }
  } else if (methods === undefined) {
    issues.push({
      path: ["introspection_endpoint_auth_methods_supported"],
      message: "is required with introspection_endpoint (RFC 8414 section 2)",
    });
  }
  // NOTE: RFC 8414 §2, introspection_endpoint_auth_signing_alg_values_supported: "MUST be
  // present if" private_key_jwt or client_secret_jwt is listed.
  const asymmetric = methods?.includes("private_key_jwt") ?? false;
  if (asymmetric && algorithms === undefined) {
    issues.push({
      path: ["introspection_endpoint_auth_signing_alg_values_supported"],
      message: "is required with private_key_jwt (RFC 8414 section 2)",
    });
  } else if (!asymmetric && algorithms !== undefined) {
    issues.push({
      path: ["introspection_endpoint_auth_signing_alg_values_supported"],
      message: "is omitted without private_key_jwt",
    });
  }
  return issues;
}

/** A `.well-known/smart-configuration` document. */
export type SmartConfiguration = z.infer<typeof smartConfigurationSchema>;

/**
 * The fields of the document as the launcher builds them, each optional, because a field whose
 * features are not implemented yet is left out.
 */
export type SmartConfigurationDraft = Partial<SmartConfiguration> & {
  readonly capabilities: SmartCapability[];
};

/** The features each endpoint and service rests on; `jwks_uri` rests on none. */
export const ENDPOINT_FEATURES = {
  issuer: ["id-token"],
  authorization_endpoint: ["authorize"],
  token_endpoint: ["token"],
  introspection_endpoint: ["introspection"],
  userinfo_endpoint: ["userinfo"],
  services: ["openehr-proxy"],
} as const satisfies Record<string, readonly Feature[]>;

/** The path of each endpoint under the issuer. */
export const ENDPOINT_PATHS = {
  jwks_uri: "/.well-known/jwks.json",
  authorization_endpoint: "/auth/authorize",
  token_endpoint: "/auth/token",
  introspection_endpoint: "/auth/introspect",
  userinfo_endpoint: USERINFO_PATH,
} as const;

const nonEmptyOrUndefined = <T>(values: T[]): T[] | undefined =>
  values.length === 0 ? undefined : values;

/**
 * Builds the `.well-known/smart-configuration` document of an issuer from the implemented
 * features.
 *
 * Every URL hangs under `issuer`, so the document fetched at `{issuer}/.well-known/...` names
 * that issuer and no other (OpenID Connect Discovery 1.0 §4.3). A field, a value or a
 * capability appears only when every feature it rests on is in `features`; an empty list is
 * left out, except `capabilities`, which SMART App Launch 2.2 requires.
 */
export function buildSmartConfiguration(
  issuer: Issuer,
  features: ReadonlySet<Feature>,
  service: OpenehrService = {},
): SmartConfigurationDraft {
  const endpoint = (field: keyof typeof ENDPOINT_FEATURES & keyof typeof ENDPOINT_PATHS) =>
    isServed(ENDPOINT_FEATURES[field], features) ? `${issuer}${ENDPOINT_PATHS[field]}` : undefined;
  const document: Loose<SmartConfigurationDraft> = {
    issuer: isServed(ENDPOINT_FEATURES.issuer, features) ? issuer : undefined,
    jwks_uri: `${issuer}${ENDPOINT_PATHS.jwks_uri}`,
    authorization_endpoint: endpoint("authorization_endpoint"),
    token_endpoint: endpoint("token_endpoint"),
    introspection_endpoint: endpoint("introspection_endpoint"),
    introspection_endpoint_auth_methods_supported: nonEmptyOrUndefined(
      served(INTROSPECTION_AUTH_METHODS, features),
    ),
    introspection_endpoint_auth_signing_alg_values_supported: nonEmptyOrUndefined(
      served(INTROSPECTION_AUTH_SIGNING_ALGS, features),
    ),
    userinfo_endpoint: endpoint("userinfo_endpoint"),
    grant_types_supported: nonEmptyOrUndefined(served(GRANT_TYPES, features)),
    token_endpoint_auth_methods_supported: nonEmptyOrUndefined(
      served(TOKEN_AUTH_METHODS, features),
    ),
    token_endpoint_auth_signing_alg_values_supported: nonEmptyOrUndefined(
      served(TOKEN_AUTH_SIGNING_ALGS, features),
    ),
    // NOTE: SMART on openEHR, Authentication, "Deprecated Flows": the authorization code flow
    // only, so code is the one response type.
    response_types_supported: isServed(["authorize"], features) ? ["code"] : undefined,
    // NOTE: RFC 8414 §2: an omitted response_modes_supported defaults to ["query", "fragment"];
    // SMART App Launch 2.2, Conformance, neither requires nor forbids the member. The authorize
    // endpoint redirects with its parameters in the query only.
    response_modes_supported: isServed(["authorize"], features) ? ["query"] : undefined,
    // NOTE: SMART App Launch 2.2, App Launch, PKCE: S256 is checked at authorize and token.
    code_challenge_methods_supported: isServed(["authorize", "token"], features)
      ? ["S256"]
      : undefined,
    scopes_supported: nonEmptyOrUndefined(served(SCOPES, features)),
    capabilities: served(CAPABILITIES, features),
    services: isServed(ENDPOINT_FEATURES.services, features)
      ? {
          // NOTE: SMART on openEHR, Service Discovery, "Services": org.openehr.rest is required;
          // its base is the launcher's proxy, never the CDR itself.
          "org.openehr.rest": {
            baseUrl: openehrRestBase(issuer),
            // NOTE: SMART on openEHR, Service Discovery, "Services": version is the CDR's release,
            // left out when unknown; description names a CDR the developer named (section 3.12).
            description:
              service.remoteBaseUrl === undefined
                ? OPENEHR_REST_DESCRIPTION
                : `Launcher proxy to the openEHR CDR at ${service.remoteBaseUrl}`,
            ...(service.version === undefined ? {} : { version: service.version }),
            documentation: itsRestDocumentation(service.version ?? PROXY_ITS_REST_RELEASE),
          },
        }
      : undefined,
  };
  return dropUndefined(document);
}

/** What the `org.openehr.rest` entry says of the CDR behind the proxy. */
export interface OpenehrService {
  /** The ITS-REST release of the CDR; unset leaves `version` out. */
  readonly version?: string | undefined;
  /** The base URL of a CDR the developer named; unset for the configured CDR. */
  readonly remoteBaseUrl?: string | undefined;
}

/** An object whose optional fields may also hold `undefined`, before {@link dropUndefined}. */
type Loose<T> = { [K in keyof T]?: T[K] | undefined };

/** Returns a copy without the fields whose value is `undefined`, so JSON and equality agree. */
function dropUndefined<T extends object>(value: Loose<T>): T {
  // NOTE: dropping the undefined-valued keys turns Loose<T> into T; Object.fromEntries cannot type it.
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}
