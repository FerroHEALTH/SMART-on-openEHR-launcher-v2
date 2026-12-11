// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseStrictJson } from "../../lib/json/strict-parse";
import { err, ok, type Result } from "../../lib/result";
import { checkConfinement } from "./aql/confine";
import { insufficientScope, type ProxyFailure } from "./errors";
import type { StoredQueryText } from "./stored-query";
import { mediaType } from "./templates";

/** The parts of an AQL request the hold reads. */
export interface AqlCall {
  readonly method: string;
  /** The raw query string with its `?`, as the app sent it. */
  readonly search: string;
  readonly headers: Headers;
  readonly body: Uint8Array | undefined;
}

/** Which AQL the call runs: ad hoc, or a stored query with the version the path names. */
export type AqlTarget =
  | { readonly kind: "ad-hoc" }
  | { readonly kind: "stored"; readonly name: string; readonly version: string | undefined };

/** What the proxy forwards instead of the app's own request, once the hold has passed. */
export interface HeldAql {
  /** The path segments to forward to: a stored query at the exact version checked (A7). */
  readonly segments?: readonly string[];
  readonly search: string;
  readonly body?: Uint8Array;
  /** Request headers the proxy sets, over the app's own. */
  readonly headers: Readonly<Record<string, string>>;
}

/** What the hold needs besides the request. */
export interface HoldContext {
  /** The EHR in context of the token. */
  readonly ehrId: string;
  /** The scope a 403 challenge names: the `patient/` AQL scope of the launch. */
  readonly scope: string;
  /** The `user/` scope that would run the query without the hold, named in a refusal. */
  readonly userScope: string;
  /** Names the call in a refusal, such as `an ad hoc AQL query`. */
  readonly label: string;
  /** Reads the stored query definition the CDR would run (A7). */
  readonly readStored: () => Promise<Result<StoredQueryText, ProxyFailure>>;
}

interface Pair {
  readonly name: string;
  readonly value: string;
}

const PARAMETER_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
// NOTE: AQL master03, "Parameters": a CDR may substitute a value as text, so a string value
// keeps to characters that cannot end a literal or start AQL syntax; our own design.
const SAFE_VALUE = /^[A-Za-z0-9._:-]+$/;
const INT32_MAX = 2_147_483_647;

function badRequest(description: string): Result<never, ProxyFailure> {
  return err({ kind: "invalid_request", description });
}

function isEhrIdName(name: string): boolean {
  return name.toLowerCase() === "ehr_id";
}

function readSearch(search: string): Result<readonly Pair[], ProxyFailure> {
  const pairs: Pair[] = [];
  for (const piece of search.replace(/^\?/, "").split("&")) {
    if (piece === "") continue;
    if (piece.includes("+")) {
      // NOTE: P3, our own design: + is a space in form encoding and a plus in RFC 3986 section
      // 3.4, so the proxy and the CDR could read two queries.
      return badRequest(
        "a raw + in the query string of a checked AQL call is ambiguous: send %20 for a space or %2B for a plus, or use POST",
      );
    }
    const split = piece.indexOf("=");
    const rawName = split < 0 ? piece : piece.slice(0, split);
    const rawValue = split < 0 ? "" : piece.slice(split + 1);
    try {
      pairs.push({ name: decodeURIComponent(rawName), value: decodeURIComponent(rawValue) });
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      return badRequest(
        "the query string holds a percent-encoding that is not UTF-8 (RFC 3986 section 2.1)",
      );
    }
  }
  return ok(pairs);
}

function checkNames(names: readonly string[], where: string): Result<void, ProxyFailure> {
  const seen = new Set<string>();
  for (const name of names) {
    const folded = name.toLowerCase();
    if (seen.has(folded)) {
      return badRequest(
        `${where} repeats the parameter ${name}, also in another case (RFC 6750 section 3.1)`,
      );
    }
    seen.add(folded);
  }
  return ok(undefined);
}

function readCount(name: string, value: unknown): Result<void, ProxyFailure> {
  const number =
    typeof value === "string" && /^(?:0|[1-9][0-9]{0,9})$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 0 || number > INT32_MAX) {
    // NOTE: ITS-REST 1.1.0 `schemas/query/Offset.yaml` and `Fetch.yaml`: an int32.
    return badRequest(
      `${name} must be a whole number from 0 to ${INT32_MAX}, without leading zeros`,
    );
  }
  return ok(undefined);
}

interface Parsed {
  readonly q: string | undefined;
  /** Every AQL parameter the request binds, by name. */
  readonly parameters: ReadonlyMap<string, unknown>;
  /** What the proxy forwards: the URL pairs, and the JSON body on `POST`. */
  readonly pairs: readonly Pair[];
  readonly json: Readonly<Record<string, unknown>> | undefined;
}

function parseGet(pairs: readonly Pair[], target: AqlTarget): Result<Parsed, ProxyFailure> {
  const names = checkNames(
    pairs.map((pair) => pair.name),
    "the query string",
  );
  if (!names.ok) return names;
  let q: string | undefined;
  const parameters = new Map<string, unknown>();
  for (const { name, value } of pairs) {
    const folded = name.toLowerCase();
    if (folded === "query_parameters") {
      // NOTE: A6, ITS-REST 1.1.0 docs/query/Request.md, "Query parameters": on GET a parameter
      // is a bare name; a query_parameters= form is not ITS-REST, so the proxy refuses it.
      return badRequest(
        `${name} is not an ITS-REST query parameter: send each AQL parameter by its bare name, or use POST with a query_parameters object`,
      );
    }
    if (folded === "q" || folded === "offset" || folded === "fetch") {
      if (name !== folded)
        return badRequest(`${name} is a case variant of ${folded}; send ${folded}`);
      if (folded === "q") {
        if (target.kind === "stored")
          return badRequest("q is not a parameter of a stored query run");
        q = value;
      } else {
        const count = readCount(name, value);
        if (!count.ok) return count;
      }
    } else if (isEhrIdName(name)) {
    } else if (!PARAMETER_NAME.test(name)) {
      return badRequest(
        `the query parameter ${name} is not an AQL parameter name (AQL master03, Parameters)`,
      );
    } else {
      parameters.set(name, value);
    }
  }
  return ok({ q, parameters, pairs, json: undefined });
}

function charsetOf(headers: Headers): string | undefined {
  const params = (headers.get("content-type") ?? "").split(";").slice(1);
  const charset = params.map((p) => p.trim().toLowerCase()).find((p) => p.startsWith("charset="));
  return charset?.slice("charset=".length).replace(/^"|"$/g, "");
}

function parsePost(
  call: AqlCall,
  pairs: readonly Pair[],
  target: AqlTarget,
): Result<Parsed, ProxyFailure> {
  const names = checkNames(
    pairs.map((pair) => pair.name),
    "the query string",
  );
  if (!names.ok) return names;
  const stray = pairs.find((pair) => !isEhrIdName(pair.name));
  if (stray !== undefined) {
    return badRequest(
      `the query parameter ${stray.name} is not read on POST: send q, offset, fetch and query_parameters in the JSON body (ITS-REST 1.1.0 AdhocQueryExecute, Query)`,
    );
  }
  const charset = charsetOf(call.headers);
  if (
    mediaType(call.headers) !== "application/json" ||
    (charset !== undefined && charset !== "utf-8")
  ) {
    return badRequest("a checked AQL POST needs a Content-Type of application/json in UTF-8");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(call.body ?? new Uint8Array(0));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return badRequest("the JSON body is not UTF-8 (RFC 8259 section 8.1)");
  }
  const parsed = parseStrictJson(text);
  if (!parsed.ok) return badRequest(`the JSON body is refused: ${parsed.error.description}`);
  const body: unknown = parsed.value;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest("the JSON body must be an object");
  }
  const allowed =
    target.kind === "ad-hoc"
      ? ["q", "offset", "fetch", "query_parameters"]
      : ["offset", "fetch", "query_parameters"];
  const json: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.includes(key)) {
      return badRequest(`the JSON body member ${key} is not one of ${allowed.join(", ")}`);
    }
    json[key] = value;
  }
  const q = json["q"];
  if (target.kind === "ad-hoc" && typeof q !== "string")
    return badRequest("the JSON body needs q, a string");
  for (const key of ["offset", "fetch"]) {
    if (key in json) {
      const count = readCount(key, json[key]);
      if (!count.ok) return count;
    }
  }
  const parameters = new Map<string, unknown>();
  const given = json["query_parameters"];
  if (given !== undefined) {
    if (typeof given !== "object" || given === null || Array.isArray(given)) {
      return badRequest("query_parameters must be a JSON object");
    }
    const keys = checkNames(Object.keys(given), "query_parameters");
    if (!keys.ok) return keys;
    for (const [name, value] of Object.entries(given)) {
      if (!PARAMETER_NAME.test(name)) {
        return badRequest(
          `query_parameters member ${name} is not an AQL parameter name (AQL master03, Parameters)`,
        );
      }
      const primitive =
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" &&
          Number.isFinite(value) &&
          (!Number.isInteger(value) || Number.isSafeInteger(value)));
      if (!primitive) {
        return badRequest(
          `query_parameters member ${name} must be a string, a boolean, or a finite number that is not an integer beyond 2^53-1, so the JSON forwarded carries the value checked`,
        );
      }
      parameters.set(name, value);
    }
  }
  return ok({ q: typeof q === "string" ? q : undefined, parameters, pairs, json });
}

/**
 * Holds a patient-context AQL call to the EHR in context, or refuses it (docs/architecture.md
 * section 3.10, A1 to A7).
 *
 * A malformed request is 400 `invalid_request`. A request that names another EHR in `ehr_id` or
 * `openehr-ehr-id` (any case), binds a parameter to a value outside numbers, booleans and
 * `[A-Za-z0-9._:-]+`, or runs a query that does not provably read only the EHR in context is 403
 * `insufficient_scope` whose challenge names the `patient/` AQL scope of the launch. The `ehr_id`
 * URL parameter binds no AQL parameter (A4). On success the proxy forwards
 * the text it checked: the re-encoded query string with `ehr_id`, the re-serialised JSON body,
 * `openehr-ehr-id`, and a stored query at its exact version.
 */
export async function holdPatientAql(
  call: AqlCall,
  target: AqlTarget,
  hold: HoldContext,
): Promise<Result<HeldAql, ProxyFailure>> {
  const { ehrId } = hold;
  const forbid = (rule: string, description: string) =>
    err(
      insufficientScope(
        `${hold.label} under ${hold.scope} is refused by rule ${rule}: ${description}; a query over more than the EHR in context needs ${hold.userScope}`,
        hold.scope,
      ),
    );
  const header = call.headers.get("openehr-ehr-id");
  if (header !== null && header !== ehrId) {
    return forbid(
      "A5",
      `the openehr-ehr-id header names another EHR than the EHR in context ${ehrId}`,
    );
  }
  const pairs = readSearch(call.search);
  if (!pairs.ok) return pairs;
  const held = pairs.value.find((pair) => isEhrIdName(pair.name) && pair.value !== ehrId);
  if (held !== undefined) {
    return forbid(
      "A5",
      `the query parameter ${held.name} names another EHR than the EHR in context ${ehrId}`,
    );
  }
  const isPost = call.method === "POST";
  const declared = Number(call.headers.get("content-length") ?? "0");
  const hasBody =
    (call.body !== undefined && call.body.byteLength > 0) ||
    call.headers.has("transfer-encoding") ||
    !(declared === 0);
  if (!isPost && hasBody) {
    // NOTE: ITS-REST 1.1.0 query.openapi.yaml: a GET query defines no request body, so the
    // proxy forwards none and refuses one the app sends; our own design.
    return badRequest(
      `a ${call.method} AQL call carries no request body; send the query with POST`,
    );
  }
  const parsed = isPost ? parsePost(call, pairs.value, target) : parseGet(pairs.value, target);
  if (!parsed.ok) return parsed;
  const { parameters } = parsed.value;
  for (const [name, value] of parameters) {
    if (isEhrIdName(name) && value !== ehrId) {
      return forbid(
        "A5",
        `the parameter ${name} names another EHR than the EHR in context ${ehrId}`,
      );
    }
    if (typeof value === "string" && (!SAFE_VALUE.test(value) || value.includes("--"))) {
      return forbid(
        "A8",
        `the parameter ${name} holds a character outside letters, digits and . _ : -, or a --, which a CDR that substitutes it as text could read as AQL`,
      );
    }
  }
  let q = parsed.value.q;
  let segments: readonly string[] | undefined;
  if (target.kind === "stored") {
    const stored = await hold.readStored();
    if (!stored.ok) return stored;
    q = stored.value.q;
    segments = ["query", target.name, stored.value.version];
  }
  if (q === undefined)
    return badRequest("q, the AQL query, is missing (ITS-REST 1.1.0 parameters/query/q.yaml)");
  const confined = checkConfinement(q, ehrId, (name) => parameters.get(name));
  if (!confined.ok) return forbid(confined.error.rule, confined.error.description);
  // NOTE: A9, our own design: a bound name the query does not use is a binding no reader agrees
  // on. The ehr_id URL parameter is the ITS-REST context parameter (docs/query/Request.md), binds
  // nothing and may stand alone; query_parameters.ehr_id is an AQL binding like any other.
  const unused = [...parameters.keys()].find((name) => !confined.value.has(name));
  if (unused !== undefined) {
    return badRequest(`the parameter ${unused} is bound, but the query names no $${unused}`);
  }
  const out = parsed.value.pairs.map(
    ({ name, value }) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
  );
  if (!parsed.value.pairs.some((pair) => pair.name === "ehr_id"))
    out.push(`ehr_id=${encodeURIComponent(ehrId)}`);
  const headers: Record<string, string> = { "openehr-ehr-id": ehrId };
  const json = parsed.value.json;
  if (json !== undefined) headers["content-type"] = "application/json";
  return ok({
    ...(segments === undefined ? {} : { segments }),
    search: `?${out.join("&")}`,
    ...(json === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(json)) }),
    headers,
  });
}
