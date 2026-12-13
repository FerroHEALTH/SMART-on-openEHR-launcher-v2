// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { captureStderr, memoryLogger } from "../../../tests/fixtures/log-capture";
import { testOrigin } from "../../../tests/fixtures/origin";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { type Clock, toNumericDate } from "../clock";
import { ALL_FEATURES } from "../discovery/features";
import { serveDiscovery } from "../discovery/handler";
import { importSealingKey } from "../keys/sealing-key";
import { type CdrAnswer, type CdrClient, CdrError } from "./client";
import { loadCdrConfig } from "./config";
import {
  configuredVersionSource,
  itsRestVersionSource,
  VERSION_RETRY_SECONDS,
  VERSION_TIMEOUT_MS,
} from "./version";

const client = (...answers: (CdrAnswer | Error)[]) => {
  const options = vi.fn(() => {
    const next = answers.shift() ?? new Error("no answer left");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const cdr: CdrClient = {
    name: "the configured CDR",
    get: () => Promise.reject(new Error("not called")),
    queryAql: () => Promise.reject(new Error("not called")),
    options,
  };
  return { cdr, options };
};
const json = (body: unknown): CdrAnswer => ({ kind: "json", body });
const T0 = 1_800_000_000;

afterEach(() => {
  vi.restoreAllMocks();
});

/** A clock the test moves by hand. */
function movingClock(): Clock & { at: number } {
  const clock = { at: T0, now: () => toNumericDate(clock.at) };
  return clock;
}

describe("itsRestVersionSource", () => {
  it("names CDR_ITS_REST_VERSION and never asks the CDR", async () => {
    const { cdr, options } = client();
    const source = itsRestVersionSource({ itsRestVersion: "1.0.2" }, cdr, movingClock());
    expect(await source()).toBe("1.0.2");
    expect(options).not.toHaveBeenCalled();
  });

  it("reads restapi_specs_version from OPTIONS / once (ITS-REST System API)", async () => {
    const { cdr, options } = client(json({ restapi_specs_version: "1.0.3" }));
    const source = itsRestVersionSource({}, cdr, movingClock());
    expect(await Promise.all([source(), source()])).toEqual(["1.0.3", "1.0.3"]);
    expect(await source()).toBe("1.0.3");
    expect(options).toHaveBeenCalledTimes(1);
  });

  it(`asks no more within ${VERSION_RETRY_SECONDS} s of a failure, and again at that boundary`, async () => {
    const log = memoryLogger();
    const clock = movingClock();
    const { cdr, options } = client(
      new CdrError("unreachable", "the connection failed"),
      json({ restapi_specs_version: "1.1.0" }),
    );
    const source = itsRestVersionSource({}, cdr, clock, log);
    expect(await source()).toBeUndefined();
    expect(log.events).toEqual([
      { event: "cdr.version-unknown", reason: "options-failed", problem: "unreachable" },
    ]);
    clock.at = T0 + VERSION_RETRY_SECONDS - 1;
    expect(await source()).toBeUndefined();
    expect(options).toHaveBeenCalledTimes(1);
    clock.at = T0 + VERSION_RETRY_SECONDS;
    expect(await source()).toBe("1.1.0");
    expect(options).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no restapi_specs_version", json({ solution: "x" })],
    ["no content", { kind: "no-content" } as const],
  ])("leaves the release unknown for an answer with %s, and holds that", async (_, answer) => {
    const log = memoryLogger();
    const { cdr, options } = client(answer);
    const source = itsRestVersionSource({}, cdr, movingClock(), log);
    expect(await source()).toBeUndefined();
    expect(await source()).toBeUndefined();
    expect(options).toHaveBeenCalledTimes(1);
    expect(log.events).toEqual([{ event: "cdr.version-unknown", reason: "no-version" }]);
  });

  it("leaves the release unknown when the CDR reports one the launcher does not support", async () => {
    const log = memoryLogger();
    const { cdr, options } = client(json({ restapi_specs_version: "2.0.0" }));
    const source = itsRestVersionSource({}, cdr, movingClock(), log);
    expect(await source()).toBeUndefined();
    expect(await source()).toBeUndefined();
    expect(options).toHaveBeenCalledTimes(1);
    expect(log.events).toEqual([{ event: "cdr.version-unknown", reason: "unsupported-version" }]);
  });

  it("passes on an error that is no CdrError, and asks again next time", async () => {
    const { cdr, options } = client(new TypeError("bug"), json({ restapi_specs_version: "1.1.0" }));
    const source = itsRestVersionSource({}, cdr, movingClock());
    await expect(source()).rejects.toThrow(TypeError);
    expect(await source()).toBe("1.1.0");
    expect(options).toHaveBeenCalledTimes(2);
  });
});

describe("configuredVersionSource against a CDR that hangs", () => {
  let server: Server;
  let base: string;
  let asked = 0;

  beforeAll(async () => {
    server = createServer(() => {
      asked += 1;
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rest/openehr/v1`;
  });

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  it(`lets discovery answer within ${VERSION_TIMEOUT_MS} ms, without version, and asks once`, async () => {
    const config = await loadCdrConfig({ CDR_BASE_URL: base, CDR_AUTH: "none" }, () =>
      Promise.reject(new Error("no file")),
    );
    const clock = movingClock();
    const context = {
      origin: testOrigin("https://launch.example.org"),
      sealing: { current: await importSealingKey(testSealText(), "current") },
      clock,
      features: ALL_FEATURES,
      configuredCdrVersion: configuredVersionSource(config, clock),
    };
    const stderr = captureStderr();
    const started = Date.now();
    const response = await serveDiscovery("smart-configuration", { kind: "plain" }, context);
    expect(Date.now() - started).toBeLessThan(VERSION_TIMEOUT_MS + 1_000);
    expect(response.status).toBe(200);
    const body: { services: Record<string, object> } = await response.json();
    expect(body.services["org.openehr.rest"]).not.toHaveProperty("version");

    const again = Date.now();
    await serveDiscovery("smart-configuration", { kind: "plain" }, context);
    expect(Date.now() - again).toBeLessThan(500);
    expect(asked).toBe(1);
    expect(stderr.lines()).toMatchObject([
      { level: "warn", event: "cdr.version-unknown", reason: "options-failed", problem: "timeout" },
    ]);
  }, 10_000);
});
