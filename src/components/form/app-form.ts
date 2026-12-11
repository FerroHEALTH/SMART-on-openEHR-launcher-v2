// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFormHook } from "@tanstack/react-form";
import { CheckboxField, RadioGroupField, SelectField, TextareaField, TextField } from "./fields";
import { FormError, SubmitButton } from "./form-components";
import { fieldContext, formContext } from "./form-context";

/** The app's form hook: every form is built with it and its registered field components. */
export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, TextareaField, SelectField, RadioGroupField, CheckboxField },
  formComponents: { SubmitButton, FormError },
});
