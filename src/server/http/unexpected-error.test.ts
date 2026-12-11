// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { notFound } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureStderr } from "../../../tests/fixtures/log-capture";
import { answerUnexpected, UNEXPECTED_ERROR_BODY } from "./unexpected-error";

afterEach(() => {
  vi.restoreAllMocks();
});

const SECRET = "secret-in-a-message-Vb42";

/** A server route handler that fails with a secret in its message, as a careless rethrow might. */
function throwingRoute(): Promise<Response> {
  return Promise.reject(new TypeError(`could not read ${SECRET}`));
}

describe("answerUnexpected (ASVS 5.0 16.5.1)", () => {
  it("answers a throwing route with a plain 500 that names no message or stack", async () => {
    const stderr = captureStderr();
    const response = await answerUnexpected(throwingRoute, new AbortController().signal);
    expect(response).toBeInstanceOf(Response);
    if (!(response instanceof Response)) return;
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).toBe(UNEXPECTED_ERROR_BODY);
    expect(body).not.toContain(SECRET);
    expect(stderr.lines()).toEqual([
      {
        time: expect.any(Number),
        level: "error",
        msg: "the request failed with an unexpected error; the server answered 500",
        event: "server.unexpected-error",
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        error: "TypeError",
        status: 500,
      },
    ]);
    expect(stderr.text()).not.toContain(SECRET);
    expect(stderr.text()).not.toMatch(/\bat \S+:\d+/);
  });

  it("answers a thrown value that is no error the same way, named as unknown", async () => {
    const stderr = captureStderr();
    const response = await answerUnexpected(() => {
      throw SECRET;
    }, new AbortController().signal);
    expect(response).toMatchObject({ status: 500 });
    expect(stderr.lines()).toMatchObject([{ error: "an unknown error" }]);
    expect(stderr.text()).not.toContain(SECRET);
  });

  it("passes on what the route answers, and logs nothing", async () => {
    const stderr = captureStderr();
    const answer = new Response("ok");
    expect(
      await answerUnexpected(() => Promise.resolve(answer), new AbortController().signal),
    ).toBe(answer);
    expect(stderr.text()).toBe("");
  });

  it.each([
    ["a thrown Response", () => new Response(null, { status: 302 })],
    ["notFound()", () => notFound()],
  ])("passes on %s, the framework's own signal", async (_, make) => {
    const stderr = captureStderr();
    const thrown = make();
    await expect(
      answerUnexpected(() => Promise.reject(thrown), new AbortController().signal),
    ).rejects.toBe(thrown);
    expect(stderr.text()).toBe("");
  });

  it("passes on an error once the client has gone, which Start disposes of", async () => {
    const stderr = captureStderr();
    const controller = new AbortController();
    controller.abort();
    await expect(answerUnexpected(throwingRoute, controller.signal)).rejects.toThrow(TypeError);
    expect(stderr.text()).toBe("");
  });
});
