// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { CircleCheckIcon } from "lucide-react";
import { withForm } from "@/components/form/app-form";
import {
  CLIENT_MODE_CHOICES,
  LAUNCH_KIND_CHOICES,
  type LaunchKind,
  launchKindOf,
  launchKindParts,
  OPEN_CLIENT_RULES,
  PKCE_CHOICES,
} from "./choices";
import { ClientRegistration } from "./client-registration";
import { launchFormOptions } from "./launch-form-options";
import { PresetPicker } from "./preset-picker";
import { STEP_GRID, StepSection } from "./step-section";

const KIND_HELP = new Map(
  LAUNCH_KIND_CHOICES.flatMap((group) => group.choices).map((c) => [c.value, c.description]),
);

/**
 * Step 1, your app: the preset, the launch type, the app's launch URL for an EHR launch, and the
 * client, with a registered client's fields in place under the client mode.
 */
export const YourAppStep = withForm({
  ...launchFormOptions,
  render: function YourAppStepRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const userType = useStore(form.store, (state) => state.values.userType);
    const mode = useStore(form.store, (state) => state.values.clientMode);
    const kind = launchKindOf(launchType, userType);
    const backend = launchType === "backend-service";
    const registered = backend || mode === "registered";

    return (
      <StepSection step={1} title="Your app">
        <div className={STEP_GRID}>
          <PresetPicker form={form} />
          <div className="md:col-start-1">
            <form.AppField name="launchType">
              {(field) => (
                <field.SelectField<LaunchKind>
                  label="Launch type"
                  description={KIND_HELP.get(kind)}
                  groups={LAUNCH_KIND_CHOICES}
                  mapping={{
                    current: kind,
                    choose: (next) => {
                      const parts = launchKindParts(next);
                      field.handleChange(parts.launchType);
                      if (parts.userType !== undefined)
                        form.setFieldValue("userType", parts.userType);
                    },
                  }}
                />
              )}
            </form.AppField>
          </div>
          {launchType === "ehr" ? (
            <form.AppField name="launchUrl">
              {(field) => (
                <field.TextField
                  label="Your app's launch URL"
                  description="An absolute https URL, or an http URL on a loopback address. Launch opens it with iss and launch."
                  type="url"
                  autoComplete="url"
                  spellCheck={false}
                />
              )}
            </form.AppField>
          ) : null}
          {backend ? null : (
            <>
              <div className="md:col-start-1">
                <form.AppField name="clientMode">
                  {(field) => (
                    <field.ToggleGroupField label="Client mode" choices={CLIENT_MODE_CHOICES} />
                  )}
                </form.AppField>
              </div>
              {registered ? null : (
                <ul className="flex flex-col gap-2 text-sm" aria-label="What an open client may do">
                  {OPEN_CLIENT_RULES.map((rule) => (
                    <li key={rule} className="flex items-start gap-2">
                      <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      {rule}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {registered ? (
            <div className="md:col-span-2">
              <ClientRegistration form={form} />
            </div>
          ) : null}
          {backend ? null : (
            <div className="md:col-span-2">
              <form.AppField name="pkce">
                {(field) => (
                  <field.ToggleGroupField
                    label="PKCE"
                    description="SMART App Launch requires PKCE; SMART on openEHR lets a confidential client leave it out."
                    choices={PKCE_CHOICES}
                  />
                )}
              </form.AppField>
            </div>
          )}
        </div>
      </StepSection>
    );
  },
});
