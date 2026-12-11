// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { startInstance } from "../../src/start";
import { captureStderr } from "../fixtures/log-capture";

afterEach(() => {
  vi.restoreAllMocks();
});

type ServerStep = (context: {
  readonly request: Request;
  readonly next: () => unknown;
}) => Promise<unknown>;

function isServerStep(value: unknown): value is ServerStep {
  return typeof value === "function";
}

describe("the Start instance", () => {
  it("answers a route that throws a secret with the plain 500 of its one request middleware", async () => {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware ?? [];
    expect(middleware).toHaveLength(1);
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
});
