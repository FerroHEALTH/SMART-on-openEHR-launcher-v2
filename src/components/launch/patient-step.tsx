// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useMemo } from "react";
import { withForm } from "@/components/form/app-form";
import { PickerCdrProvider } from "@/components/pickers/picker-cdr";
import type { RemoteCdrChoice } from "@/lib/launch/options";
import {
  EhrPickerField,
  EpisodePickerField,
  onlyEhrId,
  PractitionerPickerField,
} from "./context-pickers";
import { launchFormOptions } from "./launch-form-options";
import { STEP_GRID, StepSection } from "./step-section";

/**
 * Step 2, patient and user: the EHR, the practitioners and the episode, read from the CDR the
 * options name. A backend service has no user, so the step says so in place of the pickers.
 */
export const PatientStep = withForm({
  ...launchFormOptions,
  render: function PatientStepRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const patient = useStore(form.store, (state) => state.values.userType === "patient");
    const ehrIds = useStore(form.store, (state) => state.values.ehrIds);
    const episodeMode = useStore(form.store, (state) => state.values.episodeMode);
    const cdrDescriptor = useStore(form.store, (state) => state.values.cdrDescriptor);
    const cdrAuth = useStore(form.store, (state) => state.values.cdrAuth);
    const pickerCdr: RemoteCdrChoice | undefined = useMemo(
      () =>
        cdrDescriptor === ""
          ? undefined
          : { kind: "remote", auth: cdrAuth, descriptor: cdrDescriptor },
      [cdrDescriptor, cdrAuth],
    );

    return (
      <StepSection step={2} title="Patient and user">
        {launchType === "backend-service" ? (
          <p className="text-sm">
            A backend service gets a token with no user, so it has no patient, practitioner or
            episode to pick.
          </p>
        ) : (
          <PickerCdrProvider value={pickerCdr}>
            <div className={STEP_GRID}>
              <form.AppField name="ehrIds">
                {() => (
                  <EhrPickerField
                    single={launchType === "ehr"}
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
                    ehrId={onlyEhrId(ehrIds)}
                    mode={episodeMode}
                    onModeChange={(next) => form.setFieldValue("episodeMode", next)}
                  />
                )}
              </form.AppField>
            </div>
          </PickerCdrProvider>
        )}
      </StepSection>
    );
  },
});
