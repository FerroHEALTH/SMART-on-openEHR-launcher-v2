// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";
import {
  coveringScope,
  encodeScopeId,
  type Permission,
  type ResourceRequest,
  type ResourceScope,
  type ScopeContext,
  type ScopeFamily,
} from "../../lib/scopes";
import type { ProxyEndpoint } from "./endpoints";
import { insufficientScope, type ProxyFailure } from "./errors";
import type { ProxyToken } from "./token";

/** Who the token acts for, beyond its claims. */
export interface AccessSubject {
  readonly token: ProxyToken;
  /**
   * Set when the simulated user is a patient: `user/` scopes then reach only that patient's own
   * EHR (P6).
   */
  readonly patientUser: { readonly ownsEhr: (ehrId: string) => boolean } | undefined;
}

/** The template ids a composition write names, or why the proxy cannot read them. */
export type SentTemplates =
  | { readonly kind: "known"; readonly ids: readonly string[] }
  | { readonly kind: "unknown"; readonly reason: string };

/** What the check may read from the request and, with the launcher's credential, the CDR. */
export interface AccessFacts {
  /** The query parameters of the request. */
  readonly query: URLSearchParams;
  /** The template id of the stored composition the request names (a pre-flight read). */
  storedTemplate(): Promise<Result<string, ProxyFailure>>;
  /** The template ids the request names in its headers, query and body. */
  sentTemplates(): SentTemplates;
  /** Whether a stored query of the exact name exists (a pre-flight list). */
  storedQueryExists(): Promise<Result<boolean, ProxyFailure>>;
}

/** How the proxy relays an answer it may forward. */
export interface AccessPlan {
  /** For a template or stored-query list: the entry field and whether an entry stays (P7). */
  readonly listFilter?: {
    readonly field: "template_id" | "name";
    readonly keep: (id: string) => boolean;
  };
}

type Target = ResourceRequest["target"];

const CONTEXT_ORDER: readonly ScopeContext[] = ["system", "user", "patient"];

function resources(token: ProxyToken): ResourceScope[] {
  return token.scopes.filter((s): s is ResourceScope => s.kind === "resource");
}

function held(token: ProxyToken): string {
  const scopes = resources(token).map((s) => s.scope);
  return scopes.length === 0 ? "no resource scope" : scopes.join(" ");
}

function covers(
  token: ProxyToken,
  contexts: readonly ScopeContext[],
  family: ScopeFamily,
  permission: Permission,
  target: Target,
): boolean {
  return contexts.some(
    (context) => coveringScope(token.scopes, { context, family, permission, target }) !== undefined,
  );
}

function wildcard(
  token: ProxyToken,
  contexts: readonly ScopeContext[],
  family: ScopeFamily,
  permission: Permission,
): boolean {
  return resources(token).some(
    (s) =>
      contexts.includes(s.context) &&
      s.family === family &&
      s.permissions.includes(permission) &&
      s.pattern.kind === "any",
  );
}

function anyOf(
  token: ProxyToken,
  contexts: readonly ScopeContext[],
  family: ScopeFamily,
  permission: Permission,
): boolean {
  return resources(token).some(
    (s) =>
      contexts.includes(s.context) && s.family === family && s.permissions.includes(permission),
  );
}

/** The contexts whose scopes reach an EHR: `patient` only for the EHR in context (P6 for `user`). */
function ehrContexts(subject: AccessSubject, ehrId: string): ScopeContext[] {
  const contexts: ScopeContext[] = ["system"];
  if (subject.patientUser === undefined || subject.patientUser.ownsEhr(ehrId)) {
    contexts.push("user");
  }
  if (subject.token.ehrId === ehrId) contexts.push("patient");
  return contexts;
}

/** The context a refusal names its scope in: the token's own, never `patient` off its EHR. */
function ownContext(token: ProxyToken, contexts: readonly ScopeContext[]): ScopeContext {
  const holds = new Set(resources(token).map((s) => s.context));
  return (
    CONTEXT_ORDER.find((context) => holds.has(context) && contexts.includes(context)) ??
    (holds.has("system") ? "system" : "user")
  );
}

function scopeText(context: ScopeContext, family: ScopeFamily, id: string, p: Permission): string {
  return `${context}/${family}-${id}.${p}`;
}

function refuse(
  subject: AccessSubject,
  contexts: readonly ScopeContext[],
  needed: (context: ScopeContext) => string,
  what: string,
  ehrId?: string,
): Result<never, ProxyFailure> {
  const scope = needed(ownContext(subject.token, contexts));
  const offEhr =
    ehrId !== undefined &&
    subject.token.ehrId !== ehrId &&
    resources(subject.token).some((s) => s.context === "patient")
      ? `; its patient/ scopes cover only the EHR in context ${subject.token.ehrId ?? "(none)"}, and the request names EHR ${ehrId}`
      : "";
  return err(
    insufficientScope(
      `${what} needs ${scope}; the token holds ${held(subject.token)}${offEhr}`,
      scope,
    ),
  );
}

async function checkComposition(
  endpoint: Extract<ProxyEndpoint, { kind: "composition" | "composition-create" }>,
  subject: AccessSubject,
  facts: AccessFacts,
): Promise<Result<AccessPlan, ProxyFailure>> {
  const { token } = subject;
  if (
    endpoint.kind === "composition" &&
    endpoint.versionOf !== undefined &&
    (!endpoint.preflightUid.includes("::") ||
      endpoint.preflightUid.split("::")[0] !== endpoint.versionOf)
  ) {
    // NOTE: ITS-REST 1.1.0 `versioned_composition_version_get_by_id.yaml`: the version belongs to
    // the versioned object, and the pre-flight reads the version alone, so another's is refused.
    return err({
      kind: "not-found",
      description: `version ${endpoint.preflightUid} is not a version of versioned composition ${endpoint.versionOf}`,
    });
  }
  const contexts = ehrContexts(subject, endpoint.ehrId);
  const letter = endpoint.kind === "composition-create" ? "c" : endpoint.permission;
  const what = `${endpoint.kind === "composition-create" ? "creating" : "this call on"} a composition`;
  if (wildcard(token, contexts, "composition", letter)) return ok({});
  const anyTemplate = (c: ScopeContext) => scopeText(c, "composition", "*", letter);
  if (!anyOf(token, contexts, "composition", letter)) {
    return refuse(subject, contexts, anyTemplate, what, endpoint.ehrId);
  }
  if (endpoint.kind === "composition" && facts.query.has("version_at_time")) {
    // NOTE: no specification governs this: our own design; the pre-flight reads the latest version,
    // whose template need not be the one extant at version_at_time, so only a * pattern covers it.
    return refuse(
      subject,
      contexts,
      anyTemplate,
      `${what} at version_at_time (the proxy reads only the latest version's template)`,
      endpoint.ehrId,
    );
  }
  const templates: string[] = [];
  if (endpoint.kind === "composition") {
    // NOTE: docs/architecture.md section 3.10: no path names the template, so a scope with a
    // template pattern is checked against a pre-flight read of the stored composition.
    const stored = await facts.storedTemplate();
    if (!stored.ok) return stored;
    templates.push(stored.value);
  }
  if (endpoint.kind === "composition-create" || endpoint.carriesComposition) {
    const sent = facts.sentTemplates();
    if (sent.kind === "unknown") {
      return refuse(
        subject,
        contexts,
        anyTemplate,
        `${what} whose template id the proxy cannot read: ${sent.reason}`,
      );
    }
    templates.push(...sent.ids);
  }
  for (const id of templates) {
    if (!covers(token, contexts, "composition", letter, { kind: "id", id })) {
      return refuse(
        subject,
        contexts,
        (c) => scopeText(c, "composition", encodeScopeId(id), letter),
        `${what} of template ${id}`,
        endpoint.ehrId,
      );
    }
  }
  return ok({});
}

function checkAql(
  subject: AccessSubject,
  target: Target,
  label: string,
): Result<AccessPlan, ProxyFailure> {
  const { token } = subject;
  // NOTE: P6: a patient user's user/ scopes reach only their own EHR, which an AQL query is not
  // yet checked to keep to, so they do not run AQL.
  const contexts: ScopeContext[] =
    subject.patientUser === undefined ? ["system", "user"] : ["system"];
  if (covers(token, contexts, "aql", "s", target)) return ok({});
  const id = target.kind === "id" ? encodeScopeId(target.id) : "*";
  if (covers(token, ["patient"], "aql", "s", target)) {
    // TODO(#23): check patient/ AQL against the EHR in context (A1 to A7) instead of refusing it.
    return err(
      insufficientScope(
        `${label} under a patient/ scope is refused: the proxy does not yet check that a query reads only the EHR in context, so run it with user/aql-${id}.s`,
        `user/aql-${id}.s`,
      ),
    );
  }
  return refuse(subject, contexts, (c) => scopeText(c, "aql", id, "s"), label);
}

/**
 * Decides whether a token may call one endpoint, and how its answer is relayed.
 *
 * It applies the scope-to-endpoint mapping of docs/architecture.md section 3.10, which is our own
 * design read against the families of SMART on openEHR, "Resource Scopes". Every refusal is 403
 * `insufficient_scope` naming the needed and the held scopes, with `scope` set when one scope
 * would cover the request (RFC 6750 §3.1).
 */
export async function checkAccess(
  endpoint: ProxyEndpoint,
  subject: AccessSubject,
  facts: AccessFacts,
): Promise<Result<AccessPlan, ProxyFailure>> {
  const { token } = subject;
  const definitions: ScopeContext[] = ["system", "user"];
  switch (endpoint.kind) {
    case "system-options":
      // NOTE: P5: OPTIONS / returns capability data, no record data, so any valid token may call it.
      return ok({});
    case "refused":
      return err(
        insufficientScope(
          `no SMART on openEHR scope grants ${endpoint.what}, so the proxy refuses it`,
          undefined,
        ),
      );
    case "ehr-record": {
      const contexts = ehrContexts(subject, endpoint.ehrId);
      if (resources(token).some((s) => contexts.includes(s.context))) return ok({});
      return refuse(
        subject,
        contexts,
        (c) => scopeText(c, "composition", "*", "r"),
        "reading the EHR or its EHR_STATUS (any resource scope for the EHR covers it)",
        endpoint.ehrId,
      );
    }
    case "ehr-compositions": {
      const contexts = ehrContexts(subject, endpoint.ehrId);
      if (wildcard(token, contexts, "composition", "r")) return ok({});
      return refuse(
        subject,
        contexts,
        (c) => scopeText(c, "composition", "*", "r"),
        "a read that lists compositions of every template",
        endpoint.ehrId,
      );
    }
    case "composition":
    case "composition-create":
      return checkComposition(endpoint, subject, facts);
    case "template-list":
      if (!anyOf(token, definitions, "template", "r")) {
        return refuse(
          subject,
          definitions,
          (c) => scopeText(c, "template", "*", "r"),
          "a list of templates",
        );
      }
      return ok({
        listFilter: {
          field: "template_id",
          keep: (id) => covers(token, definitions, "template", "r", { kind: "id", id }),
        },
      });
    case "template":
      if (covers(token, definitions, "template", "r", { kind: "id", id: endpoint.templateId })) {
        return ok({});
      }
      return refuse(
        subject,
        definitions,
        (c) => scopeText(c, "template", encodeScopeId(endpoint.templateId), "r"),
        `reading template ${endpoint.templateId}`,
      );
    case "template-upload":
      // NOTE: P4: the proxy parses neither OPT XML nor ADL 2, so only template-*.c covers an upload.
      if (wildcard(token, definitions, "template", "c")) return ok({});
      return refuse(
        subject,
        definitions,
        (c) => scopeText(c, "template", "*", "c"),
        "a template upload",
      );
    case "stored-query-list": {
      const contexts = CONTEXT_ORDER;
      if (!anyOf(token, contexts, "aql", "r")) {
        return refuse(
          subject,
          contexts,
          (c) => scopeText(c, "aql", "*", "r"),
          "a list of stored queries",
        );
      }
      return ok({
        listFilter: {
          field: "name",
          keep: (id) => covers(token, contexts, "aql", "r", { kind: "id", id }),
        },
      });
    }
    case "stored-query-definition":
      if (covers(token, CONTEXT_ORDER, "aql", "r", { kind: "id", id: endpoint.name })) {
        return ok({});
      }
      return refuse(
        subject,
        CONTEXT_ORDER,
        (c) => scopeText(c, "aql", encodeScopeId(endpoint.name), "r"),
        `reading stored query ${endpoint.name}`,
      );
    case "stored-query-store": {
      let letter: Permission = "c";
      if (!endpoint.versioned) {
        const exists = await facts.storedQueryExists();
        if (!exists.ok) return exists;
        letter = exists.value ? "u" : "c";
      }
      if (covers(token, definitions, "aql", letter, { kind: "id", id: endpoint.name })) {
        return ok({});
      }
      return refuse(
        subject,
        definitions,
        (c) => scopeText(c, "aql", encodeScopeId(endpoint.name), letter),
        `${letter === "u" ? "replacing" : "storing"} stored query ${endpoint.name}`,
      );
    }
    case "stored-query-run":
      return checkAql(
        subject,
        { kind: "id", id: endpoint.name },
        `running stored query ${endpoint.name}`,
      );
    case "adhoc-aql":
      return checkAql(subject, { kind: "ad-hoc-aql" }, "an ad hoc AQL query");
    default: {
      const unreachable: never = endpoint;
      return unreachable;
    }
  }
}
