// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { EhrListResult, PickerEhr } from "../pickers/types";
import { withDefaultEhr } from "./default-ehr";
import { DEFAULT_LAUNCH_FORM_VALUES } from "./form-values";
import { ehrIdSchema } from "./ids";

const FIRST = ehrIdSchema.parse("c89b7177-a5be-41bd-9d4f-92815ff2b310");
const SECOND = ehrIdSchema.parse("a00d80bb-6181-4ead-8705-d18b6d1f2a37");

const row = (ehrId: PickerEhr["ehrId"], extra: Partial<PickerEhr> = {}): PickerEhr => ({
  ehrId,
  source: "fixture",
  display: null,
  state: { kind: "present", isQueryable: true, isModifiable: true, timeCreated: null },
  ...extra,
});

const list = (...ehrs: PickerEhr[]): EhrListResult => ({
  ok: true,
  ehrs,
  discovery: { mode: "fixture" },
});

describe("withDefaultEhr", () => {
  it("picks the first fixture EHR the CDR holds for an EHR launch that names none", () => {
    const missing = row(SECOND, { state: { kind: "missing", detail: "404" } });
    const values = withDefaultEhr(DEFAULT_LAUNCH_FORM_VALUES, list(missing, row(FIRST)));
    expect(values.ehrIds).toBe(FIRST);
  });

  it("skips an EHR found by AQL discovery alone", () => {
    const values = withDefaultEhr(
      DEFAULT_LAUNCH_FORM_VALUES,
      list(row(SECOND, { source: "aql" }), row(FIRST)),
    );
    expect(values.ehrIds).toBe(FIRST);
  });

  it("keeps an EHR the values already name", () => {
    const values = withDefaultEhr(
      { ...DEFAULT_LAUNCH_FORM_VALUES, ehrIds: SECOND },
      list(row(FIRST)),
    );
    expect(values.ehrIds).toBe(SECOND);
  });

  it("leaves a standalone launch without a preselected EHR", () => {
    const standalone = { ...DEFAULT_LAUNCH_FORM_VALUES, launchType: "standalone" as const };
    expect(withDefaultEhr(standalone, list(row(FIRST))).ehrIds).toBe("");
  });

  it("leaves the EHR empty when the list failed or holds no fixture EHR", () => {
    const failed: EhrListResult = { ok: false, problem: { kind: "unreachable", message: "down" } };
    expect(withDefaultEhr(DEFAULT_LAUNCH_FORM_VALUES, failed).ehrIds).toBe("");
    expect(withDefaultEhr(DEFAULT_LAUNCH_FORM_VALUES, list()).ehrIds).toBe("");
  });
});
