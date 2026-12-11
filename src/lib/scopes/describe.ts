// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { WithheldReason } from "./grant";
import type {
  IdPattern,
  LaunchScope,
  ParsedScope,
  Permission,
  ResourceScope,
  ScopeFamily,
  Segment,
} from "./types";
import { PERMISSION_ORDER } from "./types";

/** Who a consent screen speaks to: the simulated practitioner or the patient. */
export type ConsentAudience = "practitioner" | "patient";

/** One granted scope in plain language, as the consent screen shows it. */
export interface ScopeDescription {
  /** The scope token, in its canonical form. */
  readonly scope: string;
  /** One sentence that says what the app may do. */
  readonly summary: string;
  /** Further sentences: what a wildcard matches, what a refresh token lasts. */
  readonly details: readonly string[];
  /** Whether the scope matches every id of its kind through a wildcard. */
  readonly broad: boolean;
}

const VERBS: Readonly<Record<ScopeFamily, Readonly<Record<Permission, string>>>> = {
  template: { c: "upload", r: "read", u: "update", d: "delete", s: "search" },
  composition: { c: "create", r: "read", u: "update", d: "delete", s: "search" },
  aql: { c: "create", r: "read", u: "update", d: "delete", s: "run" },
};

/** Returns `items` as an English list: "a", "a and b", "a, b and c". */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function verbs(scope: ResourceScope): string {
  const family = VERBS[scope.family];
  return joinList(
    PERMISSION_ORDER.filter((p) => scope.permissions.includes(p)).map((p) => family[p]),
  );
}

const quoted = (text: string) => `“${text}”`;

const NOUN: Readonly<Record<ScopeFamily, string>> = {
  template: "template",
  composition: "template",
  aql: "stored query",
};

function qualifiedPhrase(namespace: Segment, name: Segment, noun: string): string {
  if (namespace.kind === "literal" && name.kind === "literal") {
    return `the ${noun} ${quoted(`${namespace.value}::${name.value}`)}`;
  }
  if (namespace.kind === "literal")
    return `any ${noun} in the namespace ${quoted(namespace.value)}`;
  if (name.kind === "literal") return `the ${noun} named ${quoted(name.value)} in any namespace`;
  return `any ${noun} whose id has a namespace (namespace::name)`;
}

function patternPhrase(pattern: IdPattern, family: ScopeFamily): string {
  const noun = NOUN[family];
  switch (pattern.kind) {
    case "any":
      return family === "aql" ? "any stored query and any ad-hoc AQL query" : `any ${noun}`;
    case "bare":
      return `the ${noun} ${quoted(pattern.id)}`;
    case "qualified":
      return qualifiedPhrase(pattern.namespace, pattern.name, noun);
    default: {
      const unreachable: never = pattern;
      return unreachable;
    }
  }
}

function objectPhrase(scope: ResourceScope): string {
  const pattern = patternPhrase(scope.pattern, scope.family);
  switch (scope.family) {
    case "composition":
      return `compositions of ${pattern}`;
    case "template":
    case "aql":
      return pattern;
    default: {
      const unreachable: never = scope.family;
      return unreachable;
    }
  }
}

function compartmentPhrase(scope: ResourceScope, audience: ConsentAudience): string {
  switch (scope.context) {
    case "patient":
      return audience === "patient" ? "in your own EHR" : "in the EHR of the patient in context";
    case "user":
      return audience === "patient"
        ? "that you, the patient, may access"
        : "that you, the practitioner, may access";
    case "system":
      return "across the whole system, without a user";
    default: {
      const unreachable: never = scope.context;
      return unreachable;
    }
  }
}

function isBroad(pattern: IdPattern): boolean {
  return (
    pattern.kind === "any" ||
    (pattern.kind === "qualified" &&
      (pattern.namespace.kind === "wildcard" || pattern.name.kind === "wildcard"))
  );
}

function wildcardDetail(scope: ResourceScope): string | undefined {
  const { pattern } = scope;
  if (pattern.kind === "any") {
    return scope.family === "aql"
      ? "The wildcard * matches every stored query and lets the app send its own AQL: this is broad access."
      : "The wildcard * matches every template: this is broad access.";
  }
  if (pattern.kind !== "qualified" || !isBroad(pattern)) return undefined;
  return "A * in the id matches any value in that part of the id (namespace::name).";
}

function describeResource(scope: ResourceScope, audience: ConsentAudience): ScopeDescription {
  const summary = `${capitalise(verbs(scope))} ${objectPhrase(scope)} ${compartmentPhrase(scope, audience)}.`;
  const wildcard = wildcardDetail(scope);
  return {
    scope: scope.scope,
    summary,
    details: wildcard === undefined ? [] : [wildcard],
    broad: isBroad(scope.pattern),
  };
}

function plain(scope: string, summary: string, details: readonly string[] = []): ScopeDescription {
  return { scope, summary, details, broad: false };
}

function describeLaunch(value: LaunchScope["value"], audience: ConsentAudience): string {
  switch (value) {
    case "launch":
      return "Receive the context of this EHR launch: the EHR in context and, when one is open, the episode.";
    case "launch/patient":
      return audience === "patient"
        ? "Know which EHR is yours (ehrId)."
        : "Know which EHR is in context (ehrId); you choose one when the launch has none.";
    case "launch/episode":
      return "Know which episode is in context (episodeId); you choose one when the launch has none.";
    default: {
      const unreachable: never = value;
      return unreachable;
    }
  }
}

/**
 * Returns a granted scope in plain language for the consent screen: the permission letters as
 * verbs, the template or query id percent-decoded, and each wildcard explained (SMART on openEHR,
 * "Scopes"; SMART App Launch 2.2, "Scopes and Launch Context").
 *
 * A scope the launcher never grants gets a sentence that says so; the consent screen lists those
 * with {@link describeWithheld} instead.
 */
export function describeScope(scope: ParsedScope, audience: ConsentAudience): ScopeDescription {
  switch (scope.kind) {
    case "resource":
      return describeResource(scope, audience);
    case "launch":
      return plain(scope.scope, describeLaunch(scope.value, audience));
    case "identity":
      return scope.value === "openid"
        ? plain(scope.scope, "Know who you are: your user id (sub) in an ID token.")
        : plain(scope.scope, "Read your name (given and family name).");
    case "refresh":
      return scope.value === "offline_access"
        ? plain(scope.scope, "Keep access after you close the app, with a refresh token.", [
            "The refresh token works for 30 days after its last use, even when you are not signed in.",
          ])
        : plain(scope.scope, "Keep access while you stay signed in, with a refresh token.", [
            "The refresh token works for 8 hours after its last use.",
          ]);
    case "unsupported":
      return plain(
        scope.scope,
        `The launcher never grants this scope: ${describeWithheld(scope.reason)}.`,
      );
    default: {
      const unreachable: never = scope;
      return unreachable;
    }
  }
}

/** Returns why a requested scope is left out of the grant, as a clause for the consent screen. */
export function describeWithheld(reason: WithheldReason): string {
  switch (reason) {
    case "fhir-resource":
      return "it is a FHIR resource scope, and the launcher serves openEHR only";
    case "fhir-launch-context":
      return "it asks for a FHIR Encounter context, which an openEHR platform does not have";
    case "unknown-launch-context":
      return "it is a launch context that no specification the launcher follows defines";
    case "launch-context-role":
      return "it asks for a launch context with a role, which the launcher does not offer";
    case "fhir-user":
      return "fhirUser needs a FHIR resource for the user, which the launcher does not have";
    case "extension":
      return "it is an extension scope the launcher does not define";
    case "unknown":
      return "it is a scope the launcher does not know";
    case "episode-context-not-offered":
      return "the launcher does not advertise the context-openehr-episode capability";
    case "episode-without-ehr-context":
      return "the launch has no EHR in context (no launch/patient), and an episode belongs to an EHR";
    case "episode-declined-by-options":
      return "the launch options choose No episode, so the launch has no episode in context";
    case "profile-not-offered":
      return "the launcher does not serve the UserInfo endpoint that profile needs";
    case "online-access-needs-ehr-launch":
      return "online_access is for an EHR launch only (SMART App Launch 2.2, Refresh access token)";
    case "online-access-with-offline-access":
      return "offline_access is requested too and is granted in its place";
    case "not-registered":
      return "the client registration in the launch options does not allow it";
    default: {
      const unreachable: never = reason;
      return unreachable;
    }
  }
}

/**
 * The group a consent screen lists a granted scope under: `read` for a resource scope that only
 * reads or searches, `write` for one that may also create, update or delete, and `context` for
 * the launch, identity and refresh scopes. No specification governs this: our own design.
 */
export type ConsentGroup = "read" | "write" | "context";

/** Returns the {@link ConsentGroup} of a granted scope. */
export function consentGroup(scope: ParsedScope): ConsentGroup {
  if (scope.kind !== "resource") return "context";
  return scope.permissions.some((p) => p === "c" || p === "u" || p === "d") ? "write" : "read";
}
