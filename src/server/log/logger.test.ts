// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { captureStderr } from "../../../tests/fixtures/log-capture";
import { clientIdSchema } from "../../lib/launch/ids";
import { fixedClock } from "../clock";
import {
  cdrHostOf,
  createLogger,
  errorNameOf,
  type LogEvent,
  newRequestId,
  serverLog,
} from "./logger";

afterEach(() => {
  vi.restoreAllMocks();
});

const T0 = 1_800_000_000;
const CLIENT = clientIdSchema.parse("my-app");

function render(event: LogEvent): Record<string, unknown>[] {
  const lines: string[] = [];
  createLogger((line) => lines.push(line), fixedClock(T0)).log(event);
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain("\n");
  return lines.map((line): Record<string, unknown> => JSON.parse(line));
}

describe("createLogger", () => {
  it("writes one JSON line with the clock's time, the event's level and message, and its fields", () => {
    const requestId = newRequestId();
    expect(
      render({
        event: "proxy.relay-failed",
        requestId,
        clientId: CLIENT,
        endpoint: "ehr-record",
        status: 504,
      }),
    ).toEqual([
      {
        time: T0,
        level: "error",
        msg: "the proxy could not relay the request to the CDR",
        event: "proxy.relay-failed",
        requestId,
        clientId: "my-app",
        endpoint: "ehr-record",
        status: 504,
      },
    ]);
  });

  it.each([
    [
      {
        event: "pickers.read-failed",
        requestId: newRequestId(),
        read: "ehr-list",
        problem: "timeout",
      },
      "warn",
    ],
    [{ event: "remote-cdr.test-network" }, "warn"],
    [{ event: "startup.check-failed", error: errorNameOf(new TypeError("x")) }, "error"],
    [
      { event: "proxy.token-refused", requestId: newRequestId(), status: 401, reason: "no-token" },
      "info",
    ],
    [
      {
        event: "token.client-auth-failed",
        requestId: newRequestId(),
        method: "unreadable",
        status: 400,
        reason: "invalid_client",
      },
      "info",
    ],
    [
      {
        event: "server.unexpected-error",
        requestId: newRequestId(),
        error: errorNameOf(new Error("x")),
        status: 500,
      },
      "error",
    ],
  ] satisfies [LogEvent, string][])("logs %o at %s", (event, level) => {
    expect(render(event)).toMatchObject([{ level, event: event.event }]);
  });

  it.each([
    ["options-failed", "the CDR did not answer OPTIONS /"],
    ["no-version", "the CDR answered OPTIONS / without restapi_specs_version"],
    ["unsupported-version", "the CDR reports a release outside 1.0.2, 1.0.3, 1.1.0"],
  ] as const)("names why discovery leaves version out (%s)", (reason, cause) => {
    const event: LogEvent =
      reason === "options-failed"
        ? { event: "cdr.version-unknown", reason, problem: "unreachable" }
        : { event: "cdr.version-unknown", reason };
    expect(render(event)).toMatchObject([
      {
        level: "warn",
        msg: `${cause}; discovery leaves version out; set CDR_ITS_REST_VERSION to name the release`,
      },
    ]);
  });

  it.each([
    [["CDR_BASE_URL is required"], "1 configuration problem;"],
    [["CDR_BASE_URL is required", "LAUNCHER_ORIGIN is required"], "2 configuration problems;"],
  ])("counts the startup problems and names the local fix (%j)", (problems, count) => {
    const [line] = render({ event: "startup.refused", problems, runtime: "local" });
    expect(line?.["msg"]).toBe(
      `the launcher cannot start: ${count} fix: run \`pnpm configure\` to write .env, or change the variable in .env or the environment`,
    );
    expect(line?.["problems"]).toEqual(problems);
    expect(line?.["runtime"]).toBe("local");
  });

  it("names the container's environment and secret files as the fix in the image, never pnpm or .env", () => {
    const [line] = render({
      event: "startup.refused",
      problems: ["CDR_BASE_URL is required"],
      runtime: "image",
    });
    expect(line?.["msg"]).toBe(
      "the launcher cannot start: 1 configuration problem; fix: set the variable in the container's environment, or put a secret in the file its _FILE variable names (a compose secret), then restart the container",
    );
    expect(line?.["msg"]).not.toContain("pnpm");
    expect(line?.["msg"]).not.toContain(".env");
  });

  it("escapes a line break in a value, so no value forges a second line", () => {
    const [line] = render({
      event: "startup.refused",
      problems: ['x\n{"event":"forged"}'],
      runtime: "local",
    });
    expect(line?.["problems"]).toEqual(['x\n{"event":"forged"}']);
  });

  it("refuses a field outside the event's closed set at compile time", () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line), fixedClock(T0));
    logger.log({
      event: "remote-cdr.test-network",
      // @ts-expect-error a token is no field of any log event
      token: "eyJhbGciOi.secret.token",
    });
    logger.log({
      event: "pickers.read-failed",
      requestId: newRequestId(),
      read: "ehr-list",
      // @ts-expect-error a problem is a kind from a closed union, never a CDR body
      problem: "the CDR answered {secret body}",
    });
    logger.log({
      event: "proxy.relay-failed",
      // @ts-expect-error a request id is made only by newRequestId
      requestId: "chosen-by-the-caller",
      // @ts-expect-error a client id is made only by clientIdSchema
      clientId: "my-app",
      endpoint: "ehr-record",
      status: 502,
    });
    expect(lines).toHaveLength(3);
  });
});

describe("serverLog", () => {
  it("writes each event to standard error, one line each", () => {
    const stderr = captureStderr();
    serverLog.log({ event: "remote-cdr.test-network" });
    serverLog.log({ event: "remote-cdr.test-network" });
    expect(stderr.text().split("\n")).toHaveLength(3);
    expect(stderr.lines()).toMatchObject([
      { level: "warn", event: "remote-cdr.test-network", time: expect.any(Number) },
      { level: "warn", event: "remote-cdr.test-network" },
    ]);
  });
});

describe("cdrHostOf", () => {
  it.each([
    ["https://cdr.example.org/rest/openehr/v1", "cdr.example.org"],
    ["https://cdr.example.org:8443/rest/openehr/v1", "cdr.example.org:8443"],
    ["https://user:pass-Zz1@cdr.example.org/rest?x=1#y", "cdr.example.org"],
  ])("keeps only the host of %s", (url, host) => {
    expect(cdrHostOf(url)).toBe(host);
  });
});

describe("newRequestId", () => {
  it("returns a fresh version 4 UUID each time", () => {
    const [a, b] = [newRequestId(), newRequestId()];
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe("errorNameOf", () => {
  it.each([
    ["a TypeError", new TypeError("leaked-value"), "TypeError"],
    [
      "an error named with a line break",
      Object.assign(new Error("x"), { name: "Bad\nName" }),
      "an unknown error",
    ],
    ["a value that is not an error", "leaked-value", "an unknown error"],
  ])("names %s by its name alone", (_, error, name) => {
    expect(errorNameOf(error)).toBe(name);
  });
});
