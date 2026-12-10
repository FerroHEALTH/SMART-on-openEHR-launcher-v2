// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../result";
import type { MalformedRule, ParsedScope, Scope, ScopeError } from "./types";

const ABSOLUTE_URI = /^[A-Za-z][A-Za-z0-9+.-]*:.+$/;

/** Returns the refusal of a token that breaks a grammar rule, naming the token in its description. */
export function malformed(token: string, rule: MalformedRule, problem: string): ScopeError {
  return { kind: "malformed", token, rule, description: `scope \`${token}\`: ${problem}` };
}

/** Marks a token the parser has checked as a {@link Scope}. */
export function brand(token: string): Scope {
  return token as Scope;
}

// NOTE: SMART App Launch 2.2, "Scopes for requesting context data": launch context types are
// all lowercase; SMART on openEHR, "Context Selection" defines `launch/patient` and `launch/episode`.
/**
 * Parses the part of a `launch/...` token after the `/`.
 */
export function parseLaunch(token: string, rest: string): Result<ParsedScope, ScopeError> {
  const question = rest.indexOf("?");
  if (question >= 0)
    return parseLaunchRole(token, rest.slice(0, question), rest.slice(question + 1));
  const type = rest;
  if (type === "patient" || type === "episode") {
    return ok({
      kind: "launch",
      scope: brand(token),
      value: type === "patient" ? "launch/patient" : "launch/episode",
    });
  }
  if (/^[a-z]+$/.test(type)) {
    return ok({
      kind: "unsupported",
      scope: brand(token),
      reason: type === "encounter" ? "fhir-launch-context" : "unknown-launch-context",
    });
  }
  if (/^[a-z]+$/i.test(type))
    return err(
      malformed(token, "case", "launch context types are lowercase, as in `launch/patient`"),
    );
  return err(
    malformed(
      token,
      "unknown-launch-context",
      "a launch context scope is `launch/` followed by a lowercase type",
    ),
  );
}

// NOTE: SMART App Launch 2.2, "Scopes for requesting context data": `?role={role}`, "at most one
// role" per scope; a role is a URI, absolute unless the specification defines it ("fhirContext").
function parseLaunchRole(
  token: string,
  type: string,
  query: string,
): Result<ParsedScope, ScopeError> {
  if (!/^[a-z]+$/.test(type)) {
    return err(
      malformed(
        token,
        "unknown-launch-context",
        "a launch context scope is `launch/` followed by a lowercase type",
      ),
    );
  }
  const role = query.startsWith("role=") ? query.slice("role=".length) : undefined;
  if (role === undefined || role.includes("&") || role.includes("?") || !ABSOLUTE_URI.test(role)) {
    return err(
      malformed(
        token,
        "launch-role",
        "a launch context scope takes one `?role=` whose value is an absolute URI",
      ),
    );
  }
  return ok({ kind: "unsupported", scope: brand(token), reason: "launch-context-role" });
}
