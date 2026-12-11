// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { formOptions, revalidateLogic } from "@tanstack/react-form";
import { launchRequestSchema } from "@/lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES } from "@/lib/launch/form-values";

/** What a submit launches: the app at the launch URL, or the sample app this launcher bundles. */
export interface LaunchSubmitMeta {
  readonly target: "your-app" | "sample-app";
}

const YOUR_APP: LaunchSubmitMeta = { target: "your-app" };

/** The submit meta of Launch the sample app. */
export const SAMPLE_APP: LaunchSubmitMeta = { target: "sample-app" };

/** The options the launch form and its parts share. */
export const launchFormOptions = formOptions({
  defaultValues: DEFAULT_LAUNCH_FORM_VALUES,
  onSubmitMeta: YOUR_APP,
  validationLogic: revalidateLogic(),
  validators: { onDynamic: launchRequestSchema },
});
