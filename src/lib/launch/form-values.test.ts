// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { DEFAULT_LAUNCH_FORM_VALUES, sameLaunchFormValues } from "./form-values";

describe("sameLaunchFormValues", () => {
  it("holds for equal values in different objects", () => {
    expect(
      sameLaunchFormValues(DEFAULT_LAUNCH_FORM_VALUES, { ...DEFAULT_LAUNCH_FORM_VALUES }),
    ).toBe(true);
  });

  it.each([
    ["a text value", { clientId: "my-app" }],
    ["a flag", { skipConsent: true }],
    ["a choice", { launchType: "standalone" as const }],
    ["the secret, which never reaches the URL", { secret: "s" }],
    ["the CDR check, which never reaches the URL", { cdrDescriptor: "sealed" }],
  ])("fails when %s differs", (_name, change) => {
    expect(
      sameLaunchFormValues(DEFAULT_LAUNCH_FORM_VALUES, {
        ...DEFAULT_LAUNCH_FORM_VALUES,
        ...change,
      }),
    ).toBe(false);
  });
});
