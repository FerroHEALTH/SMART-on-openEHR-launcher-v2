// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type HttpsStub,
  STUB_HOST,
  startHttpsStub,
  testTlsIdentity,
} from "../../../tests/fixtures/https-stub";
import { ip, stubNetwork } from "../../../tests/fixtures/remote-cdr";
import { CdrTransportError, sendToCdr } from "../cdr/transport";
import {
  createRemoteAgent,
  createSocketBudget,
  MAX_CONNECTIONS_TOTAL,
  REMOTE_LIMITS,
} from "./network";

const identity = testTlsIdentity();
const held: ServerResponse[] = [];
let stub: HttpsStub;

beforeAll(async () => {
  stub = await startHttpsStub(identity, (_request, response) => {
    held.push(response);
  });
});
afterAll(() => stub.close());

function release(): void {
  for (const response of held.splice(0)) response.end("{}");
}

describe("the total cap on remote CDR connections (SSRF R15, S3)", () => {
  it("caps the agent's sockets at MAX_CONNECTIONS_TOTAL by default", () => {
    const agent = createRemoteAgent(stubNetwork(identity.cert));
    expect(agent.maxTotalSockets).toBe(MAX_CONNECTIONS_TOTAL);
    agent.destroy();
  });

  it("refuses an exchange past the total cap at once, and takes one again after a close", async () => {
    const agent = createRemoteAgent(stubNetwork(identity.cert), 2);
    const send = () =>
      sendToCdr(
        { method: "GET", url: new URL(`${stub.baseUrl}/ehr`), headers: {} },
        { ...REMOTE_LIMITS, agent },
      );
    const open = [send(), send()];
    const refused = await send().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(CdrTransportError);
    expect(refused).toMatchObject({ kind: "busy" });
    await expect.poll(() => held.length).toBe(2);
    release();
    await Promise.all(
      (await Promise.all(open)).map(
        (reply) =>
          new Promise((resolve) => {
            reply.body.once("close", resolve);
            reply.body.resume();
          }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const again = send();
    await expect.poll(() => held.length).toBe(1);
    release();
    const reply = await again;
    reply.body.resume();
    expect(reply.status).toBe(200);
    agent.destroy();
  });

  it("refuses an exchange the budget refuses before it connects, and releases a place on close (#171)", async () => {
    const agent = createRemoteAgent(stubNetwork(identity.cert));
    const budget = createSocketBudget(1, 16);
    const before = stub.seen.length;
    const send = (client: string) =>
      sendToCdr(
        { method: "GET", url: new URL(`${stub.baseUrl}/ehr`), headers: {} },
        { ...REMOTE_LIMITS, agent, admit: () => budget.admit(ip(client), STUB_HOST) },
      );
    const first = send("198.51.100.1");
    const refused = await send("198.51.100.1").then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ kind: "busy" });
    const other = send("203.0.113.2");
    await expect.poll(() => held.length).toBe(2);
    expect(stub.seen.length).toBe(before + 2);
    release();
    await Promise.all(
      (await Promise.all([first, other])).map(
        (reply) =>
          new Promise((resolve) => {
            reply.body.once("close", resolve);
            reply.body.resume();
          }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(typeof budget.admit(ip("198.51.100.1"), STUB_HOST)).toBe("function");
    agent.destroy();
  });
});
