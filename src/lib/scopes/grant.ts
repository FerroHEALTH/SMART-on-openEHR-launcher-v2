// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../result";
import { formatPattern, patternContains, setCovers } from "./match";
import { toScopeSet } from "./parse";
import type {
  ParsedScope,
  Permission,
  ResourceScope,
  Scope,
  ScopeError,
  ScopeSet,
  UnsupportedReason,
} from "./types";
import { PERMISSION_ORDER } from "./types";

/**
 * The circumstances of a grant that the scope rules depend on.
 *
 * In the authorization code flow, `launchType` `ehr` means the authorize request carried the
 * `launch` parameter, `episodeContext` says whether the launcher advertises
 * `context-openehr-episode`, `noEpisode` whether the launch options choose no episode, and
 * `userinfo` whether it serves the UserInfo endpoint that `profile` needs. `registered` holds the scopes of a simulated client registration;
 * without one, every offered scope may be granted.
 */
export type GrantCircumstances =
  | {
      readonly flow: "authorization_code";
      readonly launchType: "ehr" | "standalone";
      readonly episodeContext: boolean;
      readonly noEpisode?: boolean;
      readonly userinfo: boolean;
      readonly registered?: ScopeSet;
    }
  | { readonly flow: "client_credentials"; readonly registered?: ScopeSet };

/** Why a requested scope is left out of a grant; the consent screen shows each one. */
export type WithheldReason =
  | UnsupportedReason
  | "episode-context-not-offered"
  | "episode-without-ehr-context"
  | "episode-declined-by-options"
  | "profile-not-offered"
  | "online-access-needs-ehr-launch"
  | "online-access-with-offline-access"
  | "not-registered";

/** A requested scope left out of the grant, with its reason. */
export interface WithheldScope {
  readonly scope: Scope;
  readonly reason: WithheldReason;
}

/** A requested scope granted only in part, and the narrower scopes granted in its place. */
export interface NarrowedScope {
  readonly requested: Scope;
  readonly grantedAs: readonly Scope[];
}

/** The outcome of granting a requested scope set. */
export interface Grant {
  /** The granted scopes in request order, duplicates removed: the token response `scope`. */
  readonly granted: ScopeSet;
  readonly withheld: readonly WithheldScope[];
  readonly narrowed: readonly NarrowedScope[];
}

function namespaceOf(scope: ParsedScope): string {
  const slash = scope.scope.indexOf("/");
  return slash < 0 ? scope.scope : scope.scope.slice(0, slash);
}

// NOTE: SMART on openEHR, "Resource Scopes": `system` acts "without a user context"; SMART App
// Launch 2.2, "Backend Services", "Scopes": backend scopes "will be `system/` scopes".
function checkFlow(requested: ScopeSet, circumstances: GrantCircumstances): ScopeError | undefined {
  for (const scope of requested) {
    const ns = namespaceOf(scope);
    if (circumstances.flow === "authorization_code" && ns === "system") {
      return {
        kind: "wrong-flow",
        token: scope.scope,
        flow: circumstances.flow,
        description: `scope \`${scope.scope}\`: system/ scopes belong to the client_credentials grant`,
      };
    }
    const userBound =
      ["patient", "user", "launch"].includes(ns) ||
      scope.kind === "identity" ||
      scope.kind === "refresh" ||
      scope.scope === "fhirUser";
    if (circumstances.flow === "client_credentials" && userBound) {
      return {
        kind: "wrong-flow",
        token: scope.scope,
        flow: circumstances.flow,
        description: `scope \`${scope.scope}\`: the client_credentials grant takes system/ scopes only, without launch, identity or refresh scopes`,
      };
    }
  }
  return undefined;
}

function checkLaunch(
  requested: ScopeSet,
  launchType: "ehr" | "standalone",
): ScopeError | undefined {
  const values = new Set<string>(requested.map((s) => s.scope));
  if (values.has("launch") && launchType === "standalone") {
    return {
      kind: "launch-without-parameter",
      description: "scope `launch` needs the launch request parameter of an EHR launch",
    };
  }
  // NOTE: SMART App Launch 2.2, "Apps that launch from the EHR" and "Standalone apps": the server
  // MAY refuse `patient/` scopes without a launch scope; the launcher refuses (S5, D7).
  const patient = requested.find((s) => namespaceOf(s) === "patient");
  if (patient !== undefined && !values.has("launch") && !values.has("launch/patient")) {
    return {
      kind: "patient-without-launch",
      token: patient.scope,
      description: `scope \`${patient.scope}\`: patient/ scopes need launch or launch/patient`,
    };
  }
  return undefined;
}

function withheldReason(
  scope: ParsedScope,
  requested: ScopeSet,
  circumstances: GrantCircumstances,
): WithheldReason | undefined {
  if (scope.kind === "unsupported") return scope.reason;
  // NOTE: SMART on openEHR, "Experimental: Episode Context": `launch/episode` needs the
  // `context-openehr-episode` capability.
  if (scope.kind === "launch" && scope.value === "launch/episode") {
    if (circumstances.flow !== "authorization_code" || !circumstances.episodeContext) {
      return "episode-context-not-offered";
    }
    // NOTE: RFC 6749 §3.3: the server "MAY fully or partially ignore the scope requested"; SMART App
    // Launch 2.2, "Scopes and Launch Context": "A server can decide which launch context" to provide.
    return circumstances.noEpisode === true ? "episode-declined-by-options" : undefined;
  }
  // NOTE: OpenID Connect Core 1.0 §5.4: the `profile` claims come from the UserInfo endpoint, so
  // `profile` is granted only while that endpoint is served, as discovery lists it (S7).
  if (scope.kind === "identity" && scope.value === "profile") {
    return circumstances.flow === "authorization_code" && circumstances.userinfo
      ? undefined
      : "profile-not-offered";
  }
  // NOTE: SMART App Launch 2.2, "Refresh access token": `online_access` is "for EHR Launch";
  // with both refresh scopes, `offline_access` wins (our own design).
  if (scope.kind === "refresh" && scope.value === "online_access") {
    if (circumstances.flow !== "authorization_code" || circumstances.launchType !== "ehr")
      return "online-access-needs-ehr-launch";
    if (requested.some((s) => s.scope === "offline_access"))
      return "online-access-with-offline-access";
  }
  return undefined;
}

function brandScope(text: string): Scope {
  return text as Scope;
}

/**
 * Returns the parts of a resource scope that a registration grants, narrowed letter by letter.
 *
 * Each registered scope of the same context and family whose pattern contains the requested one,
 * or is contained by it, yields the narrower pattern with the letters both share. Results with the
 * same pattern merge. No specification governs the narrowing: our own design.
 */
export function narrowToRegistration(
  requested: ResourceScope,
  registered: ScopeSet,
): readonly ResourceScope[] {
  const byPattern = new Map<
    string,
    { pattern: ResourceScope["pattern"]; letters: Set<Permission> }
  >();
  for (const reg of registered) {
    if (
      reg.kind !== "resource" ||
      reg.context !== requested.context ||
      reg.family !== requested.family
    )
      continue;
    const pattern = patternContains(reg.pattern, requested.pattern)
      ? requested.pattern
      : patternContains(requested.pattern, reg.pattern)
        ? reg.pattern
        : undefined;
    if (pattern === undefined) continue;
    const shared = requested.permissions.filter((p) => reg.permissions.includes(p));
    if (shared.length === 0) continue;
    const key = formatPattern(pattern);
    const entry = byPattern.get(key) ?? { pattern, letters: new Set<Permission>() };
    for (const p of shared) entry.letters.add(p);
    byPattern.set(key, entry);
  }
  return [...byPattern.entries()].map(([text, { pattern, letters }]) => {
    const permissions = PERMISSION_ORDER.filter((p) => letters.has(p));
    const scope = brandScope(
      `${requested.context}/${requested.family}-${text}.${permissions.join("")}`,
    );
    return {
      kind: "resource",
      scope,
      context: requested.context,
      family: requested.family,
      pattern,
      permissions,
    };
  });
}

/**
 * Applies the launcher's scope rules to a parsed request and returns the grant.
 *
 * Refuses `system/` in the authorization code flow, every other scope but extensions in the client
 * credentials grant, `launch` outside an EHR launch, and `patient/` without `launch` or
 * `launch/patient` in the request or in the grant a registration leaves. Leaves
 * out the scopes the launcher does not offer, and `launch/episode` when the launch options choose no
 * episode or the launch has no EHR in context. With a registration, grants each scope a registered scope covers and narrows the rest
 * to what the registration allows (SMART on openEHR,
 * "Scopes": validate "against the Application registration metadata"; RFC 6749 §3.3).
 */
export function grantScopes(
  requested: ScopeSet,
  circumstances: GrantCircumstances,
): Result<Grant, ScopeError> {
  const flowError = checkFlow(requested, circumstances);
  if (flowError !== undefined) return err(flowError);
  if (circumstances.flow === "authorization_code") {
    const launchError = checkLaunch(requested, circumstances.launchType);
    if (launchError !== undefined) return err(launchError);
  }
  const granted: ParsedScope[] = [];
  const withheld: WithheldScope[] = [];
  const narrowed: NarrowedScope[] = [];
  const registered = circumstances.registered;
  for (const scope of requested) {
    const reason = withheldReason(scope, requested, circumstances);
    if (reason !== undefined) {
      withheld.push({ scope: scope.scope, reason });
    } else if (registered === undefined || setCovers(registered, scope)) {
      granted.push(scope);
    } else if (scope.kind !== "resource") {
      withheld.push({ scope: scope.scope, reason: "not-registered" });
    } else {
      const parts = narrowToRegistration(scope, registered);
      if (parts.length === 0) {
        withheld.push({ scope: scope.scope, reason: "not-registered" });
      } else {
        granted.push(...parts);
        narrowed.push({ requested: scope.scope, grantedAs: parts.map((p) => p.scope) });
      }
    }
  }
  const grantedSet = toScopeSet(withheldEpisode(granted, withheld, circumstances));
  const contextError = checkGrantedContext(grantedSet);
  if (contextError !== undefined) return err(contextError);
  return ok({ granted: grantedSet, withheld, narrowed });
}

/**
 * Moves a granted `launch/episode` to the withheld scopes when the launch has no EHR in context.
 *
 * An embedded launch always carries an EHR in its `launch` value; a standalone launch has one only
 * when `launch/patient` survives the grant, since an episode is a folder in one EHR's directory.
 */
function withheldEpisode(
  granted: readonly ParsedScope[],
  withheld: WithheldScope[],
  circumstances: GrantCircumstances,
): readonly ParsedScope[] {
  if (circumstances.flow !== "authorization_code" || circumstances.launchType === "ehr") {
    return granted;
  }
  if (granted.some((s) => s.scope === "launch/patient")) return granted;
  const episode = granted.find((s) => s.scope === "launch/episode");
  if (episode === undefined) return granted;
  // NOTE: RFC 6749 §3.3: the server "MAY fully or partially ignore the scope requested"; SMART App
  // Launch 2.2, "Scopes and Launch Context": "A server can decide which launch context" to provide.
  withheld.push({ scope: episode.scope, reason: "episode-without-ehr-context" });
  return granted.filter((s) => s !== episode);
}

// NOTE: SMART App Launch 2.2, "Apps that launch from the EHR", "Standalone apps": the server MAY
// refuse `patient/` without a launch scope; refused (not dropped) on the grant too (S5, D7).
function checkGrantedContext(granted: ScopeSet): ScopeError | undefined {
  const patient = granted.find((s) => namespaceOf(s) === "patient");
  if (patient === undefined) return undefined;
  if (granted.some((s) => s.scope === "launch" || s.scope === "launch/patient")) return undefined;
  return {
    kind: "patient-without-launch",
    token: patient.scope,
    description: `scope \`${patient.scope}\`: patient/ scopes need launch or launch/patient, and the client registration grants neither`,
  };
}

/**
 * Returns the scopes of a refresh, which may be fewer than the original grant but never wider.
 *
 * A missing `scope` keeps the original grant. Every requested scope must be covered by the
 * original grant by {@link setCovers} (RFC 6749 §6: "MUST NOT include any scope not originally
 * granted"; SMART App Launch 2.2, "Refresh access token"); reading "strict sub-set" as "no wider"
 * is our own reading (S6).
 */
export function narrowForRefresh(
  original: ScopeSet,
  requested: ScopeSet | undefined,
): Result<ScopeSet, ScopeError> {
  if (requested === undefined) return ok(original);
  for (const scope of requested) {
    if (!setCovers(original, scope)) {
      return err({
        kind: "not-originally-granted",
        token: scope.scope,
        description: `scope \`${scope.scope}\`: a refresh may not ask for a scope the original grant does not cover`,
      });
    }
  }
  return ok(requested);
}
