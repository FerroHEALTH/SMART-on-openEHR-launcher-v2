// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon, CircleCheckIcon, CircleIcon, FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { APP_NAME, pageTitle } from "@/lib/page-title";
import { ConsentForm, EhrPickerForm, EpisodePickerForm, SignInForm } from "./step-forms";
import { STEP_LABELS, type StepName, type StepView } from "./view";

const HEADINGS: Readonly<Record<StepName, string>> = {
  "sign-in": "Sign in to the simulated EHR",
  consent: "Allow the app to access the EHR?",
  "ehr-picker": "Choose the EHR for this launch",
  "episode-picker": "Choose the episode for this launch",
};

/** Returns the document title of a step page (WCAG 2.2 SC 2.4.2). */
export function stepTitle(step: StepName): string {
  return pageTitle(`${STEP_LABELS[step]} (simulated)`);
}

function Progress({ view }: Readonly<{ view: StepView }>) {
  const steps = [...view.done, ...view.remaining];
  return (
    <nav aria-label="Simulated steps">
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {steps.map((step, index) => {
          const done = index < view.done.length;
          const current = index === view.done.length;
          const Icon = done ? CircleCheckIcon : current ? CircleAlertIcon : CircleIcon;
          return (
            <li
              key={step}
              aria-current={current ? "step" : undefined}
              className={
                current
                  ? "flex items-center gap-1 font-medium"
                  : "flex items-center gap-1 text-muted-foreground"
              }
            >
              <Icon aria-hidden="true" className="size-4" />
              {index + 1}. {STEP_LABELS[step]}
              {done ? " (done)" : current ? " (now)" : ""}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Fact({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm font-medium">{term}</dt>
      <dd className="font-mono text-sm break-all text-muted-foreground">{children}</dd>
    </div>
  );
}

function RequestDetails({ view }: Readonly<{ view: StepView }>) {
  const { request } = view;
  return (
    <section aria-labelledby="request-heading" className="flex flex-col gap-3">
      <h2 id="request-heading" className="font-heading text-lg font-semibold">
        The authorization request
      </h2>
      <dl className="flex flex-col gap-2">
        <Fact term="Launch type">
          {request.launchType === "ehr" ? "EHR launch" : "Standalone launch"}
        </Fact>
        <Fact term="client_id">{request.clientId}</Fact>
        <Fact term="redirect_uri">{request.redirectUri}</Fact>
        <Fact term="scope (as requested)">{request.scope}</Fact>
        <Fact term="Issuer">{request.issuer}</Fact>
      </dl>
    </section>
  );
}

function StepForm({ view }: Readonly<{ view: StepView }>) {
  switch (view.step) {
    case "sign-in":
      return <SignInForm view={view} />;
    case "consent":
      return <ConsentForm view={view} />;
    case "ehr-picker":
      return <EhrPickerForm view={view} />;
    case "episode-picker":
      return <EpisodePickerForm view={view} />;
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

/**
 * Lays out one simulated step of the authorize flow as a whole document: the sandbox notice, the
 * progress, the step's form and the request it belongs to.
 *
 * The page works without script: each form is a native `POST`, so the server answers with the next
 * page or the redirect to the app.
 */
export function StepPage({ view, stylesheet }: Readonly<{ view: StepView; stylesheet: string }>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="no-referrer" />
        <title>{stepTitle(view.step)}</title>
        <link rel="stylesheet" href={stylesheet} />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-foreground focus:ring-3 focus:ring-ring"
        >
          Skip to main content
        </a>
        <header className="border-b">
          <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-3 px-4 py-3">
            <p className="font-medium">{APP_NAME}</p>
            <Badge variant="secondary">
              <FlaskConicalIcon aria-hidden="true" />
              Simulated EHR screen
            </Badge>
          </div>
        </header>
        <main id="main" className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
          <div className="flex flex-col gap-3">
            <Progress view={view} />
            <h1 className="font-heading text-2xl font-semibold tracking-tight">
              {HEADINGS[view.step]}
            </h1>
          </div>
          {view.notice === undefined ? null : (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>Nothing was changed</AlertTitle>
              <AlertDescription>{view.notice}</AlertDescription>
            </Alert>
          )}
          {/* A standing notice, not a live update: role="note" keeps it out of the live regions. */}
          <Alert role="note" aria-labelledby="sandbox-notice">
            <FlaskConicalIcon aria-hidden="true" />
            <AlertTitle>
              <h2 id="sandbox-notice">A simulation in a test sandbox</h2>
            </AlertTitle>
            <AlertDescription>
              This page stands in for a real EHR's screen. Every record is synthetic and the tokens
              are signed with sandbox keys. Never use the launcher with real patient data or against
              a production system.
            </AlertDescription>
          </Alert>
          <StepForm view={view} />
          <RequestDetails view={view} />
        </main>
      </body>
    </html>
  );
}
