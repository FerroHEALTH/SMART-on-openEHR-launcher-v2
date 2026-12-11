// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  type Agent,
  type ClientRequest,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { Socket } from "node:net";
import type { Readable } from "node:stream";

/**
 * Why an exchange with the CDR failed before it answered.
 *
 * - `connect-timeout`: no connection within the connect timeout.
 * - `headers-timeout`: no response headers within the headers timeout.
 * - `request-timeout`: no complete answer within the request timeout.
 * - `refused-address`: the host name resolves to an address the launcher never reaches.
 * - `too-large`: the answer is over the size cap of the reader.
 * - `busy`: the agent already holds as many exchanges as its `maxTotalSockets`.
 * - `unreachable`: the connection failed or broke.
 */
export type CdrTransportErrorKind =
  | "connect-timeout"
  | "headers-timeout"
  | "request-timeout"
  | "refused-address"
  | "too-large"
  | "busy"
  | "unreachable";

/**
 * Thrown by a guarded DNS lookup when a host name resolves to an address the launcher never
 * reaches; the message names the host and the rule, never the address.
 */
export class AddressRefusedError extends Error {
  override readonly name = "AddressRefusedError";
}

/** A failed exchange with the CDR; the message names neither the credential nor a body. */
export class CdrTransportError extends Error {
  override readonly name = "CdrTransportError";

  readonly kind: CdrTransportErrorKind;

  /** The limit that ran out, in milliseconds, or 0 when none did. */
  readonly limitMs: number;

  constructor(
    kind: CdrTransportErrorKind,
    message: string,
    limitMs: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.kind = kind;
    this.limitMs = limitMs;
  }
}

/** One request to the CDR; the caller has built a URL below the configured base. */
export interface CdrExchange {
  readonly method: string;
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array | undefined;
  /** Aborts the exchange; the promise rejects with the signal's reason. */
  readonly signal?: AbortSignal | undefined;
}

/** The CDR's answer, its body still streaming. */
export interface CdrReply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Readable;
}

/** The time limits of every exchange with the CDR (docs/architecture.md section 4). */
export interface CdrTransportLimits {
  readonly connectTimeoutMs: number;
  readonly requestTimeoutMs: number;
  /** The longest the launcher waits for the response headers; unset waits the request timeout. */
  readonly headersTimeoutMs?: number | undefined;
  /**
   * The agent that opens every connection, with its own DNS lookup and trust anchors: the
   * guarded agent of a remote CDR (docs/architecture.md section 3.12). Unset uses Node's default.
   */
  readonly agent?: Agent | undefined;
  /**
   * Takes a place for one exchange in the budget of remote CDR connections, or says why there is
   * none (#171); unset for the configured CDR.
   */
  readonly admit?: (() => (() => void) | { readonly refused: string }) | undefined;
}

/** Opens the connection of one exchange; injected by tests in place of the agent's socket. */
export type CreateConnection = NonNullable<RequestOptions["createConnection"]>;

/** The exchanges open on each agent, counted from send to close. */
const openExchanges = new WeakMap<Agent, number>();

/**
 * Takes one exchange slot of an agent, or returns `false` when it already holds
 * `maxTotalSockets` exchanges; the caller releases the slot with the returned function.
 */
function takeSlot(agent: Agent | undefined): (() => void) | false {
  if (agent === undefined || !Number.isFinite(agent.maxTotalSockets)) return () => undefined;
  const held = openExchanges.get(agent) ?? 0;
  if (held >= agent.maxTotalSockets) return false;
  openExchanges.set(agent, held + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openExchanges.set(agent, (openExchanges.get(agent) ?? 1) - 1);
  };
}

function isConnected(socket: unknown): boolean {
  return socket instanceof Socket && !socket.connecting && !socket.pending;
}

/**
 * Sends one request to the CDR and resolves with its status, headers and streaming body.
 *
 * It never follows a redirect, because `node:http` does not. The connect timeout runs until the
 * socket connects; the request timeout runs over the whole exchange, so a body that stalls after
 * the headers is destroyed with a `request-timeout` error.
 *
 * @throws {@link CdrTransportError} when the CDR cannot be reached or a limit runs out; the
 *   signal's reason when the exchange is aborted.
 */
export function sendToCdr(
  exchange: CdrExchange,
  limits: CdrTransportLimits,
  createConnection?: CreateConnection,
): Promise<CdrReply> {
  return new Promise((resolve, reject) => {
    const admitted = limits.admit?.() ?? (() => undefined);
    if (typeof admitted !== "function") {
      reject(new CdrTransportError("busy", admitted.refused, 0));
      return;
    }
    const slot = takeSlot(limits.agent);
    if (slot === false) admitted();
    const release =
      slot === false
        ? false
        : () => {
            slot();
            admitted();
          };
    if (release === false) {
      // NOTE: docs/architecture.md section 3.12, SSRF R15 (S3): past the total cap an exchange is
      // refused at once, never queued behind the agent's sockets.
      reject(
        new CdrTransportError(
          "busy",
          "the launcher holds as many connections to CDRs developers named as it allows; try again shortly",
          0,
        ),
      );
      return;
    }
    const send = exchange.url.protocol === "https:" ? httpsRequest : httpRequest;
    let response: IncomingMessage | undefined;
    let connectTimer: NodeJS.Timeout | undefined;
    let headersTimer: NodeJS.Timeout | undefined;
    const request: ClientRequest = send(exchange.url, {
      method: exchange.method,
      headers: exchange.headers,
      ...(limits.agent === undefined ? {} : { agent: limits.agent }),
      ...(createConnection === undefined || limits.agent !== undefined ? {} : { createConnection }),
    });
    const { headersTimeoutMs } = limits;
    if (headersTimeoutMs !== undefined) {
      headersTimer = setTimeout(() => {
        request.destroy(
          new CdrTransportError(
            "headers-timeout",
            `the CDR sent no response headers within ${headersTimeoutMs} ms`,
            headersTimeoutMs,
          ),
        );
      }, headersTimeoutMs);
    }
    const deadline = setTimeout(() => {
      const error = new CdrTransportError(
        "request-timeout",
        `the CDR did not answer within ${limits.requestTimeoutMs} ms`,
        limits.requestTimeoutMs,
      );
      response?.destroy(error);
      request.destroy(error);
    }, limits.requestTimeoutMs);
    const stopTimers = () => {
      clearTimeout(deadline);
      clearTimeout(connectTimer);
      clearTimeout(headersTimer);
    };
    request.once("close", release);
    const abort = () => request.destroy(exchange.signal?.reason);
    exchange.signal?.addEventListener("abort", abort, { once: true });
    request.on("socket", (socket) => {
      if (isConnected(socket)) return;
      connectTimer = setTimeout(() => {
        request.destroy(
          new CdrTransportError(
            "connect-timeout",
            `the CDR accepted no connection within ${limits.connectTimeoutMs} ms`,
            limits.connectTimeoutMs,
          ),
        );
      }, limits.connectTimeoutMs);
      socket.once("connect", () => clearTimeout(connectTimer));
    });
    request.on("error", (error) => {
      stopTimers();
      exchange.signal?.removeEventListener("abort", abort);
      if (response !== undefined) return;
      if (error instanceof CdrTransportError || error === exchange.signal?.reason) {
        reject(error);
        return;
      }
      if (error instanceof AddressRefusedError) {
        reject(new CdrTransportError("refused-address", error.message, 0, { cause: error }));
        return;
      }
      reject(
        new CdrTransportError("unreachable", "the connection to the CDR failed", 0, {
          cause: error,
        }),
      );
    });
    request.on("response", (message) => {
      clearTimeout(connectTimer);
      clearTimeout(headersTimer);
      response = message;
      message.on("close", () => {
        stopTimers();
        exchange.signal?.removeEventListener("abort", abort);
      });
      resolve({ status: message.statusCode ?? 0, headers: message.headers, body: message });
    });
    request.end(exchange.body === undefined ? undefined : Buffer.from(exchange.body));
  });
}
