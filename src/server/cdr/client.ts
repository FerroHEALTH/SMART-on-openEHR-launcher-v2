// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { CdrProblem, CdrProblemKind } from "../../lib/pickers/types";
import type { CdrConfig, CdrPasswordVariable } from "./config";
import { CdrTransportError } from "./transport.ts";

/**
 * A failed read from the configured CDR.
 *
 * The message names the request and what to fix; it never carries the credential, a response
 * body or the base URL.
 */
export class CdrError extends Error {
  override readonly name = "CdrError";

  readonly kind: CdrProblemKind;

  /** The HTTP status, when the CDR answered. */
  readonly status: number | null;

  constructor(
    kind: CdrProblemKind,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options?.status ?? null;
  }

  /** Returns the problem as the pickers show it. */
  toProblem(): CdrProblem {
    return { kind: this.kind, message: this.message };
  }
}

/** A successful JSON answer, or `no-content` for 204. */
export type CdrAnswer =
  | { readonly kind: "json"; readonly body: unknown }
  | { readonly kind: "no-content" };

/**
 * Reads the configured CDR. It can only read: `GET` on ITS-REST resources, `OPTIONS` on the API
 * root (ITS-REST System API) and the AQL query endpoint (`POST /query/aql`, ITS-REST Query API,
 * `query_execute_adhoc_post`).
 */
export interface CdrClient {
  /** Sends `GET` to the path the segments make, each segment percent-encoded. */
  get(segments: readonly string[]): Promise<CdrAnswer>;
  /** Runs an ad hoc AQL query with no `ehr_id`, so it is a population query. */
  queryAql(q: string, fetchRows: number): Promise<CdrAnswer>;
  /** Sends `OPTIONS` to the API root, which answers the ITS-REST `Options` schema. */
  options(): Promise<CdrAnswer>;
}

/** The login the client sends: the `Authorization` value and the variable its password came from. */
export interface CdrLogin {
  header(): string;
  readonly passwordVariable: CdrPasswordVariable;
}

/** What the client needs of the configuration; a {@link CdrConfig} is one. */
export interface CdrClientConfig {
  readonly baseUrl: CdrConfig["baseUrl"];
  readonly credential: CdrLogin | null;
  readonly requestTimeoutMs: CdrConfig["requestTimeoutMs"];
}

/**
 * Describes a 401 or 403 from the CDR, naming the variables to fix and never a value.
 *
 * Without a login it says the CDR asks for one; with a login it names `CDR_USERNAME` and the
 * variable the password came from.
 */
export function describeRefusedLogin(
  status: number,
  request: string,
  credential: CdrLogin | null,
): string {
  // NOTE: no specification governs this: our own design; the message names the variables a
  // developer sets, so it follows where the password came from.
  if (credential === null) {
    return `The configured CDR asks for a login: it answered ${status} to ${request}, which the launcher sent without one (CDR_AUTH is none). Run \`pnpm configure\` and give the CDR user and password, or set CDR_AUTH=basic with CDR_USERNAME and CDR_PASSWORD.`;
  }
  if (credential.passwordVariable === "remote") {
    return `The CDR refused the credential you entered with ${status} on ${request}. Check the user name and password or the token, and the user's grants on the CDR.`;
  }
  return `The configured CDR refused the launcher's login with ${status} on ${request}. Check CDR_USERNAME and ${credential.passwordVariable}, and the user's grants on the CDR.`;
}

/** The `fetch` the client calls; injected so tests stub the CDR at the HTTP layer. */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function describeRequest(method: string, path: string): string {
  return `${method} ${path}`;
}

function isTimeout(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "TimeoutError") ||
    (error instanceof CdrTransportError && error.kind === "request-timeout")
  );
}

/** Creates a {@link CdrClient} for the configured CDR. */
export function createCdrClient(config: CdrClientConfig, fetchFn: Fetch = fetch): CdrClient {
  async function send(
    method: "GET" | "POST" | "OPTIONS",
    path: string,
    body?: string,
  ): Promise<CdrAnswer> {
    const request = describeRequest(method, path);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (config.credential !== null) {
      headers["Authorization"] = config.credential.header();
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    let response: Response;
    try {
      response = await fetchFn(`${config.baseUrl}${path}`, {
        method,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(config.requestTimeoutMs),
        ...(body === undefined ? {} : { body }),
      });
    } catch (cause) {
      // NOTE: no specification governs this: our own design; a fetch that already names the
      // problem (a refused redirect of a remote CDR) keeps its own message.
      if (cause instanceof CdrError) throw cause;
      if (cause instanceof CdrTransportError && cause.kind === "refused-address") {
        throw new CdrError(
          "unreachable",
          `The configured CDR cannot be reached (${request}): ${cause.message}.`,
          { cause },
        );
      }
      if (cause instanceof CdrTransportError && cause.kind === "too-large") {
        throw new CdrError(
          "malformed-response",
          `The configured CDR's answer to ${request} is too large: ${cause.message}.`,
          { cause },
        );
      }
      if (cause instanceof CdrTransportError && cause.kind === "connect-timeout") {
        throw new CdrError(
          "timeout",
          `The configured CDR did not accept a connection for ${request} within ${cause.limitMs / 1000} s. Check that the CDR is running and that CDR_BASE_URL names it.`,
          { cause },
        );
      }
      if (isTimeout(cause)) {
        throw new CdrError(
          "timeout",
          `The configured CDR did not answer ${request} within ${config.requestTimeoutMs / 1000} s. Try again; if it persists, the CDR is overloaded or down.`,
          { cause },
        );
      }
      throw new CdrError(
        "unreachable",
        `The configured CDR cannot be reached (${request}): the connection failed. Check that the CDR is running and that CDR_BASE_URL names it.`,
        { cause },
      );
    }
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new CdrError(
        "refused-credential",
        describeRefusedLogin(status, request, config.credential),
        { status },
      );
    }
    if (status === 404) {
      throw new CdrError("not-found", `The configured CDR answered 404 Not Found to ${request}.`, {
        status,
      });
    }
    if (status === 204) {
      return { kind: "no-content" };
    }
    if (status !== 200) {
      throw new CdrError(
        "unexpected-status",
        `The configured CDR answered ${status} to ${request}, where ITS-REST defines 200.`,
        { status },
      );
    }
    let text: string;
    try {
      text = await response.text();
    } catch (cause) {
      if (isTimeout(cause)) {
        throw new CdrError(
          "timeout",
          `The configured CDR did not finish its answer to ${request} within ${config.requestTimeoutMs / 1000} s.`,
          { cause },
        );
      }
      throw new CdrError(
        "unreachable",
        `The connection to the configured CDR broke during ${request}.`,
        {
          cause,
        },
      );
    }
    try {
      return { kind: "json", body: JSON.parse(text) as unknown };
    } catch (cause) {
      throw new CdrError(
        "malformed-response",
        `The configured CDR answered ${request} with a body that is not JSON.`,
        { status, cause },
      );
    }
  }

  return {
    get: (segments) =>
      send("GET", segments.map((segment) => `/${encodeURIComponent(segment)}`).join("")),
    queryAql: (q, fetchRows) => send("POST", "/query/aql", JSON.stringify({ q, fetch: fetchRows })),
    options: () => send("OPTIONS", "/"),
  };
}

/**
 * Builds the {@link CdrError} for an answer whose JSON does not have the shape ITS-REST defines.
 */
export function malformedAnswer(request: string, what: string, cause?: unknown): CdrError {
  return new CdrError(
    "malformed-response",
    `The configured CDR answered ${request} with JSON that is not ${what}.`,
    cause === undefined ? {} : { cause },
  );
}
