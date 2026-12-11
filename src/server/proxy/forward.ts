// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { STATUS_CODES } from "node:http";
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
import { encodeSegment } from "./path";
import { corsHeaders, problemResponse } from "./response";
import {
  type Replacement,
  relayReplacements,
  relayTransform,
  replaceText,
  rewriteCdrUrl,
  rewriteResultHref,
  type UrlRewrite,
} from "./rewrite";

/** What the forwarding layer needs: the CDR, the app's abort signal and the test socket factory. */
export interface ForwardContext {
  readonly cdr: CdrConfig;
  readonly createConnection?: CreateConnection | undefined;
  /** Aborts every CDR exchange of the request once the app goes away. */
  readonly signal?: AbortSignal | undefined;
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
  /** The decoded path segments below the base, as the checks read them. */
  readonly segments: readonly string[];
  /** The query string with its `?`: as the app sent it (P3), or as the AQL hold rebuilt it. */
  readonly search: string;
  readonly headers: Headers;
  readonly body: Uint8Array | undefined;
}

/**
 * Returns the CDR URL of a path below the configured base: the base, then the decoded segments in
 * their canonical encoding, so the CDR reads the path the proxy checked.
 */
export function cdrUrl(cdr: CdrConfig, segments: readonly string[], search = ""): URL {
  return new URL(`${cdr.baseUrl}/${segments.map(encodeSegment).join("/")}${search}`);
}

/** Names the CDR in a message: the configured one, or the remote CDR by its host. */
export function cdrName(cdr: CdrConfig): string {
  return cdr.label ?? "the configured CDR";
}

/** Names the setting or rule behind a limit, so a message says what to change. */
function limitName(cdr: CdrConfig, variable: string, rule: string): string {
  return cdr.label === undefined ? variable : rule;
}

function failureOf(error: unknown, cdr: CdrConfig, signal: AbortSignal | undefined): ProxyFailure {
  const name = cdrName(cdr);
  if (error instanceof CdrTransportError) {
    switch (error.kind) {
      case "connect-timeout":
        return {
          kind: "gateway-timeout",
          description: `${name} accepted no connection within ${error.limitMs} ms (${limitName(cdr, "CDR_CONNECT_TIMEOUT_MS", "SSRF R12")})`,
        };
      case "headers-timeout":
        return {
          kind: "gateway-timeout",
          description: `${name} sent no response headers within ${error.limitMs} ms (SSRF R12)`,
        };
      case "request-timeout":
        return {
          kind: "gateway-timeout",
          description: `${name} did not answer within ${error.limitMs} ms (${limitName(cdr, "CDR_REQUEST_TIMEOUT_MS", "SSRF R12")})`,
        };
      case "refused-address":
        // NOTE: docs/architecture.md section 3.12, SSRF R16: the rule is named, never the address.
        return { kind: "bad-gateway", description: error.message };
      case "busy":
        return { kind: "busy", description: error.message };
      case "too-large":
      case "unreachable":
        return { kind: "bad-gateway", description: `${name} cannot be reached` };
      default: {
        const unreachable: never = error.kind;
        return unreachable;
      }
    }
  }
  if (signal?.aborted === true) {
    return {
      kind: "bad-gateway",
      description: `the app closed the request before ${name} answered`,
    };
  }
  // NOTE: no specification governs this: our own design; any other error comes from the socket or
  // the body stream of the CDR's answer, so it is a broken gateway (RFC 9110 §15.6.3).
  return { kind: "bad-gateway", description: `${name} broke off its answer` };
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
    return ok(
      await sendToCdr(
        { method, url, headers: sent, body, signal: context.signal },
        cdr,
        context.createConnection,
      ),
    );
  } catch (error) {
    return err(failureOf(error, cdr, context.signal));
  }
}

async function readCapped(
  reply: CdrReply,
  cdr: CdrConfig,
  signal: AbortSignal | undefined,
): Promise<Result<Buffer, ProxyFailure>> {
  const maxBytes = cdr.maxResponseBytes;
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
          description: `${cdrName(cdr)} answer exceeds ${maxBytes} octets (${limitName(cdr, "CDR_MAX_RESPONSE_BYTES", "REMOTE_CDR_MAX_RESPONSE_BYTES")})`,
        });
      }
      chunks.push(bytes);
    }
  } catch (error) {
    return err(failureOf(error, cdr, signal));
  }
  return ok(Buffer.concat(chunks));
}

function credentialRefused(cdr: CdrConfig, status: number): ProxyFailure {
  // NOTE: docs/architecture.md section 3.9: the CDR's own 401 never reaches the app as its 401,
  // so the app is never told to refresh a token that is fine.
  const whose = cdr.label === undefined ? "the launcher's own credential" : "the CDR credential";
  return {
    kind: "bad-gateway",
    description: `${cdrName(cdr)} refused ${whose} with ${status}; the app's token is not the cause`,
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
      return err({
        kind: "not-found",
        description: `${cdrName(context.cdr)} holds no such resource`,
      });
    }
    if (status === 401 || status === 403) return err(credentialRefused(context.cdr, status));
    return err({
      kind: "bad-gateway",
      description: `${cdrName(context.cdr)} answered a pre-flight read with ${status}, where ITS-REST defines 200`,
    });
  }
  const body = await readCapped(reply.value, context.cdr, context.signal);
  if (!body.ok) return body;
  try {
    return ok(JSON.parse(body.value.toString("utf8")));
  } catch {
    return err({
      kind: "bad-gateway",
      description: `${cdrName(context.cdr)} answered a pre-flight read with a body that is not JSON`,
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
  cdr: CdrConfig,
): Result<unknown, ProxyFailure> {
  if (!Array.isArray(value)) {
    return err({
      kind: "bad-gateway",
      description: `${cdrName(cdr)} answered a list that is not an array`,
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

// NOTE: RFC 9110 §8.3 and WHATWG Fetch, "X-Content-Type-Options": a relayed body is the CDR's,
// so a browser neither sniffs, caches nor runs it as a page of the launcher's origin.
const RELAY_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  // NOTE: docs/architecture.md section 3.12, SSRF R14: no relayed body loads anything.
  "Content-Security-Policy": "sandbox; default-src 'none'",
};

// NOTE: ITS-REST 1.1.0 media types (JSON, XML, the web template and its flat and structured
// forms, text/plain for ADL) plus RFC 9457 problem JSON (SSRF R14); any other becomes opaque.
const RELAYED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "application/problem+json",
  "application/xml",
  "application/openehr.wt+json",
  "application/openehr.wt.flat+json",
  "application/openehr.wt.structured+json",
  "text/plain",
]);

/** Returns a CDR's `Content-Type` when its media type is one the proxy relays, else an opaque one. */
export function relayedContentType(value: string): string {
  const media = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return RELAYED_MEDIA_TYPES.has(media) ? value : "application/octet-stream";
}

async function relayBuffered(
  reply: CdrReply,
  plan: AccessPlan,
  url: URL,
  rewrite: UrlRewrite,
  replacements: {
    readonly secrets: readonly Replacement[];
    readonly bases: readonly Replacement[];
  },
  context: ForwardContext,
): Promise<Result<string, ProxyFailure>> {
  const buffered = await readCapped(reply, context.cdr, context.signal);
  if (!buffered.ok) return buffered;
  let value: unknown;
  try {
    value = JSON.parse(replaceText(buffered.value.toString("utf8"), replacements.secrets));
  } catch {
    return err({
      kind: "bad-gateway",
      description: `${cdrName(context.cdr)} answered JSON that does not parse`,
    });
  }
  if (plan.listFilter !== undefined) {
    const filtered = filterList(value, plan.listFilter, context.cdr);
    if (!filtered.ok) return filtered;
    value = filtered.value;
  } else {
    rewriteResultHref(value, url, rewrite);
  }
  return ok(replaceText(JSON.stringify(value), replacements.bases));
}

/**
 * Forwards one checked request to the CDR of the launch and relays its answer.
 *
 * The app's `Authorization` is replaced by the launcher's credential and only the ITS-REST request
 * headers go along; only the ITS-REST response headers come back, `Location` and `meta._href`
 * rewritten to the proxy base. A body streams through unless a list is filtered or a result set
 * rewritten; every echo of the credential is removed and every CDR base becomes the proxy base on
 * the way, and a CDR 5xx body is replaced by problem JSON.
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
    return err(credentialRefused(cdr, status));
  }
  if (status >= 500) {
    body.resume();
    // NOTE: RFC 9457 §3: the CDR's own 5xx body may name its host, stack or credential, so the
    // app gets the status with a problem object of the proxy's own instead.
    return ok(
      problemResponse(
        status,
        STATUS_CODES[status] ?? "Server Error",
        `${cdrName(cdr)} answered ${status}; the proxy does not relay its body`,
      ),
    );
  }
  if (plan.listFilter !== undefined && status !== 200 && status < 400) {
    body.resume();
    // NOTE: P7: a list is relayed only after it is filtered, which the proxy does for 200 alone.
    return err({
      kind: "bad-gateway",
      description: `${cdrName(cdr)} answered a list read with ${status}, where ITS-REST defines 200`,
    });
  }
  const secrets = cdr.credential?.echoForms() ?? [];
  const split = {
    secrets: relayReplacements(secrets, { ...rewrite, cdrBases: [] }),
    bases: relayReplacements([], rewrite),
  };
  const all = [...split.secrets, ...split.bases];
  const out = new Headers({ ...corsHeaders(), ...RELAY_HEADERS });
  for (const name of RESPONSE_HEADERS) {
    const value = reply.value.headers[name];
    if (typeof value !== "string") continue;
    const relayed = replaceText(value, all);
    out.set(name, name === "content-type" ? relayedContentType(relayed) : relayed);
  }
  const location = reply.value.headers.location;
  if (typeof location === "string") {
    // NOTE: no specification governs this: our own design; the Location is redacted before it is
    // resolved and again after, since resolving may percent-encode an echo of the credential.
    const rewritten = rewriteCdrUrl(replaceText(location, split.secrets), url, rewrite);
    if (rewritten !== undefined) {
      out.set("location", replaceText(rewritten, split.secrets));
    } else if (status >= 300 && status < 400) {
      body.resume();
      return err({
        kind: "bad-gateway",
        description: `${cdrName(cdr)} redirected outside its base with ${status}; the proxy follows no redirect (SSRF R11)`,
      });
    }
  }
  const declared = Number(reply.value.headers["content-length"] ?? "0");
  if (declared > cdr.maxResponseBytes) {
    body.destroy();
    return err({
      kind: "bad-gateway",
      description: `${cdrName(cdr)} answer declares ${declared} octets, over ${limitName(cdr, "CDR_MAX_RESPONSE_BYTES", "REMOTE_CDR_MAX_RESPONSE_BYTES")} (${cdr.maxResponseBytes})`,
    });
  }
  if (status === 204 || status === 304) {
    body.resume();
    return ok(new Response(null, { status, headers: out }));
  }
  const isJson = /^application\/(?:[\w.+-]+\+)?json\b/i.test(out.get("content-type") ?? "");
  const isQuery = request.segments[0] === "query";
  if (status === 200 && (plan.listFilter !== undefined || (isQuery && isJson))) {
    const text = await relayBuffered(reply.value, plan, url, rewrite, split, context);
    if (!text.ok) return text;
    return ok(new Response(text.value, { status, headers: out }));
  }
  const stream = toWebStream(body).pipeThrough(relayTransform(all, cdr.maxResponseBytes));
  return ok(new Response(stream, { status, headers: out }));
}
