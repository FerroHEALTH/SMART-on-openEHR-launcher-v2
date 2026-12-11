// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  ExternalLinkIcon,
  FlaskConicalIcon,
  HospitalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { SIMULATED_ERROR_LABELS } from "@/components/launch/choices";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EhrFrameProblem, EhrFrameView, FrameEpisode } from "@/server/ehr-frame/frame";
import { PatientBanner } from "./patient-banner";

const LINK_CLASS =
  "inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 hover:text-primary-hover hover:underline";

// NOTE: HTML Living Standard §4.8.5 (iframe sandbox): scripts run the app, same-origin keeps its
// own storage and origin for the token request, forms post the simulated sign-in and consent.
const SANDBOX = "allow-scripts allow-same-origin allow-forms";
// NOTE: Clipboard API §6.1 ("clipboard-write" policy): lets an app's copy buttons work in a frame
// of another origin; no other feature is delegated.
const ALLOW = "clipboard-write";

/**
 * Lays out the simulated EHR: its one heading, the sandbox statement, the links around the app
 * and the `main` landmark the skip link targets.
 */
function FrameShell({
  children,
  aside,
  appUrl,
}: Readonly<{ children: ReactNode; aside?: ReactNode; appUrl?: string }>) {
  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-4">
      <header className="flex flex-col gap-2 border-b pb-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <HospitalIcon aria-hidden="true" className="size-6 shrink-0" />
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Simulated EHR</h1>
            <Badge className="bg-warning-ground text-warning">
              <FlaskConicalIcon aria-hidden="true" />
              Sandbox: synthetic data
            </Badge>
          </div>
          <nav aria-label="Simulated EHR" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {appUrl === undefined ? null : (
              <a href={appUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                <ExternalLinkIcon aria-hidden="true" className="mr-1 size-4" />
                Open the app in a new tab
              </a>
            )}
            <Link to="/" className={LINK_CLASS}>
              Back to the launcher
            </Link>
          </nav>
        </div>
        <p className="text-sm text-muted-foreground">
          This is a simulated EHR in a test sandbox, not a real clinical system. Tokens are signed
          with sandbox keys and every record is synthetic demo data; never use it with real patient
          data or a production system.
        </p>
        {aside}
      </header>
      <main id="main" className="flex min-w-0 flex-col gap-4">
        {children}
      </main>
    </div>
  );
}

function episodeText(episode: FrameEpisode): ReactNode {
  switch (episode.kind) {
    case "chosen":
      return (
        <>
          {episode.label === null ? null : <span>{episode.label} </span>}
          <code className="font-mono text-xs break-all">{episode.episodeId}</code>
        </>
      );
    case "ask":
      return "Chosen by the user during the launch";
    case "none":
      return "No episode";
    default: {
      const unreachable: never = episode;
      return unreachable;
    }
  }
}

function userText(view: EhrFrameView): ReactNode {
  if (view.userType === "patient") return "The patient signs in";
  if (view.practitioners.length === 0) return "Any practitioner of the fixture, at sign-in";
  return view.practitioners
    .map((p) => (p.name === null ? p.id : `${p.name}${p.role === null ? "" : `, ${p.role}`}`))
    .join("; ");
}

/** Renders the context strip: the user, the episode and the banner value the app receives. */
function ContextStrip({ view }: Readonly<{ view: EhrFrameView }>) {
  return (
    <section aria-labelledby="frame-context-heading" className="flex flex-col gap-2">
      <h2 id="frame-context-heading" className="text-sm font-semibold text-primary">
        Launch context
      </h2>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted-foreground">
            {view.userType === "patient" ? "User" : "Practitioner"}
          </dt>
          <dd className="min-w-0 break-words">{userText(view)}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted-foreground">Episode</dt>
          <dd className="min-w-0 break-words">{episodeText(view.episode)}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted-foreground">need_patient_banner</dt>
          <dd>
            <code className="font-mono text-xs">{String(view.needPatientBanner)}</code>
            {view.needPatientBanner ? ": the app shows the patient banner" : ": the EHR shows it"}
          </dd>
        </div>
      </dl>
      {view.banner === null ? (
        <p className="text-sm">
          EHR in context: <code className="font-mono text-xs break-all">{view.ehrId}</code>. The
          launch options hide the frame's banner.
        </p>
      ) : null}
    </section>
  );
}

/** Renders the simulated EHR with the app in a sandboxed frame. */
export function EhrFramePage({ view }: Readonly<{ view: EhrFrameView }>) {
  const title = `App: ${view.appName}`;
  return (
    <FrameShell
      appUrl={view.appUrl}
      aside={
        view.simulatedError === null ? null : (
          <p>
            <Badge variant="outline">
              <TriangleAlertIcon aria-hidden="true" />
              Simulated error: {SIMULATED_ERROR_LABELS[view.simulatedError]}
            </Badge>
          </p>
        )
      }
    >
      {view.banner === null ? null : <PatientBanner banner={view.banner} />}
      <ContextStrip view={view} />
      <section aria-labelledby="frame-app-heading" className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="frame-app-heading" className="text-sm font-semibold text-primary">
            {view.appName}
          </h2>
          <Button asChild variant="link" className="h-6 p-0">
            <a href="#frame-end">Skip past the app frame</a>
          </Button>
        </div>
        <iframe
          title={title}
          src={view.appUrl}
          sandbox={SANDBOX}
          allow={ALLOW}
          referrerPolicy="no-referrer"
          className="h-[75vh] min-h-96 w-full rounded-lg border bg-background"
        />
        <p id="frame-end" tabIndex={-1} className="text-sm text-muted-foreground">
          End of the app frame. If your app does not load inside a frame, open it in a new tab with
          the link at the top of the page.
        </p>
      </section>
    </FrameShell>
  );
}

/** Renders the frame page's refusal of an app URL, with what to do about it. */
export function EhrFrameRefusal({ problem }: Readonly<{ problem: EhrFrameProblem }>) {
  return (
    <FrameShell>
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>The EHR frame cannot load this app</AlertTitle>
        <AlertDescription>{problem.message}</AlertDescription>
      </Alert>
      <p className="text-sm">
        <Link to="/" className={LINK_CLASS}>
          Go to the launcher and launch again
        </Link>
      </p>
    </FrameShell>
  );
}
