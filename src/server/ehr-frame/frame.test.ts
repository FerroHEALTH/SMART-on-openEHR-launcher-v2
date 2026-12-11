// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { EHR_1, EPISODE_1 } from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { toLaunchRequest } from "../../lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "../../lib/launch/form-values";
import { fixedClock } from "../clock";
import { launchFixtureSchema } from "../fixture/schema";
import { importSealingKey } from "../keys/sealing-key";
import { buildLaunchOutput } from "../launch/launch-output";
import { buildEhrFrame, type EhrFrameContext } from "./frame";

const ORIGIN = "https://launch.example.test";
// 2026-12-12T00:00:00Z
const clock = fixedClock(1_797_033_600);
let context: EhrFrameContext;

beforeAll(async () => {
  const sealing = { current: await importSealingKey(testSealText(), "current") };
  context = {
    origin: testOrigin(ORIGIN),
    sealing,
    clock,
    fixture: launchFixtureSchema.parse(e2eFixture),
  };
});

/** Encodes launch form values as the launch form does and returns the frame URL's app URL. */
async function appUrl(changes: Partial<LaunchFormValues>): Promise<string> {
  const request = toLaunchRequest({
    ...DEFAULT_LAUNCH_FORM_VALUES,
    ehrIds: EHR_1,
    simulateEhrFrame: true,
    ...changes,
  });
  if (!request.ok) throw new Error(JSON.stringify(request.error));
  const output = await buildLaunchOutput(request.value, context);
  if (output.kind !== "ehr" || output.frameUrl === undefined) {
    throw new Error(`expected a framed ehr output, got ${output.kind}`);
  }
  const app = new URL(output.frameUrl).searchParams.get("app");
  if (app === null) throw new Error("the frame URL has no app");
  return app;
}

describe("buildEhrFrame", () => {
  it("shows the banner from the fixture and tells the app it need not (need_patient_banner false)", async () => {
    const frame = await buildEhrFrame(
      await appUrl({ practitionerIds: "practitioner-01", episodeId: EPISODE_1 }),
      context,
    );
    if (!frame.ok) throw new Error(frame.error.message);
    expect(frame.value).toMatchObject({
      appName: "Sample app",
      ehrId: EHR_1,
      needPatientBanner: false,
      banner: {
        ehrId: EHR_1,
        display: {
          name: { given: ["Lotte"], family: "Brandsma" },
          sex: "female",
          birthDate: "1961-04-17",
          age: 65,
        },
      },
      userType: "practitioner",
      practitioners: [
        { id: "practitioner-01", name: "Maren Okafor", role: "General practitioner" },
      ],
      episode: { kind: "chosen", episodeId: EPISODE_1, label: "Cardiology outpatient episode" },
      simulatedError: null,
    });
    expect(new URL(frame.value.appUrl).pathname).toBe("/sample-app/launch");
  });

  it("hides the banner and sends need_patient_banner true when the options hide it", async () => {
    const frame = await buildEhrFrame(await appUrl({ showFrameBanner: false }), context);
    if (!frame.ok) throw new Error(frame.error.message);
    expect(frame.value.banner).toBeNull();
    expect(frame.value.needPatientBanner).toBe(true);
    expect(frame.value.episode).toEqual({ kind: "ask" });
  });

  it("shows a deceased patient with the date and the age at death, as the picker reads them", async () => {
    const frame = await buildEhrFrame(
      await appUrl({ ehrIds: "abf59e1d-1a7c-4f8b-baaf-9e578dac6777" }),
      context,
    );
    if (!frame.ok) throw new Error(frame.error.message);
    expect(frame.value.banner?.display).toMatchObject({
      birthDate: "2025-01-10",
      deceasedDate: "2025-03-28",
      age: 0,
      ageMonths: 2,
    });
  });

  it("shows only the ehr_id of an EHR the fixture does not describe (decision E1)", async () => {
    const unknown = "0f4f2a9e-6f53-4f0e-9a52-3c1d2e4b5a6c";
    const frame = await buildEhrFrame(await appUrl({ ehrIds: unknown }), context);
    if (!frame.ok) throw new Error(frame.error.message);
    expect(frame.value.banner).toEqual({ ehrId: unknown, display: null });
  });

  it("names a registered developer app by its client id and host, and its simulated error", async () => {
    const frame = await buildEhrFrame(
      await appUrl({
        clientMode: "registered",
        clientId: "my-app",
        redirectUris: "https://app.example.test/callback",
        scope: "launch openid patient/composition-*.r",
        launchUrl: "https://app.example.test/launch",
        simulatedError: "request-invalid-token",
        episodeMode: "none",
      }),
      context,
    );
    if (!frame.ok) throw new Error(frame.error.message);
    expect(frame.value).toMatchObject({
      appName: "my-app (app.example.test)",
      simulatedError: "request-invalid-token",
      episode: { kind: "none" },
    });
  });

  it.each([
    ["a plain http URL", "http://app.example.test/launch?iss=x&launch=y", "unsafe-url"],
    ["a javascript URL", "javascript:alert(1)", "unsafe-url"],
    ["a URL without launch", `https://app.example.test/launch?iss=${ORIGIN}`, "no-launch"],
    ["a URL without iss", "https://app.example.test/launch?launch=abc", "no-launch"],
    [
      "another issuer",
      "https://app.example.test/launch?iss=https://other.example.test&launch=abc",
      "foreign-issuer",
    ],
    [
      "a launch value that does not open",
      `https://app.example.test/l?iss=${ORIGIN}&launch=abc`,
      "launch-refused",
    ],
  ])("refuses %s", async (_, app, kind) => {
    const frame = await buildEhrFrame(app, context);
    expect(frame.ok).toBe(false);
    if (!frame.ok) expect(frame.error.kind).toBe(kind);
  });

  it("refuses an expired launch value and says to launch again", async () => {
    const app = await appUrl({});
    const later = { ...context, clock: fixedClock(1_797_033_600 + 2 * 3600) };
    const frame = await buildEhrFrame(app, later);
    if (frame.ok) throw new Error("expected a refusal");
    expect(frame.error.kind).toBe("launch-refused");
    expect(frame.error.message).toMatch(/Launch again from the launcher\.$/);
  });
});
