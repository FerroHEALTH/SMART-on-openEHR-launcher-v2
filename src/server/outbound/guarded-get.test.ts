// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LocalServer, startLocalServer } from "../../../tests/fixtures/local-server";
import { guardedGet, type OutboundPolicy, type Resolver } from "./guarded-get";

const POLICY: OutboundPolicy = {
  timeoutMs: 2000,
  maxBytes: 1024,
  ownHosts: ["launch.ferrohealth.eu"],
  allowLoopbackHttp: false,
};

const TEST_POLICY: OutboundPolicy = { ...POLICY, timeoutMs: 300, allowLoopbackHttp: true };

const resolvingTo =
  (...addresses: string[]): Resolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const neverResolve: Resolver = async () => {
  throw new Error("the test resolver must not be called");
};

describe("guardedGet refuses a URL before any lookup", () => {
  it.each([
    ["not a URL", "jwks.json", "not an absolute URL"],
    ["http", "http://app.example.test/jwks.json", "use https"],
    ["user info", "https://user:pw@app.example.test/jwks.json", "user info"],
    ["a fragment", "https://app.example.test/jwks.json#k", "fragment"],
    ["another port", "https://app.example.test:8443/jwks.json", "port 8443"],
    ["an IPv4 literal", "https://169.254.169.254/latest", "IP address"],
    ["an IPv6 literal", "https://[::1]/jwks.json", "IP address"],
    ["localhost", "https://localhost/jwks.json", "single-label"],
    ["a .internal name", "https://keys.internal/jwks.json", "local name"],
    ["the launcher itself", "https://launch.ferrohealth.eu/.well-known/jwks.json", "launcher"],
    ["loopback http when tests are not allowed", "http://127.0.0.1:1/jwks.json", "use https"],
  ])("refuses %s", async (_, url, why) => {
    const outcome = await guardedGet(url, "application/json", POLICY, neverResolve);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "url" } });
    expect(outcome.ok ? "" : outcome.error.description).toContain(why);
  });
});

describe("guardedGet checks every resolved address inside the socket's lookup", () => {
  it.each([
    ["a private address", ["10.0.0.5"]],
    ["loopback", ["127.0.0.1"]],
    ["the cloud metadata address", ["169.254.169.254"]],
    ["IPv6 loopback", ["::1"]],
    ["an IPv4-mapped loopback", ["::ffff:127.0.0.1"]],
    ["a unique local IPv6 address", ["fd00::1"]],
    ["one private among public addresses", ["93.184.215.14", "192.168.0.10"]],
    ["no address", []],
  ])("refuses a host that resolves to %s", async (_, addresses) => {
    const outcome = await guardedGet(
      "https://app.example.test/jwks.json",
      "application/json",
      POLICY,
      resolvingTo(...addresses),
    );
    expect(outcome).toMatchObject({ ok: false, error: { kind: "address" } });
  });

  it("refuses a host that does not resolve", async () => {
    const failing: Resolver = async () => {
      throw new Error("ENOTFOUND");
    };
    const outcome = await guardedGet(
      "https://app.example.test/jwks.json",
      "application/json",
      POLICY,
      failing,
    );
    expect(outcome).toMatchObject({
      ok: false,
      error: { kind: "address", description: "the host app.example.test does not resolve" },
    });
  });
});

describe("guardedGet over a loopback test server", () => {
  let server: LocalServer;
  let accepted = "";

  beforeAll(async () => {
    server = await startLocalServer((request, response) => {
      accepted = request.headers.accept ?? "";
      switch (request.url) {
        case "/ok":
          response.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "max-age=60",
          });
          response.end('{"keys":[]}');
          return;
        case "/redirect":
          response.writeHead(302, { Location: "http://169.254.169.254/" });
          response.end();
          return;
        case "/large":
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end("x".repeat(4096));
          return;
        case "/slow":
          response.writeHead(200, { "Content-Type": "application/json" });
          response.write("{");
          return;
        default:
          response.writeHead(404);
          response.end();
      }
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it("returns the status, the headers the caller reads, the body, and sends Accept", async () => {
    const outcome = await guardedGet(
      `${server.base}/ok`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({
      ok: true,
      value: { status: 200, contentType: "application/json", cacheControl: "max-age=60" },
    });
    expect(outcome.ok ? new TextDecoder().decode(outcome.value.body) : "").toBe('{"keys":[]}');
    expect(accepted).toBe("application/json");
  });

  it("returns a 404 for the caller to judge", async () => {
    const outcome = await guardedGet(
      `${server.base}/missing`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({ ok: true, value: { status: 404 } });
  });

  it("never follows a redirect (OWASP SSRF Prevention Cheat Sheet)", async () => {
    const outcome = await guardedGet(
      `${server.base}/redirect`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({ ok: false, error: { kind: "redirect" } });
  });

  it("refuses a body over the size cap", async () => {
    const outcome = await guardedGet(
      `${server.base}/large`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({ ok: false, error: { kind: "too-large" } });
  });

  it("gives up on an answer that does not complete in time", async () => {
    const outcome = await guardedGet(
      `${server.base}/slow`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({ ok: false, error: { kind: "timeout" } });
  });

  it("reports a refused connection as a network failure", async () => {
    const closed = await startLocalServer(() => undefined);
    await closed.close();
    const outcome = await guardedGet(
      `${closed.base}/ok`,
      "application/json",
      TEST_POLICY,
      neverResolve,
    );
    expect(outcome).toMatchObject({ ok: false, error: { kind: "network" } });
  });
});
