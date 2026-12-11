// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { formOptions, revalidateLogic } from "@tanstack/react-form";
import { launchRequestSchema } from "@/lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES } from "@/lib/launch/form-values";

/** The options the launch form and its parts share. */
export const launchFormOptions = formOptions({
  defaultValues: DEFAULT_LAUNCH_FORM_VALUES,
  validationLogic: revalidateLogic(),
  validators: { onDynamic: launchRequestSchema },
});
