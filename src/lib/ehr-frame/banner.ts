// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { EhrId } from "../launch/ids";
import type { PatientDisplay } from "../pickers/types";

/** The patient banner of the simulated EHR frame. */
export interface PatientBanner {
  readonly ehrId: EhrId;
  /**
   * The fixture's synthetic display data, as the EHR picker reads it, or `null` for an EHR the
   * fixture does not describe (decision E1).
   */
  readonly display: PatientDisplay | null;
}
