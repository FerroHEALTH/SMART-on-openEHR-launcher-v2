// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { InfoIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ChoiceCard, StepForm } from "./step-controls";
import type { ChoiceView, FieldProblem, SignInView } from "./view";

/** The most users the sign-in page lists as radio buttons; more are a select. Our own design. */
const MAX_RADIO_USERS = 5;

const FIELD = "user";
const ERROR_ID = "user-error";

function UserList({
  legend,
  choices,
  problem,
}: Readonly<{
  legend: string;
  choices: readonly ChoiceView[];
  problem: FieldProblem | undefined;
}>) {
  const picked = problem?.entered ?? choices[0]?.value;
  return (
    <FieldSet data-invalid={problem === undefined ? undefined : true}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className="flex flex-col gap-2">
        {choices.map((choice, index) => (
          <ChoiceCard
            key={choice.value}
            id={`user-${index}`}
            name={FIELD}
            value={choice.value}
            label={choice.label}
            detail={
              choice.detail === undefined ? (
                <code className="font-mono">{choice.value}</code>
              ) : (
                <>
                  {choice.detail} · <code className="font-mono">{choice.value}</code>
                </>
              )
            }
            checked={choice.value === picked}
            {...(problem === undefined ? {} : { describedBy: ERROR_ID })}
          />
        ))}
      </div>
      {problem === undefined ? null : <FieldError id={ERROR_ID}>{problem.message}</FieldError>}
    </FieldSet>
  );
}

function UserSelectOrInput({
  label,
  help,
  choices,
  problem,
}: Readonly<{
  label: string;
  help: string | undefined;
  choices: readonly ChoiceView[];
  problem: FieldProblem | undefined;
}>) {
  const ids = [help === undefined ? null : "user-help", problem === undefined ? null : ERROR_ID];
  const describedBy = ids.filter((id) => id !== null).join(" ") || undefined;
  const invalid = problem === undefined ? undefined : true;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={FIELD}>{label}</FieldLabel>
      {choices.length > 0 ? (
        <NativeSelect
          id={FIELD}
          name={FIELD}
          className="w-full"
          defaultValue={problem?.entered ?? choices[0]?.value}
          aria-describedby={describedBy}
          aria-invalid={invalid}
        >
          {choices.map((choice) => (
            <NativeSelectOption key={choice.value} value={choice.value}>
              {choice.label === choice.value ? choice.value : `${choice.label} (${choice.value})`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <Input
          id={FIELD}
          name={FIELD}
          defaultValue={problem?.entered}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete="username"
          spellCheck={false}
        />
      )}
      {help === undefined ? null : <FieldDescription id="user-help">{help}</FieldDescription>}
      {problem === undefined ? null : <FieldError id={ERROR_ID}>{problem.message}</FieldError>}
    </Field>
  );
}

/**
 * The simulated sign-in: pick one of the offered users, or type an id when the launch options
 * and the fixture offer none. No password is asked (WCAG 2.2 SC 3.3.8).
 */
export function SignInStep({ view }: Readonly<{ view: SignInView }>) {
  const patient = view.userType === "patient";
  const label = patient ? "Patient" : "Practitioner";
  const { choices, problem } = view;
  return (
    <StepForm action={view.action} token={view.token}>
      <FieldGroup>
        {choices.length > 0 && choices.length <= MAX_RADIO_USERS ? (
          <UserList
            legend={`Sign in as this ${label.toLowerCase()}`}
            choices={choices}
            problem={problem}
          />
        ) : (
          <UserSelectOrInput
            label={label}
            help={
              choices.length > 0
                ? undefined
                : patient
                  ? "The launch names no patient: type the ehr_id to sign in as, in the 8-4-4-4-12 hex form of a UUID."
                  : "The launch names no practitioner: type a practitioner id of a to z, 0 to 9 and hyphens."
            }
            choices={choices}
            problem={problem}
          />
        )}
        <p className="flex gap-2 text-sm text-muted-foreground">
          <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          No password is asked.
        </p>
        <div>
          <Button type="submit">Sign in</Button>
        </div>
      </FieldGroup>
    </StepForm>
  );
}
