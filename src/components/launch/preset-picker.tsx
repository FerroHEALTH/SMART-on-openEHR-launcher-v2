// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useHydrated } from "@tanstack/react-router";
import { CircleCheckIcon, Undo2Icon, UserRoundIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { withForm } from "@/components/form/app-form";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  matchesPersonAccessPreset,
  PERSON_ACCESS_PRESET,
  type PersonAccessValues,
  personAccessFieldsOf,
} from "@/lib/launch/presets";
import { launchFormOptions } from "./launch-form-options";

const EHDS_DOCS_URL =
  "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/guides/ehds-person-access/";

/**
 * The Person access (EHDS) preset in step 1, Your app: a button that sets the preset's fields, a
 * status that always says which preset the form holds, and Undo, which puts the earlier values
 * back.
 * No specification governs this: our own design (#236).
 */
export const PresetPicker = withForm({
  ...launchFormOptions,
  render: function PresetPickerRender({ form }) {
    const hydrated = useHydrated();
    const matches = useStore(form.store, (state) => matchesPersonAccessPreset(state.values));
    const [previous, setPrevious] = useState<PersonAccessValues | undefined>(undefined);
    const [undone, setUndone] = useState(false);
    const helpId = useId();
    const statusId = useId();
    const presetButton = useRef<HTMLButtonElement>(null);

    const put = (values: PersonAccessValues) => {
      form.setFieldValue("userType", values.userType);
      form.setFieldValue("clientMode", values.clientMode);
      form.setFieldValue("clientType", values.clientType);
      form.setFieldValue("pkce", values.pkce);
      form.setFieldValue("scope", values.scope);
      form.setFieldValue("skipLogin", values.skipLogin);
      form.setFieldValue("skipConsent", values.skipConsent);
      form.setFieldValue("simulatedError", values.simulatedError);
      // The launch type field is always mounted, so its change writes every value to the URL.
      form.setFieldValue("launchType", values.launchType);
    };
    const apply = () => {
      if (matchesPersonAccessPreset(form.state.values)) return;
      setPrevious(personAccessFieldsOf(form.state.values));
      setUndone(false);
      put(PERSON_ACCESS_PRESET);
    };
    const undo = () => {
      if (previous === undefined) return;
      put(previous);
      setPrevious(undefined);
      setUndone(true);
      // Undo leaves the page with the button, so the focus goes back to the preset.
      presetButton.current?.focus();
    };

    return (
      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-0">
          Presets
        </FieldLegend>
        <div className="flex flex-wrap gap-2">
          <Button
            ref={presetButton}
            type="button"
            variant="outline"
            disabled={!hydrated}
            // NOTE: WCAG 2.2 SC 4.1.2: while the form holds the preset a press changes nothing, so
            // the button says so and points at the status that names the preset.
            aria-disabled={matches || undefined}
            aria-describedby={matches ? `${helpId} ${statusId}` : helpId}
            className="h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={apply}
          >
            <UserRoundIcon aria-hidden="true" data-icon="inline-start" />
            Apply Person access (EHDS)
          </Button>
          {matches && previous !== undefined ? (
            <Button type="button" variant="ghost" className="h-9" onClick={undo}>
              <Undo2Icon aria-hidden="true" data-icon="inline-start" />
              Undo preset
            </Button>
          ) : null}
        </div>
        <FieldDescription id={helpId}>
          Sets a patient standalone launch of a registered public client with PKCE and read-only
          patient/ scopes. Not a compliance check;{" "}
          <a href={EHDS_DOCS_URL}>how it maps to the EHDS</a>.
        </FieldDescription>
        <p id={statusId} role="status" className="text-sm">
          {matches ? (
            <>
              <CircleCheckIcon
                aria-hidden="true"
                className="mr-1.5 inline size-4 align-text-bottom text-success"
              />
              The form holds the Person access (EHDS) preset. Enter your client id and redirect
              URIs.
            </>
          ) : undone ? (
            "The preset is undone: the earlier launch settings are back."
          ) : (
            "No preset applied."
          )}
        </p>
      </FieldSet>
    );
  },
});
