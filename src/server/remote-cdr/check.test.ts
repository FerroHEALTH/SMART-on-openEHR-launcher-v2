// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { RequestListener } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  conformingCdr,
  type HttpsStub,
  STUB_HOST,
  startHttpsStub,
  type TlsIdentity,
  testTlsIdentity,
} from "../../../tests/fixtures/https-stub";
import { remoteUrl, stubNetwork } from "../../../tests/fixtures/remote-cdr";
import { CdrCredential } from "../cdr/config";
import { CHECK_QUERY, runCompatibilityCheck } from "./check";
import { CHECK_MAX_BYTES, createRemoteAgent, type RemoteNetwork } from "./network";

let identity: TlsIdentity;
let stub: HttpsStub | undefined;

beforeAll(() => {
  identity = testTlsIdentity();
});
afterEach(async () => {
  await stub?.close();
  stub = undefined;
});

async function check(
  listener: RequestListener,
  options: { credential?: CdrCredential | null; network?: RemoteNetwork; path?: string } = {},
) {
  stub = await startHttpsStub(identity, listener);
  const url = remoteUrl(`https://${STUB_HOST}:${stub.port}${options.path ?? "/openehr/rest/v1"}`, [
    stub.port,
  ]);
  const agent = createRemoteAgent(options.network ?? stubNetwork(identity.cert));
  try {
    return await runCompatibilityCheck(url, options.credential ?? null, agent);
  } finally {
    agent.destroy();
  }
}

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): RequestListener {
  return (_request, response) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(JSON.stringify(body));
  };
}

const notJson: RequestListener = (_request, response) => {
  response.end("<html>");
};

function options(body: unknown): RequestListener {
  return (request, response) =>
    request.method === "OPTIONS"
      ? json(200, body)(request, response)
      : conformingCdr(request, response);
}

describe("runCompatibilityCheck (docs/architecture.md 3.12, R5)", () => {
  it("passes a conforming ITS-REST 1.1.0 CDR and reports it", async () => {
    const result = await check(conformingCdr);
    expect(result).toMatchObject({
      ok: true,
      value: { version: "1.1.0", solution: "Stub CDR", solutionVersion: "1.0.0", notes: [] },
    });
    expect(stub?.seen.map((request) => `${request.method} ${request.path}`)).toEqual([
      "OPTIONS /openehr/rest/v1/",
      "POST /openehr/rest/v1/query/aql",
    ]);
  });

  it("sends the developer's credential to the CDR it names", async () => {
    const credential = new CdrCredential("Bearer abc", "remote");
    await check(conformingCdr, { credential });
    expect(stub?.seen.map((request) => request.authorization)).toEqual([
      "Bearer abc",
      "Bearer abc",
    ]);
  });

  it("posts a population query without ehr_id (ITS-REST Query API)", async () => {
    let body = "";
    await check((request, response) => {
      if (request.method === "POST") {
        request.on("data", (chunk: Buffer) => {
          body += chunk.toString("utf8");
        });
        request.on("end", () => conformingCdr(request, response));
        return;
      }
      conformingCdr(request, response);
    });
    expect(JSON.parse(body)).toEqual(CHECK_QUERY);
  });

  it("notes the known differences of EHRbase", async () => {
    const result = await check(options({ solution: "EHRbase", restapi_specs_version: "1.0.3" }));
    expect(result).toMatchObject({ ok: true, value: { version: "1.0.3" } });
    if (result.ok) expect(result.value.notes).toHaveLength(2);
  });

  it.each([
    ["an OPTIONS answer without restapi_specs_version", options({ solution: "x" }), "options"],
    ["an OPTIONS answer that is not JSON", notJson, "options"],
    ["a 404 to OPTIONS", json(404, {}), "options"],
    ["a 401 to OPTIONS", json(401, {}), "options"],
    ["an unsupported release", options({ restapi_specs_version: "2.0.0" }), "version"],
    [
      "endpoints without /query",
      options({ restapi_specs_version: "1.1.0", endpoints: ["/ehr"] }),
      "endpoints",
    ],
  ] as const)("fails %s", async (_name, listener, step) => {
    const result = await check(listener);
    expect(result).toMatchObject({ ok: false, error: { step } });
  });

  it.each([
    ["solution", { solution: "Configured\u202ERDC", restapi_specs_version: "1.1.0" }],
    [
      "solution_version",
      { solution: "x", solution_version: "1\u0007", restapi_specs_version: "1.1.0" },
    ],
    ["vendor", { solution: "x", vendor: "Acme\u2067", restapi_specs_version: "1.1.0" }],
  ])(
    "fails an OPTIONS answer whose %s carries a control or bidi character, never quoting it",
    async (member, body) => {
      const result = await check(options(body));
      expect(result).toMatchObject({
        ok: false,
        error: {
          step: "options",
          description: `the CDR's OPTIONS answer is a malformed response: ${member} carries a control or bidirectional formatting character`,
        },
      });
      expect(JSON.stringify(result)).not.toContain("Configured");
      expect(JSON.stringify(result)).not.toContain("Acme");
    },
  );

  it("fails a Query API that answers no result set", async () => {
    const result = await check((request, response) =>
      request.method === "OPTIONS"
        ? conformingCdr(request, response)
        : json(200, { rows: "none" })(request, response),
    );
    expect(result).toMatchObject({ ok: false, error: { step: "query" } });
  });

  it("names the refused credential on the query step", async () => {
    const result = await check((request, response) =>
      request.method === "OPTIONS"
        ? conformingCdr(request, response)
        : json(403, {})(request, response),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { step: "query", description: expect.stringContaining("refused the credential") },
    });
  });

  it("refuses a redirect and names where it pointed, without following it (SSRF R11)", async () => {
    const result = await check(
      json(302, {}, { location: "http://169.254.169.254/latest/meta-data/" }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { step: "options", description: expect.stringContaining("http://169.254.169.254") },
    });
    expect(stub?.seen).toHaveLength(1);
    if (!result.ok) expect(result.error.description).toContain("(SSRF R11)");
  });

  it("refuses a redirect on the query step (SSRF R11)", async () => {
    const result = await check((request, response) =>
      request.method === "OPTIONS"
        ? conformingCdr(request, response)
        : json(307, {}, { location: "/elsewhere" })(request, response),
    );
    expect(result).toMatchObject({ ok: false, error: { step: "query" } });
  });

  it("stops reading an answer over the cap (SSRF R13)", async () => {
    const result = await check((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(`{"x":"${"a".repeat(CHECK_MAX_BYTES)}"}`);
    });
    expect(result).toMatchObject({
      ok: false,
      error: { step: "network", description: expect.stringContaining("(SSRF R13)") },
    });
  });

  it("refuses a certificate that does not chain to the trusted roots (SSRF R10)", async () => {
    const other = testTlsIdentity();
    const result = await check(conformingCdr, { network: stubNetwork(other.cert) });
    expect(result).toMatchObject({
      ok: false,
      error: { step: "network", description: expect.stringContaining("(SSRF R10)") },
    });
  });

  it("refuses a certificate for another name (SSRF R10)", async () => {
    const wrongName = testTlsIdentity("other.example.test");
    stub = await startHttpsStub(wrongName, conformingCdr);
    const agent = createRemoteAgent(stubNetwork(wrongName.cert));
    const url = remoteUrl(`https://${STUB_HOST}:${stub.port}/v1`, [stub.port]);
    const result = await runCompatibilityCheck(url, null, agent);
    agent.destroy();
    expect(result).toMatchObject({ ok: false, error: { step: "network" } });
    expect(stub.seen).toHaveLength(0);
  });

  it("never connects when the host resolves to an address it may not reach (SSRF R8)", async () => {
    const guarded: RemoteNetwork = {
      ...stubNetwork(identity.cert),
      addressAllowed: () => false,
    };
    const result = await check(conformingCdr, { network: guarded });
    expect(result).toMatchObject({
      ok: false,
      error: { step: "network", description: expect.stringContaining("(SSRF R8)") },
    });
    expect(stub?.seen).toHaveLength(0);
  });
});

describe("runCompatibilityCheck timing (SSRF R12)", () => {
  let slow: HttpsStub;
  beforeAll(async () => {
    slow = await startHttpsStub(identity ?? testTlsIdentity(), () => {
      // Never answers: the headers timeout must end the exchange.
    });
  });
  afterAll(() => slow.close());

  it("gives up on a CDR that sends no headers within the headers timeout", async () => {
    const agent = createRemoteAgent(stubNetwork(identity.cert));
    const url = remoteUrl(`https://${STUB_HOST}:${slow.port}/v1`, [slow.port]);
    const started = Date.now();
    const result = await runCompatibilityCheck(url, null, agent);
    agent.destroy();
    expect(result).toMatchObject({
      ok: false,
      error: { step: "network", description: expect.stringContaining("(SSRF R12)") },
    });
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 20_000);
});
