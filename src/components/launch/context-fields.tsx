// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { withForm } from "@/components/form/app-form";
import { FieldGroup } from "@/components/ui/field";
import { USER_TYPE_CHOICES } from "./choices";
import { launchFormOptions } from "./launch-form-options";

/**
 * The context part of the launch form: who signs in, the EHRs, the practitioners and the
 * episode, each typed as ids.
 */
// TODO(#26): offer the EHR, practitioner and episode pickers beside these inputs; a picker writes
// the chosen ids into the same field, so the form and the URL stay the single source.
export const ContextFields = withForm({
  ...launchFormOptions,
  render: function ContextFieldsRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const userType = useStore(form.store, (state) => state.values.userType);
    return (
      <FieldGroup>
        <form.AppField name="userType">
          {(field) => <field.RadioGroupField label="Who signs in" choices={USER_TYPE_CHOICES} />}
        </form.AppField>
        <form.AppField name="ehrIds">
          {(field) => (
            <field.TextField
              label={launchType === "ehr" ? "EHR id" : "EHR ids"}
              description={
                launchType === "ehr"
                  ? "The ehr_id the launch opens with, in the 8-4-4-4-12 form of a UUID."
                  : "The EHRs a patient picker offers, separated by commas or spaces. Leave it empty to offer every demo EHR."
              }
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </form.AppField>
        {userType === "practitioner" ? (
          <form.AppField name="practitionerIds">
            {(field) => (
              <field.TextField
                label="Practitioner ids"
                description="The practitioners the sign-in screen offers, separated by commas or spaces, such as practitioner-01."
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="episodeId">
          {(field) => (
            <field.TextField
              label="Episode id"
              description="Optional. The directory path of the episode folder, such as episodes/episode-1."
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </form.AppField>
      </FieldGroup>
    );
  },
});
