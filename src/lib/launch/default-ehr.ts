// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { EhrListResult } from "../pickers/types";
import type { LaunchFormValues } from "./form-values";

/**
 * Returns the launch form values with the first fixture EHR the CDR holds as the EHR of an EHR
 * launch that names none, so the bundled sample app launches with no input.
 *
 * No specification governs the default: our own design (#28).
 */
export function withDefaultEhr(values: LaunchFormValues, list: EhrListResult): LaunchFormValues {
  if (values.launchType !== "ehr" || values.ehrIds.trim() !== "" || !list.ok) return values;
  const first = list.ehrs.find((ehr) => ehr.source === "fixture" && ehr.state.kind === "present");
  return first === undefined ? values : { ...values, ehrIds: first.ehrId };
}
