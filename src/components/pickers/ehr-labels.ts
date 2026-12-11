// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { shortEhrId } from "@/lib/pickers/ehr-browse";
import { formatPersonName, type PickerEhr } from "@/lib/pickers/types";

/** The words the pickers show for each sex, never a colour or a single letter. */
export const SEX_LABEL = { female: "Female", male: "Male", other: "Other", unknown: "Unknown" };

/** Names an EHR for a control: the synthetic name and the short `ehr_id`. */
export function ehrLabel(ehr: Pick<PickerEhr, "ehrId" | "display">): string {
  return ehr.display === null
    ? `EHR ${ehr.ehrId}`
    : `${formatPersonName(ehr.display.name)}, EHR ${shortEhrId(ehr.ehrId)}`;
}
