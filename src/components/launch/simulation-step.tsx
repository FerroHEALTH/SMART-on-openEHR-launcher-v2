// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { withForm } from "@/components/form/app-form";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FieldDescription, FieldGroup, FieldSet } from "@/components/ui/field";
import { splitList } from "@/lib/launch/form-request";
import { remoteCdrQueries } from "@/server/remote-cdr/queries";
import { CdrSection } from "./cdr-section";
import { simulatedErrorChoices, simulatedErrorHelp } from "./choices";
import { launchFormOptions } from "./launch-form-options";
import { STEP_GRID, StepSection } from "./step-section";

/**
 * Step 3, simulation: what the simulated EHR and authorization server do during the launch, and
 * a "More options" fold with the token lifetime and the CDR. It opens by itself while one of its
 * fields holds a value or a problem, so neither is hidden.
 */
export const SimulationStep = withForm({
  ...launchFormOptions,
  render: function SimulationStepRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const patient = useStore(form.store, (state) => state.values.userType === "patient");
    const ehrCount = useStore(form.store, (state) => splitList(state.values.ehrIds).length);
    const practitionerCount = useStore(
      form.store,
      (state) => splitList(state.values.practitionerIds).length,
    );
    const framed = useStore(form.store, (state) => state.values.simulateEhrFrame);
    const simulatedError = useStore(form.store, (state) => state.values.simulatedError);
    const moreSet = useStore(
      form.store,
      (state) =>
        state.values.accessTokenLifetime !== "" ||
        state.values.cdrUrl !== "" ||
        (state.fieldMeta.accessTokenLifetime?.errors.length ?? 0) > 0,
    );
    const { data: remote } = useSuspenseQuery(remoteCdrQueries.mode());
    const [moreOpen, setMoreOpen] = useState(false);
    const moreHeldId = useId();
    const backend = launchType === "backend-service";
    const users = patient ? ehrCount : practitionerCount;
    const skipLoginReason =
      users === 1
        ? undefined
        : patient
          ? "Pick exactly one EHR to skip sign-in."
          : "Pick exactly one practitioner to skip sign-in.";

    return (
      <StepSection step={3} title="Simulation">
        {(headingId) => (
          <div className={STEP_GRID}>
            {backend ? null : (
              <FieldSet aria-labelledby={headingId}>
                <FieldGroup className="gap-4">
                  {launchType === "ehr" ? (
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
                              description="On, the token response sends need_patient_banner false; off, it sends true and your app shows its own banner."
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
            <form.AppField name="simulatedError">
              {(field) => (
                <field.SelectField
                  label="Simulated error"
                  description={simulatedErrorHelp(simulatedError)}
                  groups={simulatedErrorChoices(backend)}
                />
              )}
            </form.AppField>
            <Collapsible
              open={moreOpen || moreSet}
              // NOTE: WCAG 2.2 SC 4.1.2: a value or a problem holds the fold open, so the trigger
              // is unavailable and says why rather than toggle a state that cannot change.
              onOpenChange={(open) => {
                if (!moreSet) setMoreOpen(open);
              }}
              className="md:col-span-2"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="group -ml-2.5 h-9 aria-disabled:cursor-not-allowed"
                    aria-disabled={moreSet || undefined}
                    aria-describedby={moreSet ? moreHeldId : undefined}
                  >
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="transition-transform group-data-[state=closed]:-rotate-90 motion-reduce:transition-none"
                    />
                    More options
                  </Button>
                </CollapsibleTrigger>
                {moreSet ? (
                  <p id={moreHeldId} className="text-sm text-muted-foreground">
                    Stays open while one of these options holds a value or a problem.
                  </p>
                ) : null}
              </div>
              <CollapsibleContent className={`${STEP_GRID} pt-2`}>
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
                    <FieldDescription>
                      The CDR configured for this launcher; this instance cannot use another.
                    </FieldDescription>
                  </div>
                ) : (
                  <div className="md:col-span-2">
                    <CdrSection form={form} sessionMode={remote.mode === "session"} />
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}
      </StepSection>
    );
  },
});
