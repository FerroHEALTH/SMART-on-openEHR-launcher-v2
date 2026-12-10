// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

declare const scopeBrand: unique symbol;
declare const scopeSetBrand: unique symbol;

/**
 * One scope token in its canonical form, as the parser accepted it.
 *
 * Only {@link parseScope}, {@link parseScopeToken} and the grant functions make one, so a raw
 * string never stands in for a checked scope (RFC 6749 §3.3, `scope-token`).
 */
export type Scope = string & { readonly [scopeBrand]: "Scope" };

/** The compartment of a resource scope (SMART on openEHR, "Resource Scopes"). */
export type ScopeContext = "patient" | "user" | "system";

/** The resource family of a resource scope, without its trailing `-` (SMART on openEHR, "Resource Scopes"). */
export type ScopeFamily = "template" | "composition" | "aql";

/** One permission letter (SMART on openEHR, "Resource Scopes"; SMART App Launch 2.2, `.cruds`). */
export type Permission = "c" | "r" | "u" | "d" | "s";

/** The permission letters in the one order SMART App Launch 2.2 admits (`.cruds`). */
export const PERMISSION_ORDER: readonly Permission[] = ["c", "r", "u", "d", "s"];

/** One side of a qualified id pattern: a whole-segment wildcard or a decoded literal. */
export type Segment =
  | { readonly kind: "wildcard" }
  | { readonly kind: "literal"; readonly value: string };

/**
 * The id pattern of a resource scope, with every literal percent-decoded.
 *
 * `any` is the pattern `*`; `bare` is an id with no `::` (an ADL 1.4 template id, a stored query
 * without a namespace); `qualified` is `namespace::name` with either side a wildcard.
 */
export type IdPattern =
  | { readonly kind: "any" }
  | { readonly kind: "bare"; readonly id: string }
  | { readonly kind: "qualified"; readonly namespace: Segment; readonly name: Segment };

/** A `<compartment>/<family>-<id-pattern>.<permissions>` scope (SMART on openEHR, "Resource Scopes"). */
export interface ResourceScope {
  readonly kind: "resource";
  readonly scope: Scope;
  readonly context: ScopeContext;
  readonly family: ScopeFamily;
  readonly pattern: IdPattern;
  /** The letters, in `cruds` order, without repeats, never empty. */
  readonly permissions: readonly Permission[];
}

/** A launch context scope the launcher offers (SMART on openEHR, "Context Selection"). */
export interface LaunchScope {
  readonly kind: "launch";
  readonly scope: Scope;
  readonly value: "launch" | "launch/patient" | "launch/episode";
}

/** An identity scope the launcher offers (OpenID Connect Core 1.0 §3.1.2.1, §5.4). */
export interface IdentityScope {
  readonly kind: "identity";
  readonly scope: Scope;
  readonly value: "openid" | "profile";
}

/** A refresh token scope (SMART App Launch 2.2, "Scopes for requesting a refresh token"). */
export interface RefreshScope {
  readonly kind: "refresh";
  readonly scope: Scope;
  readonly value: "offline_access" | "online_access";
}

/**
 * Why a well-formed scope is never granted by the launcher.
 *
 * - `fhir-resource`: a FHIR resource scope; the launcher serves no FHIR API.
 * - `fhir-launch-context`: `launch/encounter`, a FHIR Encounter context.
 * - `unknown-launch-context`: a lowercase `launch/<type>` no specification the launcher follows defines.
 * - `launch-context-role`: a `launch/<type>?role=<uri>` context with a role, which the launcher does not offer.
 * - `fhir-user`: `fhirUser`, which needs a FHIR resource for the user.
 * - `extension`: a `__` or URI extension scope (SMART App Launch 2.2, "Extensibility").
 * - `unknown`: any other token RFC 6749 §3.3 admits.
 */
export type UnsupportedReason =
  | "fhir-resource"
  | "fhir-launch-context"
  | "unknown-launch-context"
  | "launch-context-role"
  | "fhir-user"
  | "extension"
  | "unknown";

/** A well-formed scope the launcher leaves out of every grant (RFC 6749 §3.3). */
export interface UnsupportedScope {
  readonly kind: "unsupported";
  readonly scope: Scope;
  readonly reason: UnsupportedReason;
}

/** One parsed scope token. */
export type ParsedScope =
  | ResourceScope
  | LaunchScope
  | IdentityScope
  | RefreshScope
  | UnsupportedScope;

/**
 * The parsed tokens of one `scope` value, in request order, duplicates removed.
 *
 * Only the parser and the grant functions make one; the token and the proxy compare these, never a
 * space-separated string.
 */
export type ScopeSet = readonly ParsedScope[] & { readonly [scopeSetBrand]: "ScopeSet" };

/**
 * The grammar rule a malformed token breaks.
 *
 * Each value pairs with one `error_description` text that names the token and the fix.
 */
export type MalformedRule =
  | "case"
  | "unknown-resource"
  | "missing-permissions"
  | "empty-permissions"
  | "v1-suffix"
  | "search-suffix"
  | "unknown-letter"
  | "uppercase-letter"
  | "repeated-letter"
  | "letter-order"
  | "above-ceiling"
  | "patient-template"
  | "empty-id"
  | "empty-segment"
  | "extra-separator"
  | "double-wildcard"
  | "partial-wildcard"
  | "bad-percent-encoding"
  | "lowercase-hex"
  | "non-canonical-encoding"
  | "not-utf8"
  | "reserved-query-name"
  | "unknown-launch-context"
  | "launch-role";

/** The flows whose scope rules differ (SMART App Launch 2.2, "App Launch" and "Backend Services"). */
export type ScopeFlow = "authorization_code" | "client_credentials";

/**
 * A refusal of a requested `scope`, as a value the caller branches on.
 *
 * Every member carries a `description` fit for `error_description`: it holds only the characters
 * RFC 6749 §5.2 allows there and names the token and the rule it breaks.
 */
export type ScopeError =
  | { readonly kind: "empty"; readonly description: string }
  | { readonly kind: "spacing"; readonly description: string }
  | {
      readonly kind: "forbidden-character";
      readonly position: number;
      readonly codePoint: number;
      readonly description: string;
    }
  | {
      readonly kind: "malformed";
      readonly token: string;
      readonly rule: MalformedRule;
      readonly description: string;
    }
  | { readonly kind: "patient-without-launch"; readonly token: Scope; readonly description: string }
  | { readonly kind: "launch-without-parameter"; readonly description: string }
  | {
      readonly kind: "wrong-flow";
      readonly token: Scope;
      readonly flow: ScopeFlow;
      readonly description: string;
    }
  | {
      readonly kind: "not-originally-granted";
      readonly token: Scope;
      readonly description: string;
    };

/** The OAuth `error` codes a {@link ScopeError} maps to (RFC 6749 §4.1.2.1, §5.2). */
export type ScopeErrorCode = "invalid_scope" | "invalid_request";

/**
 * Returns the OAuth `error` code for a scope refusal.
 *
 * A `launch` scope without the `launch` request parameter is `invalid_request`; every other refusal
 * is `invalid_scope`.
 */
export function scopeErrorCode(error: ScopeError): ScopeErrorCode {
  switch (error.kind) {
    // NOTE: SMART on openEHR, "Embedded iFrame Launch": `launch` "Must be accompanied by the
    // `launch` parameter", so its absence is a missing request parameter (RFC 6749 §4.1.2.1).
    case "launch-without-parameter":
      return "invalid_request";
    case "empty":
    case "spacing":
    case "forbidden-character":
    case "malformed":
    case "patient-without-launch":
    case "wrong-flow":
    case "not-originally-granted":
      return "invalid_scope";
    default: {
      const unreachable: never = error;
      return unreachable;
    }
  }
}
