// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Serves a stub CDR over HTTP below a base path, for the proxy's unit tests and the e2e server.
// Node runs tests/stub-cdr/server.ts directly, so this file imports with the .ts extension.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { StubCdr } from "./stub-cdr.ts";

/** Answers the stub's own control and health paths; returns whether it answered. */
export type ControlHandler = (
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
) => boolean;

/**
 * Creates a server that answers below `basePath` with the stub, and 404 elsewhere: HTTP, or https
 * with `tls`, as a CDR the developer names is reached.
 */
export function createStubCdrServer(
  stub: StubCdr,
  basePath: string,
  control: ControlHandler = () => false,
  tls?: { readonly cert: string; readonly key: string },
): Server {
  const listener = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://stub.invalid");
    if (control(url, request, response)) return;
    if (!url.pathname.startsWith(basePath)) {
      request.resume();
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (typeof value === "string") headers[name] = value;
        if (Array.isArray(value)) headers[name] = value.join(", ");
      }
      const answer = stub.handle({
        method: request.method ?? "GET",
        path: url.pathname.slice(basePath.length) || "/",
        search: url.search,
        headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      const send = () => {
        if (response.destroyed) return;
        if (answer.breakAfter !== undefined) {
          response.writeHead(answer.status, {
            "Content-Type": "application/json",
            "Content-Length": String(answer.breakAfter.length + 1024),
            ...answer.headers,
          });
          response.write(answer.breakAfter, () => response.socket?.destroy());
          return;
        }
        response.writeHead(answer.status, {
          ...(answer.body === undefined ? {} : { "Content-Type": "application/json" }),
          ...answer.headers,
        });
        response.end(answer.body);
      };
      if (answer.delayMs === undefined) send();
      else setTimeout(send, answer.delayMs).unref();
    });
  };
  return tls === undefined ? createServer(listener) : createHttpsServer(tls, listener);
}
