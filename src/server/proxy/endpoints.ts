// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { DeclaredMethod } from "../http/method-policy";

/**
 * One ITS-REST 1.1.0 operation the proxy knows, with what its scope check needs from the path.
 *
 * - `system-options`: `OPTIONS /` (P5).
 * - `refused`: an operation no SMART on openEHR family names; `what` says which.
 * - `ehr-record`: the EHR and EHR_STATUS reads (P1).
 * - `ehr-compositions`: the directory, contribution and tag reads that list compositions of every
 *   template.
 * - `composition-create`, `composition`: a composition, its template id read from the request or
 *   from the CDR.
 * - `template-*`, `stored-query-*`, `adhoc-aql`: the Definition and Query APIs.
 */
export type ProxyEndpoint =
  | { readonly kind: "system-options" }
  | { readonly kind: "refused"; readonly what: string }
  | { readonly kind: "ehr-record"; readonly ehrId: string }
  | { readonly kind: "ehr-compositions"; readonly ehrId: string }
  | { readonly kind: "composition-create"; readonly ehrId: string }
  | {
      readonly kind: "composition";
      readonly ehrId: string;
      readonly permission: "r" | "u" | "d";
      /** The uid whose composition names the template: the version asked for, or the latest. */
      readonly preflightUid: string;
      /** Whether the request body is a new composition whose template must be covered too. */
      readonly carriesComposition: boolean;
      /** The versioned object uid the path names, which `preflightUid` must be a version of. */
      readonly versionOf?: string;
    }
  | { readonly kind: "template-list" }
  | { readonly kind: "template"; readonly templateId: string }
  | { readonly kind: "template-upload" }
  | { readonly kind: "stored-query-list" }
  | { readonly kind: "stored-query-definition"; readonly name: string }
  | { readonly kind: "stored-query-store"; readonly name: string; readonly versioned: boolean }
  | {
      readonly kind: "stored-query-run";
      readonly name: string;
      /** The exact version or the `{major}` or `{major}.{minor}` prefix the path names. */
      readonly version: string | undefined;
    }
  | { readonly kind: "adhoc-aql" };

/** What a method and path map to: an endpoint, no ITS-REST resource, or a method the resource lacks. */
export type EndpointMatch =
  | { readonly kind: "endpoint"; readonly endpoint: ProxyEndpoint }
  | { readonly kind: "not-found" }
  | { readonly kind: "method"; readonly allowed: readonly DeclaredMethod[] };

/** The CDR features that switch endpoints on or off (docs/architecture.md section 4). */
export interface EndpointFlags {
  readonly adl2Templates: boolean;
  readonly storedQueries: boolean;
}

/** The methods the proxy forwards; `HEAD` follows `GET` and `OPTIONS` is answered apart. */
export const PROXY_METHODS: readonly DeclaredMethod[] = ["GET", "POST", "PUT", "DELETE"];

type Params = Readonly<Record<string, string>>;
type Build = (params: Params) => ProxyEndpoint;

interface Row {
  readonly path: string;
  readonly methods: Partial<Record<DeclaredMethod, Build>>;
  readonly needs?: keyof EndpointFlags;
}

const refused =
  (what: string): Build =>
  () => ({ kind: "refused", what });
const param = (params: Params, name: string): string => params[name] ?? "";
const record: Build = (p) => ({ kind: "ehr-record", ehrId: param(p, "ehr_id") });
const compositions: Build = (p) => ({ kind: "ehr-compositions", ehrId: param(p, "ehr_id") });
const composition =
  (permission: "r" | "u" | "d", uid: string, carriesComposition = false): Build =>
  (p) => ({
    kind: "composition",
    ehrId: param(p, "ehr_id"),
    permission,
    preflightUid: param(p, uid),
    carriesComposition,
    ...(p["vuid"] !== undefined && uid !== "vuid" ? { versionOf: p["vuid"] } : {}),
  });
const template: Build = (p) => ({ kind: "template", templateId: param(p, "template_id") });
const run: Build = (p) => ({
  kind: "stored-query-run",
  name: param(p, "name"),
  version: p["version"],
});

// NOTE: ITS-REST 1.1.0 `ehr.openapi.yaml`, `definition.openapi.yaml`, `query.openapi.yaml` and
// `system.openapi.yaml` paths, mapped to scopes by docs/architecture.md section 3.10 (P1 to P7).
const ROWS: readonly Row[] = [
  {
    path: "ehr",
    methods: { POST: refused("EHR creation"), GET: refused("EHR lookup by subject") },
  },
  { path: "ehr/{ehr_id}", methods: { GET: record, PUT: refused("EHR creation") } },
  {
    path: "ehr/{ehr_id}/ehr_status",
    methods: { GET: record, PUT: refused("an EHR_STATUS update") },
  },
  { path: "ehr/{ehr_id}/ehr_status/{v}", methods: { GET: record } },
  { path: "ehr/{ehr_id}/versioned_ehr_status", methods: { GET: record } },
  { path: "ehr/{ehr_id}/versioned_ehr_status/revision_history", methods: { GET: record } },
  { path: "ehr/{ehr_id}/versioned_ehr_status/version", methods: { GET: record } },
  { path: "ehr/{ehr_id}/versioned_ehr_status/version/{v}", methods: { GET: record } },
  {
    path: "ehr/{ehr_id}/composition",
    methods: { POST: (p) => ({ kind: "composition-create", ehrId: param(p, "ehr_id") }) },
  },
  {
    path: "ehr/{ehr_id}/composition/{uid}",
    methods: {
      GET: composition("r", "uid"),
      PUT: composition("u", "uid", true),
      DELETE: composition("d", "uid"),
    },
  },
  { path: "ehr/{ehr_id}/versioned_composition/{vuid}", methods: { GET: composition("r", "vuid") } },
  {
    path: "ehr/{ehr_id}/versioned_composition/{vuid}/revision_history",
    methods: { GET: composition("r", "vuid") },
  },
  {
    path: "ehr/{ehr_id}/versioned_composition/{vuid}/version",
    methods: { GET: composition("r", "vuid") },
  },
  {
    path: "ehr/{ehr_id}/versioned_composition/{vuid}/version/{v}",
    methods: { GET: composition("r", "v") },
  },
  {
    path: "ehr/{ehr_id}/directory",
    methods: {
      GET: compositions,
      POST: refused("a directory write"),
      PUT: refused("a directory write"),
      DELETE: refused("a directory write"),
    },
  },
  { path: "ehr/{ehr_id}/directory/{v}", methods: { GET: compositions } },
  { path: "ehr/{ehr_id}/contribution", methods: { POST: refused("a contribution") } },
  { path: "ehr/{ehr_id}/contribution/{c}", methods: { GET: compositions } },
  { path: "ehr/{ehr_id}/tags", methods: { GET: compositions } },
  {
    path: "ehr/{ehr_id}/composition/{uid}/tags",
    methods: { GET: composition("r", "uid"), PUT: composition("u", "uid") },
  },
  {
    path: "ehr/{ehr_id}/composition/{uid}/tags/{key}",
    methods: { DELETE: composition("u", "uid") },
  },
  {
    path: "ehr/{ehr_id}/ehr_status/{uid}/tags",
    methods: { GET: compositions, PUT: refused("an EHR_STATUS tag write") },
  },
  {
    path: "ehr/{ehr_id}/ehr_status/{uid}/tags/{key}",
    methods: { DELETE: refused("an EHR_STATUS tag write") },
  },
  {
    path: "definition/template/adl1.4",
    methods: { GET: () => ({ kind: "template-list" }), POST: () => ({ kind: "template-upload" }) },
  },
  { path: "definition/template/adl1.4/{template_id}", methods: { GET: template } },
  { path: "definition/template/adl1.4/{template_id}/example", methods: { GET: template } },
  {
    path: "definition/template/adl2",
    methods: { GET: () => ({ kind: "template-list" }), POST: () => ({ kind: "template-upload" }) },
    needs: "adl2Templates",
  },
  {
    path: "definition/template/adl2/{template_id}",
    methods: { GET: template },
    needs: "adl2Templates",
  },
  {
    path: "definition/template/adl2/{template_id}/example",
    methods: { GET: template },
    needs: "adl2Templates",
  },
  {
    path: "definition/template/adl2/{template_id}/{version}",
    methods: { GET: template },
    needs: "adl2Templates",
  },
  {
    path: "definition/query/{name}",
    methods: {
      GET: () => ({ kind: "stored-query-list" }),
      PUT: (p) => ({ kind: "stored-query-store", name: param(p, "name"), versioned: false }),
    },
    needs: "storedQueries",
  },
  {
    path: "definition/query/{name}/{version}",
    methods: {
      GET: (p) => ({ kind: "stored-query-definition", name: param(p, "name") }),
      PUT: (p) => ({ kind: "stored-query-store", name: param(p, "name"), versioned: true }),
    },
    needs: "storedQueries",
  },
  {
    path: "query/aql",
    methods: { GET: () => ({ kind: "adhoc-aql" }), POST: () => ({ kind: "adhoc-aql" }) },
  },
  { path: "query/{name}", methods: { GET: run, POST: run }, needs: "storedQueries" },
  { path: "query/{name}/{version}", methods: { GET: run, POST: run }, needs: "storedQueries" },
];

function matchRow(row: Row, segments: readonly string[]): Params | undefined {
  const pattern = row.path.split("/");
  if (pattern.length !== segments.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, part] of pattern.entries()) {
    const segment = segments[index] ?? "";
    if (part.startsWith("{")) {
      params[part.slice(1, -1)] = segment;
    } else if (part !== segment) {
      return undefined;
    }
  }
  return params;
}

function isDeclared(method: string): method is DeclaredMethod {
  return (PROXY_METHODS as readonly string[]).includes(method);
}

/**
 * Maps a method and the decoded path segments below the proxy base to the ITS-REST operation.
 *
 * A path with literal segments wins over one with a parameter there (`/query/aql` over
 * `/query/{name}`). Everything under `/demographic` and `/admin` is refused, and a path outside
 * ITS-REST 1.1.0 is `not-found`, never forwarded.
 */
export function matchEndpoint(
  method: string,
  segments: readonly string[],
  flags: EndpointFlags,
): EndpointMatch {
  const upper = method === "HEAD" ? "GET" : method;
  if (segments.length === 0) {
    return upper === "OPTIONS"
      ? { kind: "endpoint", endpoint: { kind: "system-options" } }
      : { kind: "method", allowed: [] };
  }
  const first = segments[0];
  if (first === "demographic" || first === "admin") {
    // NOTE: SMART on openEHR, "Resource Scopes": no family names the Demographic or Admin API,
    // so the proxy refuses all of it (docs/architecture.md section 3.10).
    return isDeclared(upper)
      ? { kind: "endpoint", endpoint: { kind: "refused", what: `the ${first} API` } }
      : { kind: "method", allowed: PROXY_METHODS };
  }
  const rows = ROWS.filter((row) => row.needs === undefined || flags[row.needs]);
  const literalFirst = [...rows].sort(
    (a, b) => (a.path.match(/\{/g)?.length ?? 0) - (b.path.match(/\{/g)?.length ?? 0),
  );
  for (const row of literalFirst) {
    const params = matchRow(row, segments);
    if (params === undefined) continue;
    const build = isDeclared(upper) ? row.methods[upper] : undefined;
    if (build === undefined) {
      return {
        kind: "method",
        allowed: PROXY_METHODS.filter((candidate) => row.methods[candidate] !== undefined),
      };
    }
    return { kind: "endpoint", endpoint: build(params) };
  }
  return { kind: "not-found" };
}
