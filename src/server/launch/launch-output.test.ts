// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { EHR_1, EPISODE_1, testPublicJwks } from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { type LaunchRequest, toLaunchRequest } from "../../lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "../../lib/launch/form-values";
import { fixedClock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { importSealingKey } from "../keys/sealing-key";
import { decodeLaunchValue, decodeOptionsCode } from "./codec";
import { buildLaunchOutput, type LaunchOutputContext } from "./launch-output";

const ORIGIN = "https://launch.example.test";
const clock = fixedClock(1_797_000_000);
let sealing: SealingKeys;
let context: LaunchOutputContext;

beforeAll(async () => {
  sealing = { current: await importSealingKey(testSealText(), "current") };
  context = { origin: testOrigin(ORIGIN), sealing, clock };
});

function request(changes: Partial<LaunchFormValues>): LaunchRequest {
  const result = toLaunchRequest({ ...DEFAULT_LAUNCH_FORM_VALUES, ...changes });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("buildLaunchOutput", () => {
  it("gives an EHR launch a launch value under the plain issuer and the app's launch URL", async () => {
    const output = await buildLaunchOutput(
      request({
        ehrIds: EHR_1,
        episodeId: EPISODE_1,
        launchUrl: "https://app.example.test/launch",
        simulatedError: "request-expired-token",
      }),
      context,
    );
    if (output.kind !== "ehr") throw new Error(`expected an ehr output, got ${output.kind}`);
    expect(output).toMatchObject({
      iss: ORIGIN,
      discoveryUrl: `${ORIGIN}/.well-known/smart-configuration`,
      tokenUrl: `${ORIGIN}/auth/token`,
      openehrBaseUrl: `${ORIGIN}/openehr/rest/v1`,
      ehrId: EHR_1,
      episodeId: EPISODE_1,
      simulatedError: "request-expired-token",
      simulateEhrFrame: false,
    });
    expect(output.clientId).toBeUndefined();
    const url = new URL(output.appLaunchUrl);
    expect(url.origin + url.pathname).toBe("https://app.example.test/launch");
    expect(url.searchParams.get("iss")).toBe(ORIGIN);
    expect(url.searchParams.get("launch")).toBe(output.launch);
    const decoded = await decodeLaunchValue(sealing, output.launch, clock);
    expect(decoded.ok && decoded.value.ehrId).toBe(EHR_1);
  });

  it("launches the bundled sample app when the launch URL is left empty", async () => {
    const output = await buildLaunchOutput(request({ ehrIds: EHR_1 }), context);
    if (output.kind !== "ehr") throw new Error(`expected an ehr output, got ${output.kind}`);
    const url = new URL(output.appLaunchUrl);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/sample-app/launch`);
    expect(url.searchParams.get("iss")).toBe(ORIGIN);
    expect(url.searchParams.get("launch")).toBe(output.launch);
  });

  it("opens the app through the simulated EHR frame when the options ask for it", async () => {
    const output = await buildLaunchOutput(
      request({ ehrIds: EHR_1, simulateEhrFrame: true }),
      context,
    );
    if (output.kind !== "ehr") throw new Error(`expected an ehr output, got ${output.kind}`);
    if (output.frameUrl === undefined) throw new Error("expected a frame URL");
    const frame = new URL(output.frameUrl);
    expect(frame.origin + frame.pathname).toBe(`${ORIGIN}/ehr`);
    expect(frame.searchParams.get("app")).toBe(output.appLaunchUrl);
  });

  it("gives no frame URL to a launch outside the frame", async () => {
    const output = await buildLaunchOutput(request({ ehrIds: EHR_1 }), context);
    expect(output.kind === "ehr" && output.frameUrl).toBeUndefined();
  });

  it("gives a standalone launch a /sim/{code} issuer whose code holds the options", async () => {
    const launch = request({
      launchType: "standalone",
      clientMode: "registered",
      clientId: "my-app",
      redirectUris: "https://app.example.test/callback",
      scope: "launch/patient patient/composition-*.rs",
    });
    const output = await buildLaunchOutput(launch, context);
    if (output.kind !== "standalone") throw new Error(`expected standalone, got ${output.kind}`);
    expect(output.clientId).toBe("my-app");
    expect(output.iss.startsWith(`${ORIGIN}/sim/`)).toBe(true);
    expect(output.discoveryUrl).toBe(`${output.iss}/.well-known/smart-configuration`);
    expect(output.tokenUrl).toBe(`${output.iss}/auth/token`);
    expect(output.openehrBaseUrl).toBe(`${output.iss}/openehr/rest/v1`);
    const code = output.iss.slice(`${ORIGIN}/sim/`.length);
    const decoded = await decodeOptionsCode(sealing, code, clock);
    expect(decoded.ok && decoded.value).toEqual(launch.options);
  });

  it("refuses options over the size budget on the JWKS field, with the JWKS URL advice", async () => {
    // Eight copies of one 2048-bit key outgrow the budget; generating four 4096-bit keys here
    // took up to 2.7 s of the 5-second test limit under load (#148).
    const [key] = testPublicJwks().keys;
    const keys = Array.from({ length: 8 }, (_, index) => ({ ...key, kid: `test-key-${index}` }));
    const output = await buildLaunchOutput(
      request({
        launchType: "backend-service",
        clientId: "my-service",
        scope: "system/composition-*.rs",
        jwks: JSON.stringify({ keys }),
      }),
      context,
    );
    expect(output).toMatchObject({ kind: "refused", field: "jwks" });
    expect(output.kind === "refused" && output.message).toMatch(
      /^The options code is \d+ octets, over the limit of 3072; register a JWKS URL in place of an inline JWKS$/,
    );
  });
});
