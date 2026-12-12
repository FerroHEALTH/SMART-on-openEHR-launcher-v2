// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { csrfSymbol } from "@tanstack/react-start";
import { afterEach, describe, expect, it, vi } from "vitest";
import { robotsTagMiddleware } from "../../src/server/http/robots-tag";
import { UNKNOWN_SERVER_FN_BODY } from "../../src/server/http/unknown-server-fn";
import { startInstance } from "../../src/start";
import { captureStderr } from "../fixtures/log-capture";

afterEach(() => {
  vi.restoreAllMocks();
});

type ServerStep = (context: {
  readonly request: Request;
  readonly pathname?: string;
  readonly handlerType?: "serverFn" | "router";
  readonly next: () => unknown;
}) => Promise<unknown>;

function isServerStep(value: unknown): value is ServerStep {
  return typeof value === "function";
}

describe("the Start instance", () => {
  it("runs the unexpected-error middleware first, then the robots tag, then the CSRF check", async () => {
    const options = await startInstance.getOptions();
    expect(options.requestMiddleware).toEqual([
      expect.anything(),
      robotsTagMiddleware,
      expect.anything(),
    ]);
  });

  it("puts TanStack Start's CSRF middleware last, in front of the server function handlers", async () => {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware ?? [];
    expect(middleware.map((step) => csrfSymbol in step)).toEqual([false, false, true]);
  });

  it("answers a route that throws a secret with the plain 500 of its first request middleware", async () => {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware ?? [];
    expect(middleware).toHaveLength(3);
    const server: unknown = Reflect.get(Reflect.get(middleware[0] ?? {}, "options"), "server");
    if (!isServerStep(server)) throw new Error("the request middleware has no server step");
    const stderr = captureStderr();
    const answer = await server({
      request: new Request("https://launch.example.test/boom"),
      next: () => {
        throw new Error("route failed with secret-route-Tq9");
      },
    });
    expect(answer).toBeInstanceOf(Response);
    if (!(answer instanceof Response)) return;
    expect(answer.status).toBe(500);
    expect(await answer.text()).not.toContain("secret-route-Tq9");
    expect(stderr.lines()).toMatchObject([{ event: "server.unexpected-error", error: "Error" }]);
    expect(stderr.text()).not.toContain("secret-route-Tq9");
  });

  it("answers a call to an unknown server function id with a plain 404 and no log line (RFC 9110 §15.5.5)", async () => {
    const options = await startInstance.getOptions();
    const server: unknown = Reflect.get(
      Reflect.get(options.requestMiddleware?.[0] ?? {}, "options"),
      "server",
    );
    if (!isServerStep(server)) throw new Error("the request middleware has no server step");
    const stderr = captureStderr();
    const answer = await server({
      request: new Request("https://launch.example.test/_serverFn/not-a-server-function", {
        method: "POST",
      }),
      pathname: "/_serverFn/not-a-server-function",
      handlerType: "serverFn",
      next: () => {
        throw new Error("Server function info not found for not-a-server-function");
      },
    });
    expect(answer).toBeInstanceOf(Response);
    if (!(answer instanceof Response)) return;
    expect(answer.status).toBe(404);
    expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await answer.text()).toBe(UNKNOWN_SERVER_FN_BODY);
    expect(stderr.lines()).toEqual([]);
  });
});
