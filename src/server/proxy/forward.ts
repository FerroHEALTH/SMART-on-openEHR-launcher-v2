// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Readable } from "node:stream";
import { err, ok, type Result } from "../../lib/result";
import type { CdrConfig } from "../cdr/config";
import {
  type CdrReply,
  CdrTransportError,
  type CreateConnection,
  sendToCdr,
} from "../cdr/transport";
import type { AccessPlan } from "./access";
import type { ProxyFailure } from "./errors";
import { corsHeaders } from "./response";
import {
  redactText,
  relayTransform,
  rewriteCdrUrl,
  rewriteResultHref,
  type UrlRewrite,
} from "./rewrite";

/** What the forwarding layer needs: the CDR and, for tests, the socket factory. */
export interface ForwardContext {
  readonly cdr: CdrConfig;
  readonly createConnection?: CreateConnection | undefined;
}

// NOTE: ITS-REST 1.1.0 `docs/overview/Requests_and_responses.md`, "HTTP headers", with the
// deprecated names it keeps; everything else, Cookie, Proxy-* and hop-by-hop fields included, stays.
const REQUEST_HEADERS: readonly string[] = [
  "accept",
  "content-type",
  "if-match",
  "prefer",
  "openehr-version",
  "openehr-audit-details",
  "openehr-audit_details",
  "openehr-template-id",
  "openehr-template_id",
  "openehr-item-tag",
  "openehr-version-item-tag",
  "openehr-ehr-id",
];

// NOTE: ITS-REST 1.1.0 "HTTP headers" and RFC 9110 §7.6.1: only end-to-end fields the API names
// pass back; Set-Cookie, WWW-Authenticate and the hop-by-hop fields never do.
const RESPONSE_HEADERS: readonly string[] = [
  "content-type",
  "content-language",
  "etag",
  "last-modified",
  "preference-applied",
  "openehr-uri",
  "openehr-version",
  "openehr-item-tag",
  "openehr-version-item-tag",
];

/** One request the proxy forwards, after every check passed. */
export interface Forwarded {
  readonly method: string;
  /** The path segments below the base, as the app sent them. */
  readonly segments: readonly string[];
  /** The query string, with its `?`, unchanged (P3). */
  readonly search: string;
  readonly headers: Headers;
  readonly body: Uint8Array | undefined;
}

/** Returns the CDR URL of a path below the configured base: the base, then the segments. */
export function cdrUrl(cdr: CdrConfig, segments: readonly string[], search = ""): URL {
  return new URL(`${cdr.baseUrl}/${segments.join("/")}${search}`);
}

function failureOf(error: unknown): ProxyFailure {
  if (error instanceof CdrTransportError) {
    switch (error.kind) {
      case "connect-timeout":
        return {
          kind: "gateway-timeout",
          description: `the configured CDR accepted no connection within ${error.limitMs} ms (CDR_CONNECT_TIMEOUT_MS)`,
        };
      case "request-timeout":
        return {
          kind: "gateway-timeout",
          description: `the configured CDR did not answer within ${error.limitMs} ms (CDR_REQUEST_TIMEOUT_MS)`,
        };
      case "unreachable":
        return { kind: "bad-gateway", description: "the configured CDR cannot be reached" };
      default: {
        const unreachable: never = error.kind;
        return unreachable;
      }
    }
  }
  throw error;
}

async function exchange(
  context: ForwardContext,
  method: string,
  url: URL,
  headers: Record<string, string>,
  body?: Uint8Array,
): Promise<Result<CdrReply, ProxyFailure>> {
  const { cdr } = context;
  const sent: Record<string, string> = { ...headers };
  if (cdr.credential !== null) sent["authorization"] = cdr.credential.header();
  if (body !== undefined) sent["content-length"] = String(body.byteLength);
  try {
    return ok(await sendToCdr({ method, url, headers: sent, body }, cdr, context.createConnection));
  } catch (error) {
    return err(failureOf(error));
  }
}

async function readCapped(
  reply: CdrReply,
  maxBytes: number,
): Promise<Result<Buffer, ProxyFailure>> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of reply.body) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      total += bytes.byteLength;
      if (total > maxBytes) {
        reply.body.destroy();
        return err({
          kind: "bad-gateway",
          description: `the configured CDR answer exceeds ${maxBytes} octets (CDR_MAX_RESPONSE_BYTES)`,
        });
      }
      chunks.push(bytes);
    }
  } catch (error) {
    return err(failureOf(error));
  }
  return ok(Buffer.concat(chunks));
}

function credentialRefused(status: number): ProxyFailure {
  // NOTE: docs/architecture.md section 3.9: the CDR's own 401 never reaches the app as its 401,
  // so the app is never told to refresh a token that is fine.
  return {
    kind: "bad-gateway",
    description: `the configured CDR refused the launcher's own credential with ${status}; the app's token is not the cause`,
  };
}

/**
 * Reads one JSON resource from the CDR with the launcher's credential, for a pre-flight check.
 *
 * 404 is `not-found`; a refused credential, another status or a body that is not JSON is
 * `bad-gateway`; a timeout is `gateway-timeout`.
 */
export async function preflightJson(
  context: ForwardContext,
  segments: readonly string[],
): Promise<Result<unknown, ProxyFailure>> {
  const url = cdrUrl(context.cdr, segments);
  const reply = await exchange(context, "GET", url, { accept: "application/json" });
  if (!reply.ok) return reply;
  const { status } = reply.value;
  if (status !== 200) {
    reply.value.body.resume();
    if (status === 404) {
      return err({ kind: "not-found", description: "the configured CDR holds no such resource" });
    }
    if (status === 401 || status === 403) return err(credentialRefused(status));
    return err({
      kind: "bad-gateway",
      description: `the configured CDR answered a pre-flight read with ${status}, where ITS-REST defines 200`,
    });
  }
  const body = await readCapped(reply.value, context.cdr.maxResponseBytes);
  if (!body.ok) return body;
  try {
    return ok(JSON.parse(body.value.toString("utf8")));
  } catch {
    return err({
      kind: "bad-gateway",
      description: "the configured CDR answered a pre-flight read with a body that is not JSON",
    });
  }
}

function toWebStream(body: Readable): ReadableStream<Uint8Array> {
  const chunks: AsyncIterator<unknown> = body[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done === true) {
          controller.close();
        } else {
          const chunk = next.value;
          controller.enqueue(
            new Uint8Array(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))),
          );
        }
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      body.destroy();
    },
  });
}

function filterList(
  value: unknown,
  filter: NonNullable<AccessPlan["listFilter"]>,
): Result<unknown, ProxyFailure> {
  if (!Array.isArray(value)) {
    return err({
      kind: "bad-gateway",
      description: "the configured CDR answered a list that is not an array",
    });
  }
  // NOTE: P7, SMART App Launch 2.2, "Scopes for requesting FHIR Resources": 200 "where results
  // have been omitted" is valid; an entry without the field is never kept.
  return ok(
    value.filter((entry: unknown) => {
      if (typeof entry !== "object" || entry === null || !(filter.field in entry)) return false;
      const id: unknown = Reflect.get(entry, filter.field);
      return typeof id === "string" && filter.keep(id);
    }),
  );
}

/**
 * Forwards one checked request to the configured CDR and relays its answer.
 *
 * The app's `Authorization` is replaced by the launcher's credential and only the ITS-REST request
 * headers go along; only the ITS-REST response headers come back, `Location` and `meta._href`
 * rewritten to the proxy base. A body streams through unless a list is filtered or a result set
 * rewritten, and every echo of the credential is removed on the way.
 */
export async function forward(
  request: Forwarded,
  plan: AccessPlan,
  rewrite: UrlRewrite,
  context: ForwardContext,
): Promise<Result<Response, ProxyFailure>> {
  const { cdr } = context;
  const url = cdrUrl(cdr, request.segments, request.search);
  const headers: Record<string, string> = {};
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  const method = request.method === "HEAD" ? "GET" : request.method;
  const reply = await exchange(context, method, url, headers, request.body);
  if (!reply.ok) return reply;
  const { status, body } = reply.value;
  if (status === 401 || status === 403) {
    body.resume();
    return err(credentialRefused(status));
  }
  const secrets = cdr.credential?.echoForms() ?? [];
  const out = new Headers(corsHeaders());
  for (const name of RESPONSE_HEADERS) {
    const value = reply.value.headers[name];
    if (typeof value === "string") out.set(name, redactText(value, secrets));
  }
  const location = reply.value.headers.location;
  if (typeof location === "string") {
    const rewritten = rewriteCdrUrl(location, url, rewrite);
    if (rewritten !== undefined) {
      out.set("location", rewritten);
    } else if (status >= 300 && status < 400) {
      body.resume();
      return err({
        kind: "bad-gateway",
        description: `the configured CDR redirected outside its base with ${status}; the proxy follows no redirect`,
      });
    }
  }
  const declared = Number(reply.value.headers["content-length"] ?? "0");
  if (declared > cdr.maxResponseBytes) {
    body.destroy();
    return err({
      kind: "bad-gateway",
      description: `the configured CDR answer declares ${declared} octets, over CDR_MAX_RESPONSE_BYTES (${cdr.maxResponseBytes})`,
    });
  }
  if (status === 204 || status === 304) {
    body.resume();
    return ok(new Response(null, { status, headers: out }));
  }
  const isJson = /^application\/(?:[\w.+-]+\+)?json\b/i.test(out.get("content-type") ?? "");
  const isQuery = request.segments[0] === "query";
  if (status === 200 && (plan.listFilter !== undefined || (isQuery && isJson))) {
    const buffered = await readCapped(reply.value, cdr.maxResponseBytes);
    if (!buffered.ok) return buffered;
    let text = redactText(buffered.value.toString("utf8"), secrets);
    if (isJson || plan.listFilter !== undefined) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return err({
          kind: "bad-gateway",
          description: "the configured CDR answered JSON that does not parse",
        });
      }
      if (plan.listFilter !== undefined) {
        const filtered = filterList(value, plan.listFilter);
        if (!filtered.ok) return filtered;
        value = filtered.value;
      } else {
        rewriteResultHref(value, url, rewrite);
      }
      text = JSON.stringify(value);
    }
    return ok(new Response(text, { status, headers: out }));
  }
  const stream = toWebStream(body).pipeThrough(relayTransform(secrets, cdr.maxResponseBytes));
  return ok(new Response(stream, { status, headers: out }));
}
