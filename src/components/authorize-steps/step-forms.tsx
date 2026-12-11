// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleCheckIcon, CircleMinusIcon, CircleSlashIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type {
  ChoiceView,
  ConsentView,
  EhrPickerView,
  EpisodePickerView,
  FieldProblem,
  SignInView,
} from "./view";

/** The form field that carries the sealed step token back to the server. */
export const STEP_TOKEN_FIELD = "step_token";

function StepCard({
  title,
  description,
  children,
}: Readonly<{ title: string; description: ReactNode; children: ReactNode }>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function StepForm({
  action,
  token,
  children,
}: Readonly<{ action: string; token: string; children: ReactNode }>) {
  return (
    <form method="post" action={action}>
      <input type="hidden" name={STEP_TOKEN_FIELD} value={token} />
      <FieldGroup>{children}</FieldGroup>
    </form>
  );
}

/**
 * One server-checked field: a list when there are choices, a text box for a typed id otherwise,
 * with its label, help text and the server's refusal wired to it (WCAG 2.2 SC 1.3.1, 3.3.1).
 */
function ChoiceField({
  name,
  label,
  help,
  choices,
  problem,
  autoComplete,
}: Readonly<{
  name: string;
  label: string;
  help: string;
  choices: readonly ChoiceView[];
  problem: FieldProblem | undefined;
  autoComplete?: string;
}>) {
  const helpId = `${name}-help`;
  const errorId = `${name}-error`;
  const describedBy = problem === undefined ? helpId : `${helpId} ${errorId}`;
  const invalid = problem === undefined ? undefined : true;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      {choices.length > 0 ? (
        <NativeSelect
          id={name}
          name={name}
          className="w-full"
          defaultValue={problem?.entered ?? choices[0]?.value}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete={autoComplete}
        >
          {choices.map((choice) => (
            <NativeSelectOption key={choice.value} value={choice.value}>
              {choice.label === choice.value ? choice.value : `${choice.label} (${choice.value})`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <Input
          id={name}
          name={name}
          defaultValue={problem?.entered}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete={autoComplete ?? "off"}
          spellCheck={false}
        />
      )}
      <FieldDescription id={helpId}>{help}</FieldDescription>
      {problem === undefined ? null : <FieldError id={errorId}>{problem.message}</FieldError>}
    </Field>
  );
}

/** The simulated sign-in: choose or type a user; any password is accepted (WCAG 2.2 SC 3.3.8). */
export function SignInForm({ view }: Readonly<{ view: SignInView }>) {
  const patient = view.userType === "patient";
  const listed = view.choices.length > 0;
  return (
    <StepCard
      title={patient ? "Sign in as a patient" : "Sign in as a practitioner"}
      description="No real account exists here. Pick a synthetic user; any password is accepted, including none."
    >
      <StepForm action={view.action} token={view.token}>
        <ChoiceField
          name="user"
          label={patient ? "Patient (EHR id)" : "Practitioner"}
          help={
            listed
              ? "The launch options name these users."
              : patient
                ? "The launch options name no patient: type the EHR id to sign in as, in the 8-4-4-4-12 form of a UUID."
                : "The launch options name no practitioner: type a practitioner id of a to z, 0 to 9 and hyphens."
          }
          choices={view.choices}
          problem={view.problem}
          autoComplete="username"
        />
        <Field>
          <FieldLabel htmlFor="password">Password (optional)</FieldLabel>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            aria-describedby="password-help"
          />
          <FieldDescription id="password-help">
            The simulation accepts any password and never stores it. Paste and password managers
            work.
          </FieldDescription>
        </Field>
        <div>
          <Button type="submit">Sign in</Button>
        </div>
      </StepForm>
    </StepCard>
  );
}

/** The simulated consent: every scope in plain language, then Allow or Deny. */
export function ConsentForm({ view }: Readonly<{ view: ConsentView }>) {
  return (
    <StepCard
      title={`${view.request.clientId} asks for access`}
      description={`You are signed in as ${view.user}. Allow sends a code to the app; Deny sends error access_denied.`}
    >
      <div className="flex flex-col gap-6">
        <section aria-labelledby="granted-heading" className="flex flex-col gap-2">
          <h3 id="granted-heading" className="font-medium">
            The app may
          </h3>
          <ul className="flex flex-col gap-3">
            {view.granted.map((scope) => (
              <li key={scope.scope} className="flex gap-2">
                <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span>
                    <span className="sr-only">Granted: </span>
                    {scope.summary}
                  </span>
                  <code className="text-sm break-all text-muted-foreground">{scope.scope}</code>
                  {scope.details.map((detail) => (
                    <span key={detail} className="flex gap-1 text-sm text-muted-foreground">
                      {scope.broad ? (
                        <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      ) : null}
                      {detail}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
        {view.narrowed.length === 0 ? null : (
          <section aria-labelledby="narrowed-heading" className="flex flex-col gap-2">
            <h3 id="narrowed-heading" className="font-medium">
              Granted in part
            </h3>
            <ul className="flex flex-col gap-2">
              {view.narrowed.map((item) => (
                <li key={item.requested} className="flex gap-2 text-sm">
                  <CircleMinusIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 wrap-anywhere">
                    Asked for <code>{item.requested}</code>; the client registration allows only{" "}
                    <code>{item.grantedAs.join(" ")}</code>.
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {view.withheld.length === 0 ? null : (
          <section aria-labelledby="withheld-heading" className="flex flex-col gap-2">
            <h3 id="withheld-heading" className="font-medium">
              Not granted
            </h3>
            <ul className="flex flex-col gap-2">
              {view.withheld.map((item) => (
                <li key={item.scope} className="flex gap-2 text-sm">
                  <CircleSlashIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 wrap-anywhere">
                    <span className="sr-only">Not granted: </span>
                    <code>{item.scope}</code>: {item.reason}.
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <StepForm action={view.action} token={view.token}>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" name="decision" value="approve">
              Allow
            </Button>
            <Button type="submit" name="decision" value="deny" variant="outline">
              Deny
            </Button>
          </div>
        </StepForm>
      </div>
    </StepCard>
  );
}

/** The simulated EHR picker (SMART on openEHR, "Context Selection"). */
export function EhrPickerForm({ view }: Readonly<{ view: EhrPickerView }>) {
  const listed = view.choices.length > 0;
  return (
    <StepCard
      title="Pick the EHR in context"
      description="The app asked for launch/patient; the EHR you pick is the ehrId the app receives."
    >
      <StepForm action={view.action} token={view.token}>
        <ChoiceField
          name="ehrId"
          label="EHR"
          help={
            listed
              ? "The launch options name these EHRs."
              : "The launch options name no EHR: type an EHR id in the 8-4-4-4-12 form of a UUID."
          }
          choices={view.choices}
          problem={view.problem}
        />
        <div>
          <Button type="submit" name="decision" value="pick">
            Use this EHR
          </Button>
        </div>
      </StepForm>
    </StepCard>
  );
}

/** The simulated episode picker (SMART on openEHR, "Experimental: Episode Context"). */
export function EpisodePickerForm({ view }: Readonly<{ view: EpisodePickerView }>) {
  return (
    <StepCard
      title="Pick the episode in context"
      description={
        view.ehrId === undefined
          ? "The app asked for launch/episode, but no EHR is in context, so no episode can be chosen."
          : `The app asked for launch/episode; the episode is a folder of the directory of EHR ${view.ehrId}.`
      }
    >
      <StepForm action={view.action} token={view.token}>
        {view.ehrId === undefined ? null : (
          <ChoiceField
            name="episodeId"
            label="Episode"
            help={
              view.choices.length > 0
                ? "The episodes of this EHR."
                : "Type the directory path of the episode folder, such as episodes/episode-1."
            }
            choices={view.choices}
            problem={view.problem}
          />
        )}
        <div className="flex flex-wrap gap-3">
          {view.ehrId === undefined ? null : (
            <Button type="submit" name="decision" value="pick">
              Use this episode
            </Button>
          )}
          <Button type="submit" name="decision" value="none" variant="outline">
            Continue without an episode
          </Button>
        </div>
      </StepForm>
    </StepCard>
  );
}
