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

/**
 * Says which EHRs the EHR lists show, that they stop at `limit`, and why an expected EHR can be
 * missing, in the developer's words: the CDR leaves an EHR whose EHR_STATUS has `is_queryable`
 * false out of a population query.
 */
export function ehrListIntro(limit: number, truncated: boolean): string {
  return [
    `The list shows this launcher's demo EHRs and the other EHRs it finds on the CDR, up to ${limit}.`,
    truncated ? `The CDR holds more than ${limit} EHRs, so some are not listed.` : null,
    "An EHR left out of AQL results (is_queryable is false) is not listed; add it by typing its id in the ehr_id field.",
  ]
    .filter((sentence) => sentence !== null)
    .join(" ");
}

/** The title of the alert shown when the search of the CDR for EHRs failed. */
export const EHR_SEARCH_FAILED =
  "The CDR could not be searched, so the list shows the demo EHRs only";

/** What an EHR list with no EHR at all says. */
export const NO_EHRS_DESCRIPTION =
  "The launcher has no demo EHRs and found none on the CDR. Add an EHR by typing its id in the ehr_id field.";
