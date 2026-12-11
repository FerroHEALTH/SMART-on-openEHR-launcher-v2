// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Duplex } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CdrError, createCdrClient } from "./client";
import { transportFetch } from "./fetch";
import { CdrTransportError, sendToCdr } from "./transport";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === "/slow") {
      setTimeout(() => response.end("late"), 2000).unref();
      return;
    }
    if (request.url === "/stall") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write("[");
      return;
    }
    if (request.url === "/empty") {
      response.writeHead(204).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

const LIMITS = { connectTimeoutMs: 50, requestTimeoutMs: 200 };
const neverConnects = () =>
  new Duplex({
    read() {},
    write(_chunk, _encoding, callback) {
      callback();
    },
  });

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("sendToCdr", () => {
  it("answers with the status, headers and a streaming body", async () => {
    const reply = await sendToCdr(
      { method: "GET", url: new URL(`${base}/ok`), headers: {} },
      LIMITS,
    );
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("application/json");
    reply.body.resume();
  });

  it("fails with connect-timeout when no connection opens in time", async () => {
    const error = await failure(
      sendToCdr({ method: "GET", url: new URL(`${base}/ok`), headers: {} }, LIMITS, neverConnects),
    );
    expect(error).toBeInstanceOf(CdrTransportError);
    expect(error).toMatchObject({ kind: "connect-timeout", limitMs: 50 });
  });

  it("fails with request-timeout when no answer comes in time", async () => {
    const error = await failure(
      sendToCdr({ method: "GET", url: new URL(`${base}/slow`), headers: {} }, LIMITS),
    );
    expect(error).toMatchObject({ kind: "request-timeout", limitMs: 200 });
  });

  it("destroys a body that stalls past the request timeout", async () => {
    const reply = await sendToCdr(
      { method: "GET", url: new URL(`${base}/stall`), headers: {} },
      LIMITS,
    );
    const read = async () => {
      for await (const _ of reply.body) {
        // reads until the stream fails
      }
    };
    await expect(read()).rejects.toMatchObject({ kind: "request-timeout" });
  });

  it("fails with unreachable when the connection is refused", async () => {
    const error = await failure(
      sendToCdr({ method: "GET", url: new URL("http://127.0.0.1:1/x"), headers: {} }, LIMITS),
    );
    expect(error).toMatchObject({ kind: "unreachable" });
  });

  it("rejects with the signal's reason when aborted", async () => {
    const controller = new AbortController();
    const pending = sendToCdr(
      { method: "GET", url: new URL(`${base}/slow`), headers: {}, signal: controller.signal },
      LIMITS,
    );
    const reason = new DOMException("stop", "TimeoutError");
    controller.abort(reason);
    expect(await failure(pending)).toBe(reason);
  });
});

describe("transportFetch for the picker's CDR client", () => {
  const config = { credential: null, requestTimeoutMs: 200 };

  it("returns the answer as a Response", async () => {
    const response = await transportFetch(LIMITS)(`${base}/ok`, { method: "GET" });
    expect(await response.json()).toEqual({ ok: true });
    const empty = await transportFetch(LIMITS)(`${base}/empty`, { method: "POST", body: "{}" });
    expect(empty.status).toBe(204);
  });

  it("gives the client a timeout problem that names the connect timeout", async () => {
    const client = createCdrClient(
      { ...config, baseUrl: base },
      transportFetch(LIMITS, neverConnects),
    );
    const error = await failure(client.get(["ehr"]));
    expect(error).toBeInstanceOf(CdrError);
    expect(error).toMatchObject({ kind: "timeout" });
    expect(error instanceof CdrError && error.message).toContain("did not accept a connection");
  });

  it("gives the client a timeout problem for a body that stalls", async () => {
    const client = createCdrClient(
      { ...config, baseUrl: base, requestTimeoutMs: 150 },
      transportFetch({ connectTimeoutMs: 1000, requestTimeoutMs: 5000 }),
    );
    const error = await failure(client.get(["stall"]));
    expect(error).toMatchObject({ kind: "timeout" });
  });
});
