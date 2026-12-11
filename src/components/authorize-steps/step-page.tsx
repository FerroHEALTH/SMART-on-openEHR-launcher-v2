// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon, FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import type { BuildInfo } from "@/lib/build-info";
import { pageTitle } from "@/lib/page-title";
import { ConsentStep } from "./consent-step";
import { EhrStep } from "./ehr-step";
import { EpisodeStep } from "./episode-step";
import { FlowDocument } from "./flow-document";
import { SignInStep } from "./sign-in-step";
import { STEP_LABELS, type StepName, type StepView } from "./view";

/** Returns the document title of a step page (WCAG 2.2 SC 2.4.2). */
export function stepTitle(step: StepName): string {
  return pageTitle(`${STEP_LABELS[step]} (simulated)`);
}

function heading(view: StepView): ReactNode {
  switch (view.step) {
    case "sign-in":
      return "Sign in to the simulated EHR";
    case "consent":
      return (
        <>
          Allow client <code className="font-mono">{view.request.clientId}</code> to use your data?
        </>
      );
    case "ehr-picker":
      return "Choose the EHR for this launch";
    case "episode-picker":
      return view.ehr === undefined
        ? "Choose the episode for this launch"
        : `Choose the episode for ${view.ehr.label}`;
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

function description(view: StepView): string {
  switch (view.step) {
    case "sign-in":
      return view.userType === "patient"
        ? "Pick the synthetic patient to sign in as. The patient's EHR becomes the ehrId the app receives."
        : "Pick the synthetic practitioner to sign in as. The user id becomes the token's sub.";
    case "consent":
      return "Allow sends an authorization code to the app; Deny sends the error access_denied.";
    case "ehr-picker":
      return view.named
        ? "The app asked for launch/patient. Choose one of the EHRs this launch names; it becomes the ehrId the app receives."
        : "The app asked for launch/patient. The EHR you choose becomes the ehrId the app receives.";
    case "episode-picker":
      return "The app asked for launch/episode. The episode you choose becomes the episodeId the app receives.";
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

function StepBody({ view }: Readonly<{ view: StepView }>) {
  switch (view.step) {
    case "sign-in":
      return <SignInStep view={view} />;
    case "consent":
      return <ConsentStep view={view} />;
    case "ehr-picker":
      return <EhrStep view={view} />;
    case "episode-picker":
      return <EpisodeStep view={view} />;
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

function Fact({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-medium">{term}</dt>
      <dd className="font-mono break-all text-muted-foreground">{children}</dd>
    </div>
  );
}

/** The authorize request in a native disclosure, so a developer can check what the app sent. */
function RequestDetails({ view }: Readonly<{ view: StepView }>) {
  const { request } = view;
  return (
    <details className="group rounded-xl bg-card px-4 py-3 text-sm ring-1 ring-foreground/10">
      <summary className="min-h-6 cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        The authorization request
      </summary>
      <dl className="flex flex-col gap-2 pt-3">
        <Fact term="Launch type">
          {request.launchType === "ehr" ? "EHR launch" : "Standalone launch"}
        </Fact>
        <Fact term="client_id">{request.clientId}</Fact>
        <Fact term="redirect_uri">{request.redirectUri}</Fact>
        <Fact term="scope (as requested)">{request.scope}</Fact>
        <Fact term="Issuer">{request.issuer}</Fact>
      </dl>
    </details>
  );
}

/**
 * Lays out one simulated step of the authorize flow as a whole document: a card with the step
 * number, a "Simulated" badge, the page's one `h1` and the step's form, then the request it
 * belongs to. No specification governs the layout: our own design (the design study on #26).
 *
 * The page works without script: each form is a native `POST` or `GET`, so the server answers
 * with the next page, the same page filtered, or the redirect to the app.
 */
export function StepPage({
  view,
  stylesheet,
  buildInfo,
}: Readonly<{ view: StepView; stylesheet: string; buildInfo: BuildInfo }>) {
  const total = view.done.length + view.remaining.length;
  return (
    <FlowDocument
      title={stepTitle(view.step)}
      stylesheet={stylesheet}
      buildInfo={buildInfo}
      width={view.step === "ehr-picker" ? "wide" : "narrow"}
    >
      <Card>
        <CardHeader className="gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              Step {view.done.length + 1} of {total}
            </p>
            <Badge variant="secondary">
              <FlaskConicalIcon aria-hidden="true" />
              Simulated
            </Badge>
          </div>
          <h1 className="font-heading text-xl font-semibold tracking-tight wrap-anywhere">
            {heading(view)}
          </h1>
          <CardDescription>{description(view)}</CardDescription>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          {view.notice === undefined ? null : (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>Nothing was changed</AlertTitle>
              <AlertDescription>{view.notice}</AlertDescription>
            </Alert>
          )}
          <StepBody view={view} />
        </CardContent>
      </Card>
      <RequestDetails view={view} />
    </FlowDocument>
  );
}
