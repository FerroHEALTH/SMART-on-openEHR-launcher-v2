// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFormHookContexts } from "@tanstack/react-form";

/** The field and form contexts every registered form component reads. */
export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();
