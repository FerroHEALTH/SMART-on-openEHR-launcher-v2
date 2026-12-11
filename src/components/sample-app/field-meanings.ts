// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { FieldTable } from "@/lib/sample-app/explain";

const SAL_TOKEN = 'SMART App Launch 2.2, "Obtain access token"';
const SAL_CONTEXT = 'SMART App Launch 2.2, "Launch context arrives with your access_token"';
const SAL_METADATA = 'SMART App Launch 2.2, Conformance, "Metadata"';
const SOE_CONTEXT = 'SMART on openEHR, Authorization, "Context Selection"';
const PRIVATE = "RFC 9068 §2.2.2, a private claim of this launcher";

/**
 * The members of a token response (SMART App Launch 2.2, "Obtain access token" and "Refresh
 * access token"; SMART on openEHR, "Context Selection").
 */
export const TOKEN_RESPONSE_FIELDS: FieldTable = {
  access_token: {
    meaning: "The token the app sends as a Bearer token to the openEHR API and UserInfo.",
    source: SAL_TOKEN,
  },
  token_type: {
    meaning: "Always Bearer: the app sends the token in the Authorization header.",
    source: `${SAL_TOKEN}; RFC 6750 §2.1`,
  },
  expires_in: {
    meaning: "How many seconds the access token lives, counted from this response.",
    source: SAL_TOKEN,
  },
  scope: {
    meaning: "The scopes granted, which can be fewer than the app asked for.",
    source: `${SAL_TOKEN}; RFC 6749 §3.3`,
  },
  id_token: {
    meaning: "The signed-in user's identity, sent because the app asked for openid.",
    source: `${SAL_TOKEN}; OpenID Connect Core 1.0 §3.1.3.3`,
  },
  refresh_token: {
    meaning: "Gets a new access token without the user; each new one replaces the last.",
    source: 'SMART App Launch 2.2, "Refresh access token"',
  },
  ehrId: {
    meaning: "The openEHR EHR in context: the patient the app works on.",
    source: SOE_CONTEXT,
  },
  episodeId: {
    meaning: "The episode in context; on this launcher, a folder path in the EHR's directory.",
    source: `${SOE_CONTEXT}; SMART on openEHR, "Experimental: Episode Context"`,
  },
  need_patient_banner: {
    meaning: "Whether the app must show its own patient banner (false: the EHR shows one).",
    source: SAL_CONTEXT,
  },
  smart_style_url: {
    meaning: "Where the app can read the EHR's style parameters.",
    source: SAL_CONTEXT,
  },
};

/** The header parameters of a signed JWT (RFC 7515 §4.1). */
export const JWT_HEADER_FIELDS: FieldTable = {
  alg: { meaning: "The algorithm that signed the token.", source: "RFC 7515 §4.1.1" },
  kid: {
    meaning: "The key in the issuer's key set (jwks_uri) that checks the signature.",
    source: "RFC 7515 §4.1.4",
  },
  typ: {
    meaning: "The token's media type: at+jwt marks an access token, JWT an id_token.",
    source: "RFC 7515 §4.1.9; RFC 9068 §2.1",
  },
};

const REGISTERED: FieldTable = {
  iss: { meaning: "The issuer that signed the token.", source: "RFC 7519 §4.1.1" },
  sub: { meaning: "The signed-in user.", source: "RFC 7519 §4.1.2" },
  iat: { meaning: "When the token was issued.", source: "RFC 7519 §4.1.6" },
  exp: { meaning: "When the token stops being accepted.", source: "RFC 7519 §4.1.4" },
  jti: { meaning: "This token's unique id.", source: "RFC 7519 §4.1.7" },
  auth_time: {
    meaning: "When the user signed in.",
    source: "OpenID Connect Core 1.0 §2",
  },
};

/** The claims of the launcher's access token (RFC 9068 §2.2). */
export const ACCESS_TOKEN_CLAIMS: FieldTable = {
  ...REGISTERED,
  aud: {
    meaning: "Who accepts the token: the openEHR base and, with openid, the UserInfo endpoint.",
    source: "RFC 9068 §2.2, §3",
  },
  client_id: { meaning: "The client the token was issued to.", source: "RFC 9068 §2.2" },
  scope: {
    meaning: "The granted scopes that mean something to the audiences named in aud.",
    source: "RFC 9068 §2.2.3",
  },
  ehrId: {
    meaning: "The EHR in context, so the proxy holds patient/ scopes to it.",
    source: `${SOE_CONTEXT}; ${PRIVATE}`,
  },
  episodeId: { meaning: "The episode in context.", source: `${SOE_CONTEXT}; ${PRIVATE}` },
  need_patient_banner: {
    meaning: "The banner value of the token response, for introspection.",
    source: `${SAL_CONTEXT}; ${PRIVATE}`,
  },
  fam: {
    meaning: "The refresh family: every token of this launch shares it.",
    source: PRIVATE,
  },
  grant_scope: {
    meaning: "The scope of the whole grant, as the token response named it.",
    source: PRIVATE,
  },
  sim_error: {
    meaning: "The request-time error the launch options simulate at the proxy.",
    source: PRIVATE,
  },
  cdr: {
    meaning: "The credential of the CDR you named, sealed so only the launcher can read it.",
    source: `RFC 9068 §6; ${PRIVATE}`,
  },
  cdr_choice: {
    meaning: "The CDR you named for this launch, so the proxy forwards to it.",
    source: PRIVATE,
  },
};

/** The claims of the `id_token` (OpenID Connect Core 1.0 §2). */
export const ID_TOKEN_CLAIMS: FieldTable = {
  ...REGISTERED,
  iss: {
    meaning: "The issuer; the app checks it equals the iss it launched with.",
    source: "OpenID Connect Core 1.0 §2, §3.1.3.7",
  },
  sub: {
    meaning: "The signed-in user's stable id at this issuer.",
    source: "OpenID Connect Core 1.0 §2",
  },
  aud: {
    meaning: "The client the token is for: the app's client_id.",
    source: "OpenID Connect Core 1.0 §2",
  },
  nonce: {
    meaning: "The nonce the app sent to authorize; the app checked it matches.",
    source: "OpenID Connect Core 1.0 §2, §3.1.3.7",
  },
};

/** The claims UserInfo answers (OpenID Connect Core 1.0 §5.1, §5.3.2). */
export const USERINFO_CLAIMS: FieldTable = {
  sub: {
    meaning: "The signed-in user; it must equal the id_token's sub.",
    source: "OpenID Connect Core 1.0 §5.3.2",
  },
  name: { meaning: "The user's full name.", source: "OpenID Connect Core 1.0 §5.1" },
  given_name: { meaning: "The user's given name.", source: "OpenID Connect Core 1.0 §5.1" },
  family_name: { meaning: "The user's family name.", source: "OpenID Connect Core 1.0 §5.1" },
};

/** The members of a SMART on openEHR discovery document. */
export const DISCOVERY_FIELDS: FieldTable = {
  issuer: { meaning: "The issuer every token names in iss.", source: SAL_METADATA },
  jwks_uri: { meaning: "The key set that checks the tokens' signatures.", source: SAL_METADATA },
  authorization_endpoint: {
    meaning: "Where the app sends the user to authorize.",
    source: SAL_METADATA,
  },
  token_endpoint: {
    meaning: "Where the app exchanges a code or a refresh token for tokens.",
    source: SAL_METADATA,
  },
  introspection_endpoint: {
    meaning: "Where a client can ask whether a token is active.",
    source: `${SAL_METADATA}; RFC 7662`,
  },
  introspection_endpoint_auth_methods_supported: {
    meaning: "How a caller authenticates at the introspection endpoint.",
    source: "RFC 8414 §2",
  },
  introspection_endpoint_auth_signing_alg_values_supported: {
    meaning: "The algorithms a caller may sign its introspection assertion with.",
    source: "RFC 8414 §2",
  },
  userinfo_endpoint: {
    meaning: "Where the app reads the signed-in user's claims.",
    source: "OpenID Connect Discovery 1.0 §3",
  },
  grant_types_supported: {
    meaning: "The grants the token endpoint accepts.",
    source: SAL_METADATA,
  },
  token_endpoint_auth_methods_supported: {
    meaning: "How a client authenticates at the token endpoint; none is a public client.",
    source: SAL_METADATA,
  },
  token_endpoint_auth_signing_alg_values_supported: {
    meaning: "The algorithms a client may sign its private_key_jwt assertion with.",
    source: "RFC 8414 §2",
  },
  response_types_supported: {
    meaning: "The response_type values authorize accepts.",
    source: SAL_METADATA,
  },
  response_modes_supported: {
    meaning: "How authorize returns its answer to the redirect URI.",
    source: "RFC 8414 §2",
  },
  code_challenge_methods_supported: {
    meaning: "The PKCE methods: S256 is required and plain is never listed.",
    source: SAL_METADATA,
  },
  scopes_supported: { meaning: "Scopes a client may ask for.", source: SAL_METADATA },
  capabilities: { meaning: "The SMART capabilities the server supports.", source: SAL_METADATA },
  services: {
    meaning: "The APIs the platform serves; org.openehr.rest is the openEHR REST base.",
    source: 'SMART on openEHR, Service Discovery, "Services"',
  },
};

/** The members of the ITS-REST `Options` answer to `OPTIONS /` (ITS-REST 1.1.0, System API). */
export const SERVER_OPTIONS_FIELDS: FieldTable = {
  solution: { meaning: "The CDR product.", source: "ITS-REST 1.1.0, System API, Options" },
  solution_version: {
    meaning: "The CDR product's version.",
    source: "ITS-REST 1.1.0, System API, Options",
  },
  vendor: { meaning: "Who makes the CDR.", source: "ITS-REST 1.1.0, System API, Options" },
  restapi_specs_version: {
    meaning: "The ITS-REST release the CDR implements.",
    source: "ITS-REST 1.1.0, System API, Options",
  },
  conformance_profile: {
    meaning: "The ITS-REST conformance profile the CDR claims.",
    source: "ITS-REST 1.1.0, System API, Options",
  },
  endpoints: {
    meaning: "The API groups the CDR serves.",
    source: "ITS-REST 1.1.0, System API, Options",
  },
};

const EHR_API = "ITS-REST 1.1.0, EHR API";

/** The members of an `EHR` (ITS-REST 1.1.0, EHR API, `GET /ehr/{ehr_id}`). */
export const EHR_FIELDS: FieldTable = {
  _type: { meaning: "The openEHR type of the answer.", source: EHR_API },
  ehr_id: { meaning: "The EHR's id: the ehrId of the launch context.", source: EHR_API },
  system_id: { meaning: "The system that holds the EHR.", source: EHR_API },
  time_created: { meaning: "When the EHR was created.", source: EHR_API },
  ehr_status: { meaning: "A reference to the EHR's EHR_STATUS.", source: EHR_API },
  ehr_access: { meaning: "A reference to the EHR's access settings.", source: EHR_API },
};

/** The members of an `EHR_STATUS` (ITS-REST 1.1.0, EHR API, `GET /ehr/{ehr_id}/ehr_status`). */
export const EHR_STATUS_FIELDS: FieldTable = {
  _type: { meaning: "The openEHR type of the answer.", source: EHR_API },
  uid: { meaning: "The id of this EHR_STATUS version.", source: EHR_API },
  archetype_node_id: { meaning: "The archetype the status follows.", source: EHR_API },
  name: { meaning: "The status's name.", source: EHR_API },
  subject: {
    meaning: "Who the EHR is about, as a pseudonymous reference; PARTY_SELF names no one.",
    source: EHR_API,
  },
  is_queryable: { meaning: "Whether AQL includes this EHR.", source: EHR_API },
  is_modifiable: { meaning: "Whether the EHR accepts new data.", source: EHR_API },
  other_details: { meaning: "Further details the CDR keeps.", source: EHR_API },
};

/** The members of a directory `FOLDER` (ITS-REST 1.1.0, EHR API, Directory). */
export const FOLDER_FIELDS: FieldTable = {
  _type: { meaning: "The openEHR type of the answer.", source: `${EHR_API}, Directory` },
  uid: { meaning: "The folder's id.", source: `${EHR_API}, Directory` },
  name: {
    meaning: "The folder's name: the last part of the path.",
    source: `${EHR_API}, Directory`,
  },
  archetype_node_id: {
    meaning: "The archetype the folder follows.",
    source: `${EHR_API}, Directory`,
  },
  folders: { meaning: "The folders inside this one.", source: `${EHR_API}, Directory` },
  items: {
    meaning: "References to the compositions the episode holds.",
    source: `${EHR_API}, Directory`,
  },
};
