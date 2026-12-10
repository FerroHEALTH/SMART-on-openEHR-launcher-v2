// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../result";
import { decodeScopeIdSegment, type IdEncodingProblem } from "./encoding";
import type {
  IdPattern,
  MalformedRule,
  ParsedScope,
  Permission,
  Scope,
  ScopeContext,
  ScopeError,
  ScopeFamily,
  ScopeSet,
  Segment,
} from "./types";
import { PERMISSION_ORDER } from "./types";

const CONTEXTS: readonly ScopeContext[] = ["patient", "user", "system"];
const FAMILIES: readonly ScopeFamily[] = ["template", "composition", "aql"];

// NOTE: SMART on openEHR, "Resource Scopes", maximal table, with `s` added on `composition-`
// because the chapter's own example is `patient/composition-*.rs` (S2).
const CEILING: Readonly<Record<ScopeContext, Readonly<Record<ScopeFamily, string>>>> = {
  patient: { composition: "cruds", template: "", aql: "rs" },
  user: { composition: "cruds", template: "crud", aql: "cruds" },
  system: { composition: "cruds", template: "crud", aql: "cruds" },
};

// NOTE: SMART App Launch 2.2, "Scopes for requesting FHIR Resources": v1 `.read`, `.write`, `.*`
// map to `.rs`, `.cud`, `.cruds`; the openEHR families accept only the v2 letters.
const V1_SUFFIXES: Readonly<Record<string, string>> = { read: "rs", write: "cud", "*": "cruds" };

// NOTE: SMART App Launch 2.2, "FHIR Resource Scope Syntax": a resource type or `*`, then the
// letters (or a v1 suffix), then an optional `?param=value&...` suffix.
const FHIR_SCOPE =
  /^(?:patient|user|system)\/(?:\*|[A-Z][A-Za-z]*)\.(?:(?=[cruds])c?r?u?d?s?|read|write|\*)(?:\?[^=&]+=[^&]*(?:&[^=&]+=[^&]*)*)?$/;
const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function malformed(token: string, rule: MalformedRule, problem: string): ScopeError {
  return { kind: "malformed", token, rule, description: `scope \`${token}\`: ${problem}` };
}

function brand(token: string): Scope {
  return token as Scope;
}

function parsePermissions(token: string, text: string): Result<readonly Permission[], ScopeError> {
  if (text === "")
    return err(
      malformed(token, "empty-permissions", "the permissions after the last `.` are empty"),
    );
  const v2 = V1_SUFFIXES[text];
  if (v2 !== undefined) {
    return err(
      malformed(
        token,
        "v1-suffix",
        `\`.${text}\` is a SMART v1 suffix; SMART on openEHR uses the letters, here \`.${v2}\``,
      ),
    );
  }
  const letters: Permission[] = [];
  for (const char of text) {
    const letter = PERMISSION_ORDER.find((p) => p === char);
    if (letter === undefined) {
      const lower = char.toLowerCase();
      if (PERMISSION_ORDER.some((p) => p === lower)) {
        return err(
          malformed(token, "uppercase-letter", "permission letters are lowercase `c r u d s`"),
        );
      }
      return err(
        malformed(
          token,
          "unknown-letter",
          `\`${text}\` is not a set of the letters \`c r u d s\`; is the \`.<permissions>\` suffix missing?`,
        ),
      );
    }
    letters.push(letter);
  }
  for (let i = 1; i < letters.length; i += 1) {
    const before = PERMISSION_ORDER.indexOf(letters[i - 1] ?? "c");
    const here = PERMISSION_ORDER.indexOf(letters[i] ?? "c");
    if (here === before)
      return err(malformed(token, "repeated-letter", `the letter \`${letters[i]}\` is repeated`));
    if (here < before)
      return err(
        malformed(token, "letter-order", "permissions must be an in-order subset of `cruds`"),
      );
  }
  return ok(letters);
}

function encodingProblem(token: string, problem: IdEncodingProblem): ScopeError {
  switch (problem.kind) {
    case "bad-percent-encoding":
      return malformed(
        token,
        "bad-percent-encoding",
        "a `%` in an id must start a `%XX` escape with two hex digits",
      );
    case "lowercase-hex":
      return malformed(
        token,
        "lowercase-hex",
        "percent-encoding uses uppercase hex, as in `%2F` not `%2f`",
      );
    case "non-canonical-encoding":
      return malformed(
        token,
        "non-canonical-encoding",
        `\`${problem.character}\` must appear raw, not percent-encoded`,
      );
    case "raw-reserved":
      return problem.character === "*"
        ? malformed(
            token,
            "partial-wildcard",
            "a wildcard `*` must be a whole segment; a literal `*` is `%2A`",
          )
        : malformed(
            token,
            "search-suffix",
            "search-parameter suffixes are not defined for openEHR families; a `?` in an id is `%3F`",
          );
    case "not-utf8":
      return malformed(token, "not-utf8", "the percent-decoded id is not UTF-8");
    default: {
      const unreachable: never = problem;
      return unreachable;
    }
  }
}

function parseSegment(token: string, text: string): Result<Segment, ScopeError> {
  if (text === "*") return ok({ kind: "wildcard" });
  if (text.includes("**"))
    return err(malformed(token, "double-wildcard", "`**` has no defined meaning; use `*`"));
  const decoded = decodeScopeIdSegment(text);
  if (!decoded.ok) return err(encodingProblem(token, decoded.error));
  return ok({ kind: "literal", value: decoded.value });
}

// NOTE: SMART on openEHR, "Resource Scopes", pattern table: `*`, `*::name`, `namespace::*`,
// literals; the id splits at its first `::` and neither side may be empty or hold another (S3).
function parsePattern(token: string, text: string): Result<IdPattern, ScopeError> {
  if (text === "")
    return err(
      malformed(token, "empty-id", "the id between the family and the permissions is empty"),
    );
  if (text === "*") return ok({ kind: "any" });
  const split = text.indexOf("::");
  if (split < 0) {
    const segment = parseSegment(token, text);
    if (!segment.ok) return segment;
    if (segment.value.kind === "wildcard") return ok({ kind: "any" });
    return ok({ kind: "bare", id: segment.value.value });
  }
  const nsText = text.slice(0, split);
  const nameText = text.slice(split + 2);
  if (nsText === "" || nameText === "") {
    return err(malformed(token, "empty-segment", "neither side of `::` may be empty"));
  }
  if (nameText.includes("::"))
    return err(malformed(token, "extra-separator", "an id holds at most one `::`"));
  const namespace = parseSegment(token, nsText);
  if (!namespace.ok) return namespace;
  const name = parseSegment(token, nameText);
  if (!name.ok) return name;
  return ok({ kind: "qualified", namespace: namespace.value, name: name.value });
}

function isReservedQueryName(pattern: IdPattern): boolean {
  const name =
    pattern.kind === "bare"
      ? pattern.id
      : pattern.kind === "qualified" && pattern.name.kind === "literal"
        ? pattern.name.value
        : undefined;
  // NOTE: ITS-REST 1.1.0, Query API, "Qualified query name": the name "must not be `aql`
  // (case-insensitive), as that is a reserved name".
  return name?.toLowerCase() === "aql";
}

function parseResource(
  token: string,
  context: ScopeContext,
  rest: string,
): Result<ParsedScope, ScopeError> {
  const family = FAMILIES.find((f) => rest.startsWith(`${f}-`));
  if (family === undefined) {
    if (FHIR_SCOPE.test(token))
      return ok({ kind: "unsupported", scope: brand(token), reason: "fhir-resource" });
    if (FAMILIES.some((f) => rest.toLowerCase().startsWith(`${f}-`))) {
      return err(
        malformed(
          token,
          "case",
          "resource families are lowercase: `template-`, `composition-`, `aql-`",
        ),
      );
    }
    return err(
      malformed(
        token,
        "unknown-resource",
        "the resource must be `template-`, `composition-` or `aql-` followed by an id",
      ),
    );
  }
  const body = rest.slice(family.length + 1);
  if (body.includes("?")) {
    return err(
      malformed(
        token,
        "search-suffix",
        "search-parameter suffixes are not defined for openEHR families; a `?` in an id is `%3F`",
      ),
    );
  }
  const dot = body.lastIndexOf(".");
  if (dot < 0)
    return err(malformed(token, "missing-permissions", "the `.<permissions>` suffix is missing"));
  const permissions = parsePermissions(token, body.slice(dot + 1));
  if (!permissions.ok) return permissions;
  const pattern = parsePattern(token, body.slice(0, dot));
  if (!pattern.ok) return pattern;
  if (family === "aql" && isReservedQueryName(pattern.value)) {
    return err(malformed(token, "reserved-query-name", "`aql` is a reserved query name"));
  }
  const ceiling = CEILING[context][family];
  if (ceiling === "") {
    const suggestion = `user/template-${body.slice(0, dot)}.r`;
    return err(
      malformed(
        token,
        "patient-template",
        `\`patient/template-\` is not a SMART on openEHR scope; request \`${suggestion}\``,
      ),
    );
  }
  if (permissions.value.some((p) => !ceiling.includes(p))) {
    return err(
      malformed(
        token,
        "above-ceiling",
        `\`${context}/${family}-\` allows only the letters \`${ceiling}\``,
      ),
    );
  }
  return ok({
    kind: "resource",
    scope: brand(token),
    context,
    family,
    pattern: pattern.value,
    permissions: permissions.value,
  });
}

// NOTE: SMART App Launch 2.2, "Scopes for requesting context data": launch context types are
// all lowercase; SMART on openEHR, "Context Selection" defines `launch/patient` and `launch/episode`.
function parseLaunch(token: string, type: string): Result<ParsedScope, ScopeError> {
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

/**
 * Parses one scope token into its typed form.
 *
 * A token in a SMART namespace (`patient/`, `user/`, `system/`, `launch`) that breaks the grammar
 * is refused; any other token RFC 6749 §3.3 admits parses as {@link UnsupportedScope}. The input
 * must already hold only `scope-token` characters, which {@link parseScope} checks.
 */
export function parseScopeToken(token: string): Result<ParsedScope, ScopeError> {
  const slash = token.indexOf("/");
  const prefix = slash < 0 ? token : token.slice(0, slash);
  const context = CONTEXTS.find((c) => c === prefix);
  if (context !== undefined && slash >= 0)
    return parseResource(token, context, token.slice(slash + 1));
  if (token === "launch") return ok({ kind: "launch", scope: brand(token), value: "launch" });
  if (prefix === "launch" && slash >= 0) return parseLaunch(token, token.slice(slash + 1));
  // NOTE: RFC 6749 §3.3: scopes are case-sensitive, so a SMART namespace in another case is
  // refused, not ignored; no specification governs the refusal: our own design.
  const lower = prefix.toLowerCase();
  if ((slash >= 0 && CONTEXTS.some((c) => c === lower)) || lower === "launch") {
    return err(
      malformed(token, "case", "scopes are case-sensitive; SMART namespaces are lowercase"),
    );
  }
  switch (token) {
    case "openid":
    case "profile":
      return ok({ kind: "identity", scope: brand(token), value: token });
    case "offline_access":
    case "online_access":
      return ok({ kind: "refresh", scope: brand(token), value: token });
    case "fhirUser":
      return ok({ kind: "unsupported", scope: brand(token), reason: "fhir-user" });
    default: {
      const extension = token.startsWith("__") || URI_SCHEME.test(token);
      return ok({
        kind: "unsupported",
        scope: brand(token),
        reason: extension ? "extension" : "unknown",
      });
    }
  }
}

function isScopeTokenChar(code: number): boolean {
  return code === 0x21 || (code >= 0x23 && code <= 0x5b) || (code >= 0x5d && code <= 0x7e);
}

/**
 * Parses a `scope` request value into a {@link ScopeSet}.
 *
 * The value is space-delimited tokens with exactly one space between them and none at either end
 * (RFC 6749 §3.3). The first malformed token refuses the whole value; duplicates are dropped and
 * request order is kept.
 */
export function parseScope(value: string): Result<ScopeSet, ScopeError> {
  if (value === "") return err({ kind: "empty", description: "scope is empty" });
  for (let i = 0; i < value.length; i += 1) {
    const code = value.codePointAt(i) ?? 0;
    if (code !== 0x20 && !isScopeTokenChar(code)) {
      const hex = code.toString(16).toUpperCase().padStart(4, "0");
      return err({
        kind: "forbidden-character",
        position: i,
        codePoint: code,
        description: `scope holds U+${hex} at offset ${i}, which RFC 6749 section 3.3 does not allow; percent-encode it in an id`,
      });
    }
  }
  if (value.startsWith(" ") || value.endsWith(" ") || value.includes("  ")) {
    return err({
      kind: "spacing",
      description: "scope tokens are separated by exactly one space, with none at either end",
    });
  }
  const scopes: ParsedScope[] = [];
  for (const token of value.split(" ")) {
    const parsed = parseScopeToken(token);
    if (!parsed.ok) return parsed;
    scopes.push(parsed.value);
  }
  return ok(toScopeSet(scopes));
}

/** Builds a {@link ScopeSet} from parsed scopes, dropping repeats and keeping the first of each. */
export function toScopeSet(scopes: readonly ParsedScope[]): ScopeSet {
  const seen = new Set<string>();
  const unique = scopes.filter((s) => {
    if (seen.has(s.scope)) return false;
    seen.add(s.scope);
    return true;
  });
  return unique as readonly ParsedScope[] as ScopeSet;
}

/** Returns the `scope` value of a set: its tokens in order, separated by one space (RFC 6749 §3.3). */
export function serializeScopeSet(set: ScopeSet): string {
  return set.map((s) => s.scope).join(" ");
}
