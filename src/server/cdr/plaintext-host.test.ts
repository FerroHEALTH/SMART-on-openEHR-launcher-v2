// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CdrError, createCdrClient } from "./client";
import { type CdrConfig, loadCdrConfig } from "./config";
import { transportFetch } from "./fetch";
import { CdrTransportError, sendToCdr } from "./transport";
import { isPrivateAddress, type ResolvedAddress } from "./trust";

const PASSWORD = "s3cret-cdr-password";
let server: Server;
let port: number;
let connections = 0;
let authorizations: (string | undefined)[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    authorizations.push(request.headers.authorization);
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"restapi_specs_version":"1.1.0"}');
  });
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

beforeEach(() => {
  connections = 0;
  authorizations = [];
});

const v4 = (address: string): ResolvedAddress => ({ address, family: 4 });
const resolved: string[] = [];

function configFor(addresses: readonly ResolvedAddress[]): Promise<CdrConfig> {
  return loadCdrConfig(
    {
      CDR_BASE_URL: `http://cdr:${port}/rest/openehr/v1`,
      CDR_AUTH: "basic",
      CDR_USERNAME: "launcher",
      CDR_PASSWORD: PASSWORD,
    },
    () => Promise.reject(new Error("no file")),
    (hostname) => {
      resolved.push(hostname);
      return Promise.resolve(addresses);
    },
  );
}

const REFUSAL =
  "the CDR host cdr resolves to an address outside the loopback and private ranges; with CDR_AUTH=basic over http the launcher reaches a single-label host only at a loopback or private address (RFC 7617 section 4)";

async function options(config: CdrConfig): Promise<unknown> {
  const url = new URL(`${config.baseUrl}/`);
  const headers = { authorization: config.credential?.header() ?? "" };
  return sendToCdr({ method: "OPTIONS", url, headers }, config).then(
    (reply) => {
      reply.body.resume();
      return reply.status;
    },
    (thrown: unknown) => thrown,
  );
}

describe("a single-label http host with a Basic login (RFC 7617 §4; #150)", () => {
  it("sends the credential to it at a private address", async () => {
    expect(await options(await configFor([v4("127.0.0.1")]))).toBe(200);
    expect(resolved).toContain("cdr");
    expect(authorizations).toEqual([expect.stringMatching(/^Basic /)]);
  });

  it("refuses an address a search domain could give it (203.0.113.5) before a byte is sent", async () => {
    const error = await options(await configFor([v4("203.0.113.5")]));
    expect(error).toBeInstanceOf(CdrTransportError);
    expect(error).toMatchObject({ kind: "refused-address", message: REFUSAL });
    expect(connections).toBe(0);
    expect(authorizations).toEqual([]);
  });

  it("refuses the host when any of its addresses is public, so a private one is never reached", async () => {
    const error = await options(await configFor([v4("127.0.0.1"), v4("203.0.113.5")]));
    expect(error).toMatchObject({ kind: "refused-address", message: REFUSAL });
    expect(connections).toBe(0);
    expect(authorizations).toEqual([]);
  });

  it("names the host and the rule to the pickers", async () => {
    const config = await configFor([v4("203.0.113.5")]);
    const error = await createCdrClient(config, transportFetch(config))
      .options()
      .then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
    expect(error).toBeInstanceOf(CdrError);
    expect(error).toMatchObject({
      kind: "unreachable",
      message: `The configured CDR cannot be reached (OPTIONS /): ${REFUSAL}.`,
    });
    expect(connections).toBe(0);
  });

  it("leaves localhost to Node's own lookup", async () => {
    const config = await loadCdrConfig(
      {
        CDR_BASE_URL: `http://localhost:${port}/rest/openehr/v1`,
        CDR_AUTH: "basic",
        CDR_USERNAME: "launcher",
        CDR_PASSWORD: PASSWORD,
      },
      () => Promise.reject(new Error("no file")),
    );
    expect(config.agent).toBeUndefined();
  });
});

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "::1",
    "fd00::1",
    "::ffff:10.0.0.1",
  ])("takes %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each([
    "203.0.113.5",
    "172.32.0.1",
    "169.254.1.1",
    "100.64.0.1",
    "8.8.8.8",
    "2001:db8::1",
    "fe80::1",
    "::ffff:203.0.113.5",
    "cdr",
  ])("refuses %s", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});
