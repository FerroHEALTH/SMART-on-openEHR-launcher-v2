// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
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
 * - `request-timeout`: no complete answer within the request timeout.
 * - `unreachable`: the connection failed or broke.
 */
export type CdrTransportErrorKind = "connect-timeout" | "request-timeout" | "unreachable";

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

/** The two time limits of every exchange with the CDR (docs/architecture.md section 4). */
export interface CdrTransportLimits {
  readonly connectTimeoutMs: number;
  readonly requestTimeoutMs: number;
}

/** Opens the connection of one exchange; injected by tests in place of the agent's socket. */
export type CreateConnection = NonNullable<RequestOptions["createConnection"]>;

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
    const send = exchange.url.protocol === "https:" ? httpsRequest : httpRequest;
    let response: IncomingMessage | undefined;
    let connectTimer: NodeJS.Timeout | undefined;
    const request: ClientRequest = send(exchange.url, {
      method: exchange.method,
      headers: exchange.headers,
      ...(createConnection === undefined ? {} : { createConnection }),
    });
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
    };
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
      reject(
        new CdrTransportError("unreachable", "the connection to the CDR failed", 0, {
          cause: error,
        }),
      );
    });
    request.on("response", (message) => {
      clearTimeout(connectTimer);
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
