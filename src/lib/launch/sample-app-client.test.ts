// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { toLaunchRequest } from "./form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "./form-values";
import { applyPersonAccessPreset, PERSON_ACCESS_SCOPE } from "./presets";
import { sampleAppMisfits, withSampleAppClient } from "./sample-app-client";

const ORIGIN = "https://launch.example.test";
const CALLBACK = `${ORIGIN}/sample-app/callback`;
const APP_REDIRECT = "https://app.example.test/callback";

const registered = (overrides: Partial<LaunchFormValues> = {}): LaunchFormValues => ({
  ...DEFAULT_LAUNCH_FORM_VALUES,
  launchType: "standalone",
  clientMode: "registered",
  clientType: "public",
  clientId: "sample-app",
  redirectUris: CALLBACK,
  scope: "launch/patient openid patient/composition-*.rs",
  ...overrides,
});

describe("sampleAppMisfits", () => {
  it("lets an open client launch the sample app in an EHR or a standalone launch", () => {
    expect(sampleAppMisfits(DEFAULT_LAUNCH_FORM_VALUES, ORIGIN)).toEqual([]);
    expect(
      sampleAppMisfits({ ...DEFAULT_LAUNCH_FORM_VALUES, launchType: "standalone" }, ORIGIN),
    ).toEqual([]);
  });

  it("lets a registered public client sample-app with the sample app's callback launch it", () => {
    expect(sampleAppMisfits(registered(), ORIGIN)).toEqual([]);
    expect(sampleAppMisfits(registered({ launchType: "ehr" }), ORIGIN)).toEqual([]);
  });

  it("finds the callback among several redirect URIs, one per line or comma-separated", () => {
    expect(
      sampleAppMisfits(registered({ redirectUris: `${APP_REDIRECT}\n${CALLBACK}` }), ORIGIN),
    ).toEqual([]);
    expect(
      sampleAppMisfits(registered({ redirectUris: `${APP_REDIRECT}, ${CALLBACK}` }), ORIGIN),
    ).toEqual([]);
  });

  it("names another client id, as authorize refuses it", () => {
    expect(sampleAppMisfits(registered({ clientId: "person-app" }), ORIGIN)).toEqual(["client-id"]);
    expect(sampleAppMisfits(registered({ clientId: "" }), ORIGIN)).toEqual(["client-id"]);
  });

  it("names redirect URIs without the sample app's callback, compared exactly (RFC 6749 §3.1.2.4)", () => {
    expect(sampleAppMisfits(registered({ redirectUris: APP_REDIRECT }), ORIGIN)).toEqual([
      "redirect-uri",
    ]);
    expect(sampleAppMisfits(registered({ redirectUris: `${CALLBACK}/` }), ORIGIN)).toEqual([
      "redirect-uri",
    ]);
    expect(sampleAppMisfits(registered(), "http://localhost:3000")).toEqual(["redirect-uri"]);
  });

  it("names a confidential client, which the sample app cannot authenticate as", () => {
    expect(sampleAppMisfits(registered({ clientType: "confidential-symmetric" }), ORIGIN)).toEqual([
      "client-type",
    ]);
    expect(sampleAppMisfits(registered({ clientType: "confidential-asymmetric" }), ORIGIN)).toEqual(
      ["client-type"],
    );
  });

  it("names every difference of the Person access (EHDS) preset with the developer's client", () => {
    const values = {
      ...applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES),
      clientId: "person-app",
      redirectUris: APP_REDIRECT,
    };
    expect(sampleAppMisfits(values, ORIGIN)).toEqual(["client-id", "redirect-uri"]);
  });

  it("has nothing to say about a backend service, which offers no sample app", () => {
    expect(
      sampleAppMisfits(registered({ launchType: "backend-service", clientId: "x" }), ORIGIN),
    ).toEqual([]);
  });
});

describe("withSampleAppClient", () => {
  it("sets the sample app's client and adds its callback, keeping the scopes and the rest", () => {
    const values = {
      ...applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES),
      clientId: "person-app",
      redirectUris: APP_REDIRECT,
    };
    const filled = withSampleAppClient(values, ORIGIN);
    expect(filled).toEqual({
      ...values,
      clientId: "sample-app",
      redirectUris: `${APP_REDIRECT}\n${CALLBACK}`,
    });
    expect(filled.scope).toBe(PERSON_ACCESS_SCOPE);
    expect(sampleAppMisfits(filled, ORIGIN)).toEqual([]);
    expect(toLaunchRequest(filled).ok).toBe(true);
  });

  it("fills an empty registration with the callback alone", () => {
    const filled = withSampleAppClient(registered({ clientId: "", redirectUris: "" }), ORIGIN);
    expect(filled.redirectUris).toBe(CALLBACK);
    expect(filled.clientId).toBe("sample-app");
  });

  it("keeps the redirect URIs as typed when the callback is already one of them", () => {
    const redirectUris = `${CALLBACK}, ${APP_REDIRECT}`;
    expect(
      withSampleAppClient(registered({ clientId: "x", redirectUris }), ORIGIN).redirectUris,
    ).toBe(redirectUris);
  });

  it("makes a confidential client public, as the sample app is", () => {
    const filled = withSampleAppClient(
      registered({ clientType: "confidential-symmetric", secret: "s3cret-for-tests" }),
      ORIGIN,
    );
    expect(filled.clientType).toBe("public");
    expect(sampleAppMisfits(filled, ORIGIN)).toEqual([]);
  });
});
