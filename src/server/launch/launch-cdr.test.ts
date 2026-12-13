// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { directStandaloneInput } from "../../../tests/fixtures/authorize";
import { testOrigin } from "../../../tests/fixtures/origin";
import { checkedCdr, remoteKeys, remoteUrl } from "../../../tests/fixtures/remote-cdr";
import { parseLaunchOptions } from "../../lib/launch/options";
import { fixedClock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { encodeOptionsCode } from "./codec";
import { describeLaunchCdr, type LaunchCdrContext } from "./launch-cdr";

const ORIGIN = "https://launch.example.test";
const clock = fixedClock(1_797_000_000);
let keys: { sealing: SealingKeys; credential: SealingKeys };
let context: LaunchCdrContext;
let descriptor: string;

beforeAll(async () => {
  keys = await remoteKeys();
  context = { origin: testOrigin(ORIGIN), sealing: keys.sealing, clock, mode: "session" };
  descriptor = (
    await checkedCdr(keys, remoteUrl("https://cdr.example.org/v1"), { kind: "none" }, clock)
  ).descriptor;
});

async function simIss(cdr: Record<string, unknown>): Promise<string> {
  const options = parseLaunchOptions({ ...directStandaloneInput(), cdr });
  if (!options.ok) throw new Error(JSON.stringify(options.error));
  const code = await encodeOptionsCode(keys.sealing, options.value, clock);
  if (!code.ok) throw new Error(code.error.description);
  return `${ORIGIN}/sim/${code.value}`;
}

describe("describeLaunchCdr (docs/architecture.md section 3.12)", () => {
  it("names the configured CDR for the plain issuer and a token that names none", async () => {
    expect(await describeLaunchCdr({ iss: ORIGIN }, context)).toEqual({ kind: "configured" });
  });

  it("names the CDR an EHR launch's token names under the plain issuer, by its host", async () => {
    expect(
      await describeLaunchCdr({ iss: ORIGIN, cdrChoice: { auth: "none", descriptor } }, context),
    ).toEqual({ kind: "remote", host: "cdr.example.org" });
  });

  it("names the configured CDR of a /sim/{code} issuer whose options name it", async () => {
    const iss = await simIss({ kind: "configured" });
    expect(await describeLaunchCdr({ iss }, context)).toEqual({ kind: "configured" });
  });

  it("names the CDR a /sim/{code} issuer names, by its host", async () => {
    const iss = await simIss({ kind: "remote", auth: "none", descriptor });
    expect(await describeLaunchCdr({ iss }, context)).toEqual({
      kind: "remote",
      host: "cdr.example.org",
    });
  });

  it("says why for an iss of another server, never a guess", async () => {
    expect(await describeLaunchCdr({ iss: "https://other.example.test" }, context)).toEqual({
      kind: "unknown",
      reason: "the iss is not an issuer of this launcher",
    });
  });

  it("says why for an altered /sim/{code} issuer", async () => {
    const result = await describeLaunchCdr({ iss: `${ORIGIN}/sim/not-a-code` }, context);
    expect(result.kind).toBe("unknown");
  });

  it("says why when the launcher offers no CDR of your own (REMOTE_CDR_MODE off)", async () => {
    const result = await describeLaunchCdr(
      { iss: ORIGIN, cdrChoice: { auth: "none", descriptor } },
      { ...context, mode: "off" },
    );
    expect(result).toMatchObject({ kind: "unknown", reason: expect.stringContaining("off") });
  });
});
