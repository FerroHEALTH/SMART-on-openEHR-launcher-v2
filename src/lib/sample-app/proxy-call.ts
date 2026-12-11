// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseStrictJson } from "../json/strict-parse";
import { err, ok, type Result } from "../result";
import { messageOf } from "./problems";

/** One call the sample app makes through the proxy. */
export type ProxyCall =
  | { readonly kind: "system-options" }
  | { readonly kind: "ehr-read"; readonly ehrId: string }
  | { readonly kind: "ehr-status"; readonly ehrId: string }
  | { readonly kind: "episode"; readonly ehrId: string; readonly episodeId: string }
  | { readonly kind: "stored-query"; readonly name: string; readonly ehrId: string | undefined }
  | { readonly kind: "adhoc-aql"; readonly q: string };

/** The HTTP request of a call. */
export interface HttpRequest {
  readonly method: "GET" | "POST" | "OPTIONS";
  readonly url: string;
  readonly body?: string;
}

/**
 * Returns the request of a call below the `org.openehr.rest` base, as the openEHR ITS-REST 1.1.0
 * System, EHR, Directory and Query APIs define them: the system options (`OPTIONS /`), an EHR
 * read (`GET /ehr/{ehr_id}`), its `EHR_STATUS` (`GET /ehr/{ehr_id}/ehr_status`), the episode's
 * folder (`GET /ehr/{ehr_id}/directory?path=`), a stored query
 * (`GET /query/{qualified_query_name}`) or ad-hoc AQL (`POST /query/aql`).
 */
export function proxyRequestOf(base: string, call: ProxyCall): HttpRequest {
  switch (call.kind) {
    case "system-options":
      return { method: "OPTIONS", url: `${base}/` };
    case "ehr-read":
      return { method: "GET", url: `${base}/ehr/${encodeURIComponent(call.ehrId)}` };
    case "ehr-status":
      return { method: "GET", url: `${base}/ehr/${encodeURIComponent(call.ehrId)}/ehr_status` };
    case "episode": {
      // NOTE: ITS-REST 1.1.0, Directory API, `path`: the launcher's episodeId is a folder path
      // (SMART on openEHR leaves its meaning to the platform).
      const path = encodeURIComponent(call.episodeId);
      return {
        method: "GET",
        url: `${base}/ehr/${encodeURIComponent(call.ehrId)}/directory?path=${path}`,
      };
    }
    case "stored-query": {
      // NOTE: ITS-REST 1.1.0, Query API, "About the ehr_id parameter": a client SHOULD send it.
      const query = call.ehrId === undefined ? "" : `?ehr_id=${encodeURIComponent(call.ehrId)}`;
      return { method: "GET", url: `${base}/query/${encodeURIComponent(call.name)}${query}` };
    }
    case "adhoc-aql":
      // NOTE: POST keeps a `+` in the query text a plus; in a GET query string it is ambiguous.
      return { method: "POST", url: `${base}/query/aql`, body: JSON.stringify({ q: call.q }) };
    default: {
      const unreachable: never = call;
      return unreachable;
    }
  }
}

/** A `WWW-Authenticate` challenge: its scheme and its parameters. */
export interface Challenge {
  readonly scheme: string;
  readonly params: Readonly<Record<string, string>>;
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+/;

/**
 * Parses the first challenge of a `WWW-Authenticate` value (RFC 9110 §11.6.1): the scheme, then
 * `name=value` parameters whose value is a token or a quoted string (RFC 9110 §5.6.4).
 */
export function parseChallenge(header: string): Challenge | undefined {
  let rest = header.trim();
  const scheme = TOKEN.exec(rest)?.[0];
  if (scheme === undefined) return undefined;
  rest = rest.slice(scheme.length).trimStart();
  const params: Record<string, string> = {};
  while (rest !== "") {
    const name = TOKEN.exec(rest)?.[0];
    if (name === undefined) break;
    rest = rest.slice(name.length).trimStart();
    if (!rest.startsWith("=")) break;
    rest = rest.slice(1).trimStart();
    let value = "";
    if (rest.startsWith('"')) {
      let index = 1;
      while (index < rest.length && rest[index] !== '"') {
        if (rest[index] === "\\") index += 1;
        value += rest[index] ?? "";
        index += 1;
      }
      rest = rest.slice(index + 1);
    } else {
      value = TOKEN.exec(rest)?.[0] ?? "";
      rest = rest.slice(value.length);
    }
    params[name.toLowerCase()] = value;
    rest = rest.trimStart();
    if (!rest.startsWith(",")) break;
    rest = rest.slice(1).trimStart();
  }
  return { scheme, params };
}

/** What a server answered a request, as the page shows it. */
export interface HttpAnswer {
  readonly request: HttpRequest;
  readonly status: number;
  readonly statusText: string;
  readonly contentType: string | undefined;
  readonly challenge: Challenge | undefined;
  readonly bodyText: string;
  /** The body parsed as JSON, or `undefined` when it is not JSON. */
  readonly json: unknown;
}

/**
 * Sends a request, with the access token as a Bearer token (RFC 6750 §2.1) when one is given,
 * and keeps the answer whatever its status.
 */
export async function sendRequest(
  request: HttpRequest,
  accessToken: string | undefined,
  fetchImpl: typeof fetch,
): Promise<Result<HttpAnswer, string>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (accessToken !== undefined) headers["Authorization"] = `Bearer ${accessToken}`;
  if (request.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers,
      ...(request.body === undefined ? {} : { body: request.body }),
    });
    const bodyText = await response.text();
    const parsed = bodyText === "" ? undefined : parseStrictJson(bodyText);
    const challenge = response.headers.get("WWW-Authenticate");
    return ok({
      request,
      status: response.status,
      statusText: response.statusText,
      contentType: response.headers.get("Content-Type") ?? undefined,
      challenge: challenge === null ? undefined : parseChallenge(challenge),
      bodyText,
      json: parsed?.ok === true ? parsed.value : undefined,
    });
  } catch (thrown) {
    return err(`${request.method} ${request.url} got no answer: ${messageOf(thrown)}`);
  }
}

/** Sends a call to the proxy with the access token as a Bearer token (RFC 6750 §2.1). */
export function runProxyCall(
  base: string,
  accessToken: string,
  call: ProxyCall,
  fetchImpl: typeof fetch,
): Promise<Result<HttpAnswer, string>> {
  return sendRequest(proxyRequestOf(base, call), accessToken, fetchImpl);
}

/** An AQL result set's columns and rows (ITS-REST 1.1.0, `ResultSet`). */
export interface ResultSetView {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns the columns and rows of an AQL result set, or `undefined` for another body. */
export function resultSetOf(json: unknown): ResultSetView | undefined {
  if (!isRecord(json)) return undefined;
  const { columns, rows } = json;
  if (!Array.isArray(columns) || !Array.isArray(rows)) return undefined;
  if (!rows.every((row) => Array.isArray(row))) return undefined;
  return {
    columns: columns.map((column, index) =>
      isRecord(column) && typeof column["name"] === "string" ? column["name"] : `#${index}`,
    ),
    rows,
  };
}
