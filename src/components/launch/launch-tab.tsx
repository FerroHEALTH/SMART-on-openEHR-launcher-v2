// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { withForm } from "@/components/form/app-form";
import { PickerCdrProvider } from "@/components/pickers/picker-cdr";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FieldDescription, FieldGroup, FieldSet } from "@/components/ui/field";
import { splitList } from "@/lib/launch/form-request";
import type { RemoteCdrChoice } from "@/lib/launch/options";
import { cn } from "@/lib/utils";
import { remoteCdrQueries } from "@/server/remote-cdr/queries";
import { CdrSection } from "./cdr-section";
import {
  LAUNCH_KIND_CHOICES,
  type LaunchKind,
  launchKindOf,
  launchKindParts,
  simulatedErrorChoices,
  simulatedErrorHelp,
} from "./choices";
import {
  EhrPickerField,
  EpisodePickerField,
  onlyEhrId,
  PractitionerPickerField,
} from "./context-pickers";
import { FormSection } from "./form-section";
import { launchFormOptions } from "./launch-form-options";
import { PresetPicker } from "./preset-picker";

const KIND_HELP = new Map(
  LAUNCH_KIND_CHOICES.flatMap((group) => group.choices).map((c) => [c.value, c.description]),
);

/**
 * The launch tab: how the launch runs, who and what it opens, and the options, in three columns
 * from `xl` and two from `md` (no specification governs this: our own design, #185). Everything
 * a launch type does not use is hidden.
 */
export const LaunchTab = withForm({
  ...launchFormOptions,
  render: function LaunchTabRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const userType = useStore(form.store, (state) => state.values.userType);
    const ehrIds = useStore(form.store, (state) => state.values.ehrIds);
    const ehrCount = splitList(ehrIds).length;
    const onlyEhr = onlyEhrId(ehrIds);
    const episodeMode = useStore(form.store, (state) => state.values.episodeMode);
    const practitionerCount = useStore(
      form.store,
      (state) => splitList(state.values.practitionerIds).length,
    );
    const lifetimeSet = useStore(form.store, (state) => state.values.accessTokenLifetime !== "");
    const lifetimeInvalid = useStore(
      form.store,
      (state) => (state.fieldMeta.accessTokenLifetime?.errors.length ?? 0) > 0,
    );
    const framed = useStore(form.store, (state) => state.values.simulateEhrFrame);
    const simulatedError = useStore(form.store, (state) => state.values.simulatedError);
    const cdrDescriptor = useStore(form.store, (state) => state.values.cdrDescriptor);
    const cdrAuth = useStore(form.store, (state) => state.values.cdrAuth);
    const cdrNamed = useStore(form.store, (state) => state.values.cdrUrl !== "");
    const { data: remote } = useSuspenseQuery(remoteCdrQueries.mode());
    const pickerCdr: RemoteCdrChoice | undefined = useMemo(
      () =>
        cdrDescriptor === ""
          ? undefined
          : { kind: "remote", auth: cdrAuth, descriptor: cdrDescriptor },
      [cdrDescriptor, cdrAuth],
    );
    const [moreOpen, setMoreOpen] = useState(false);
    const kind = launchKindOf(launchType, userType);
    const backend = launchType === "backend-service";
    const ehr = launchType === "ehr";
    const patient = userType === "patient";
    const users = patient ? ehrCount : practitionerCount;
    const skipLoginReason =
      users === 1
        ? undefined
        : patient
          ? "Pick exactly one EHR to skip sign-in."
          : "Pick exactly one practitioner to skip sign-in.";

    return (
      <div className="grid gap-6 md:grid-cols-2 md:grid-rows-[auto_1fr] md:gap-x-10 xl:grid-cols-3 xl:grid-rows-1 xl:gap-x-12">
        <FormSection title="Launch settings" className="max-w-2xl md:col-start-1 md:row-start-1">
          <FieldGroup className="gap-6">
            <PresetPicker form={form} />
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
            <form.AppField name="simulatedError">
              {(field) => (
                <field.SelectField
                  label="Simulated error"
                  description={simulatedErrorHelp(simulatedError)}
                  groups={simulatedErrorChoices(backend)}
                />
              )}
            </form.AppField>
          </FieldGroup>
        </FormSection>
        {backend ? null : (
          <PickerCdrProvider value={pickerCdr}>
            <FormSection
              title="Who and what"
              className="max-w-2xl md:col-start-2 md:row-span-2 md:row-start-1 xl:row-span-1"
            >
              <FieldGroup className="gap-6">
                <form.AppField name="ehrIds">
                  {() => (
                    <EhrPickerField
                      single={ehr}
                      onPicked={() => form.setFieldValue("episodeId", "")}
                    />
                  )}
                </form.AppField>
                {patient ? null : (
                  <form.AppField name="practitionerIds">
                    {() => <PractitionerPickerField />}
                  </form.AppField>
                )}
                <form.AppField name="episodeId">
                  {() => (
                    <EpisodePickerField
                      ehrId={onlyEhr}
                      mode={episodeMode}
                      onModeChange={(next) => form.setFieldValue("episodeMode", next)}
                    />
                  )}
                </form.AppField>
              </FieldGroup>
            </FormSection>
          </PickerCdrProvider>
        )}
        <FormSection
          title="Options"
          className={cn(
            "max-w-2xl md:col-start-1 md:row-start-2 xl:row-start-1",
            backend ? "xl:col-start-2" : "xl:col-start-3",
          )}
        >
          {(headingId) => (
            <FieldGroup className="gap-6">
              {backend ? null : (
                <FieldSet aria-labelledby={headingId}>
                  <FieldGroup className="gap-4">
                    {ehr ? (
                      <>
                        <form.AppField name="simulateEhrFrame">
                          {(field) => (
                            <field.SwitchField label="Open the app in the simulated EHR frame" />
                          )}
                        </form.AppField>
                        {framed ? (
                          <form.AppField name="showFrameBanner">
                            {(field) => (
                              <field.SwitchField
                                label="Show the patient banner in the EHR frame"
                                description="While the frame shows it, the token response sends need_patient_banner false; switched off, it sends true and your app shows its own."
                              />
                            )}
                          </form.AppField>
                        ) : null}
                      </>
                    ) : null}
                    <form.AppField name="skipLogin">
                      {(field) => (
                        <field.SwitchField
                          label="Skip the sign-in screen"
                          disabledReason={skipLoginReason}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name="skipConsent">
                      {(field) => <field.SwitchField label="Skip the consent screen" />}
                    </form.AppField>
                  </FieldGroup>
                </FieldSet>
              )}
              <Collapsible
                open={moreOpen || lifetimeSet || lifetimeInvalid || cdrNamed}
                onOpenChange={setMoreOpen}
              >
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" className="group -ml-2.5 h-9">
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="transition-transform group-data-[state=closed]:-rotate-90 motion-reduce:transition-none"
                    />
                    More options
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="flex flex-col gap-6 pt-2">
                  <form.AppField name="accessTokenLifetime">
                    {(field) => (
                      <field.TextField
                        label="Access token lifetime in seconds"
                        description={backend ? "Optional, at most 300." : "Optional, at most 3600."}
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    )}
                  </form.AppField>
                  {remote.mode === "off" ? (
                    <div className="flex flex-col gap-1">
                      <p className="text-sm font-medium">CDR</p>
                      <FieldDescription>The CDR this launcher is configured with.</FieldDescription>
                    </div>
                  ) : (
                    <CdrSection form={form} sessionMode={remote.mode === "session"} />
                  )}
                </CollapsibleContent>
              </Collapsible>
            </FieldGroup>
          )}
        </FormSection>
      </div>
    );
  },
});
