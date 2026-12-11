// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { directStandaloneInput, T0 } from "../../../../tests/fixtures/authorize";
import { EHR_1 } from "../../../../tests/fixtures/launch-options";
import { stubStepDirectory } from "../../../../tests/fixtures/step-directory";
import { STUB_EHR } from "../../../../tests/fixtures/stub-cdr";
import { parseLaunchOptions } from "../../../lib/launch/options";
import { fixedClock } from "../../clock";
import type { InteractiveOptions } from "../client";
import { labelFor, userChoices } from "./directory";

function options(extra: Record<string, unknown>): InteractiveOptions {
  const parsed = parseLaunchOptions({ ...directStandaloneInput(), skipLogin: false, ...extra });
  if (!parsed.ok || parsed.value.launchType === "backend-service") {
    throw new Error("the options were refused");
  }
  return parsed.value;
}

const directory = stubStepDirectory(fixedClock(T0));

describe("userChoices", () => {
  it("labels the practitioners the options name from the fixture, in the options' order", async () => {
    const choices = await userChoices(
      options({ practitionerIds: ["practitioner-02", "practitioner-09"] }),
      directory,
    );
    expect(choices).toEqual([
      { value: "practitioner-02", label: "Daan Leeuwerik", detail: "Specialist nurse" },
      { value: "practitioner-09", label: "practitioner-09" },
    ]);
  });

  it("offers every fixture practitioner when the options name none", async () => {
    const choices = await userChoices(options({ practitionerIds: [] }), directory);
    expect(choices.map((c) => c.value)).toEqual(["practitioner-01", "practitioner-02"]);
  });

  it("offers patients by their ehr_id, labelled with the fixture's name", async () => {
    const choices = await userChoices(
      options({ userType: "patient", practitionerIds: [], ehrIds: [EHR_1] }),
      directory,
    );
    expect(choices).toEqual([{ value: EHR_1, label: "Lotte Brandsma", detail: "patient-01" }]);
  });

  it("offers a deceased patient and a newborn with no given name as any other", async () => {
    const choices = await userChoices(
      options({
        userType: "patient",
        practitionerIds: [],
        ehrIds: [STUB_EHR.deceasedInfant, STUB_EHR.newborn],
      }),
      directory,
    );
    expect(choices).toEqual([
      { value: STUB_EHR.deceasedInfant, label: "Sanne Kuipers", detail: "patient-12" },
      { value: STUB_EHR.newborn, label: "Bakker", detail: "patient-11" },
    ]);
  });
});

describe("labelFor", () => {
  it("returns the label of a listed id, or the id itself", () => {
    const listed = [{ value: "a", label: "Ada" }];
    expect(labelFor(listed, "a")).toBe("Ada");
    expect(labelFor(listed, "b")).toBe("b");
  });
});
