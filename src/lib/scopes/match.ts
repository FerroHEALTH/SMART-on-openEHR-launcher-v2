// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { encodeScopeId } from "./encoding";
import type {
  IdPattern,
  ParsedScope,
  Permission,
  ResourceScope,
  ScopeContext,
  ScopeFamily,
  ScopeSet,
  Segment,
} from "./types";

function segmentContains(outer: Segment, inner: Segment): boolean {
  if (outer.kind === "wildcard") return true;
  return inner.kind === "literal" && inner.value === outer.value;
}

/**
 * Tells whether every id the pattern `inner` matches is matched by `outer`.
 *
 * `*` contains everything; `*::*` contains every `::` form; `ns::*` contains `ns::*` and `ns::x`;
 * `*::x` contains `*::x` and `ns::x`; a literal contains only itself. A `::` pattern never contains
 * a bare id, and ids compare byte for byte after decoding (RFC 6749 §3.3: case-sensitive).
 */
export function patternContains(outer: IdPattern, inner: IdPattern): boolean {
  switch (outer.kind) {
    case "any":
      return true;
    case "bare":
      return inner.kind === "bare" && inner.id === outer.id;
    case "qualified":
      return (
        inner.kind === "qualified" &&
        segmentContains(outer.namespace, inner.namespace) &&
        segmentContains(outer.name, inner.name)
      );
    default: {
      const unreachable: never = outer;
      return unreachable;
    }
  }
}

/** Returns the canonical scope text of an id pattern, as it appears between the family and the `.`. */
export function formatPattern(pattern: IdPattern): string {
  const segment = (s: Segment): string => (s.kind === "wildcard" ? "*" : encodeScopeId(s.value));
  switch (pattern.kind) {
    case "any":
      return "*";
    case "bare":
      return encodeScopeId(pattern.id);
    case "qualified":
      return `${segment(pattern.namespace)}::${segment(pattern.name)}`;
    default: {
      const unreachable: never = pattern;
      return unreachable;
    }
  }
}

function grantsLetter(
  granted: ResourceScope,
  requested: ResourceScope,
  letter: Permission,
): boolean {
  return (
    granted.context === requested.context &&
    granted.family === requested.family &&
    granted.permissions.includes(letter) &&
    patternContains(granted.pattern, requested.pattern)
  );
}

/**
 * Tells whether a set of scopes grants everything one scope asks for.
 *
 * A resource scope is covered letter by letter, because a set is a union: `.rs` is `.r` plus `.s`
 * (SMART App Launch 2.2, "Scope Equivalence"), and write never implies read. Any other scope is
 * covered by the same token. An {@link UnsupportedScope} is never covered.
 */
export function setCovers(set: ScopeSet, requested: ParsedScope): boolean {
  switch (requested.kind) {
    case "resource":
      return requested.permissions.every((letter) =>
        set.some((g) => g.kind === "resource" && grantsLetter(g, requested, letter)),
      );
    case "launch":
    case "identity":
    case "refresh":
      return set.some((g) => g.kind === requested.kind && g.scope === requested.scope);
    case "unsupported":
      return false;
    default: {
      const unreachable: never = requested;
      return unreachable;
    }
  }
}

/**
 * What the proxy asks a token for: one concrete target and one letter.
 *
 * `target` is a decoded template id or stored-query name, as written in the request or the CDR's
 * answer, or `ad-hoc-aql` for a query sent as text.
 */
export interface ResourceRequest {
  readonly context: ScopeContext;
  readonly family: ScopeFamily;
  readonly permission: Permission;
  readonly target: { readonly kind: "id"; readonly id: string } | { readonly kind: "ad-hoc-aql" };
}

function patternMatches(pattern: IdPattern, target: ResourceRequest["target"]): boolean {
  // NOTE: SMART on openEHR, "Resource Scopes": `aql-<queryName>` covers ad-hoc AQL only
  // "using wildcard `*`", so no other pattern matches a query sent as text.
  if (target.kind === "ad-hoc-aql") return pattern.kind === "any";
  switch (pattern.kind) {
    case "any":
      return true;
    case "bare":
      return target.id === pattern.id;
    case "qualified": {
      const split = target.id.indexOf("::");
      if (split < 0) return false;
      const namespace: Segment = { kind: "literal", value: target.id.slice(0, split) };
      const name: Segment = { kind: "literal", value: target.id.slice(split + 2) };
      return segmentContains(pattern.namespace, namespace) && segmentContains(pattern.name, name);
    }
    default: {
      const unreachable: never = pattern;
      return unreachable;
    }
  }
}

/**
 * Returns the first scope of the set that grants the request, or `undefined` when none does.
 *
 * The context must be equal: the proxy decides beforehand whether `patient` applies, from the EHR
 * in context. A partial template id is matched as written, so a scope naming the full id does not
 * cover it (ITS-REST 1.1.0, `template_id` parameter).
 */
export function coveringScope(set: ScopeSet, request: ResourceRequest): ResourceScope | undefined {
  for (const granted of set) {
    if (
      granted.kind === "resource" &&
      granted.context === request.context &&
      granted.family === request.family &&
      granted.permissions.includes(request.permission) &&
      patternMatches(granted.pattern, request.target)
    ) {
      return granted;
    }
  }
  return undefined;
}
