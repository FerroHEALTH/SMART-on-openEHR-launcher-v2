// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { revalidateLogic } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { LogInIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAppForm } from "@/components/form/app-form";
import { fieldControlId } from "@/components/form/field-parts";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  checkIssuer,
  issuerFormSchema,
  SAMPLE_APP_CLIENT_ID,
  sampleAppScope,
} from "@/lib/sample-app/config";
import { beginLaunch } from "@/lib/sample-app/flow";
import type { LaunchProblem } from "@/lib/sample-app/problems";
import { browserEnvironment, useOrigin } from "./browser";
import { ProblemAlert } from "./problem-alert";

/** Says what the sample app sends, so a developer can compare it with the consent screen. */
function RequestSummary({ standalone }: Readonly<{ standalone: boolean }>) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="font-medium">client_id</dt>
      <dd className="font-mono break-all">{SAMPLE_APP_CLIENT_ID}</dd>
      <dt className="font-medium">scope</dt>
      <dd className="font-mono break-all">{sampleAppScope(standalone ? "standalone" : "ehr")}</dd>
    </dl>
  );
}

/**
 * The form that starts a standalone launch: the issuer the launcher shows for it. The sample app
 * launches only against this launcher.
 */
export function IssuerForm() {
  const origin = useOrigin();
  const navigate = useNavigate();
  const schema = useMemo(() => issuerFormSchema(origin), [origin]);
  const form = useAppForm({
    defaultValues: { iss: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmitInvalid: () => document.getElementById(fieldControlId("iss"))?.focus(),
    onSubmit: async ({ value }) => {
      const iss = checkIssuer(value.iss, origin);
      if (!iss.ok) return;
      await navigate({ to: "/sample-app/launch", search: { iss: iss.value } });
    },
  });
  return (
    <section aria-labelledby="standalone-heading" className="flex flex-col gap-4">
      <h2 id="standalone-heading" className="text-lg font-semibold text-primary">
        Start a standalone launch
      </h2>
      <p className="text-sm text-muted-foreground">
        An EHR launch opens the sample app with iss and launch already set. For a standalone launch,
        choose a standalone launch type in the launcher and paste its issuer here, or use Launch the
        sample app there.
      </p>
      <RequestSummary standalone />
      <form
        noValidate
        aria-label="Standalone launch"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.AppField name="iss">
          {(field) => (
            <field.TextField
              label="Issuer URL (iss)"
              description={`The issuer the launcher shows, starting with ${origin || "this launcher's address"}.`}
              type="url"
              autoComplete="url"
              spellCheck={false}
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.SubmitButton className="h-9 w-full sm:w-fit">
            <LogInIcon aria-hidden="true" data-icon="inline-start" />
            Launch
          </form.SubmitButton>
        </form.AppForm>
      </form>
    </section>
  );
}

type StartState =
  | { readonly kind: "starting" }
  | { readonly kind: "redirecting" }
  | { readonly kind: "failed"; readonly problem: LaunchProblem };

/**
 * Starts the authorization code flow in the browser for `iss`, and `launch` in an EHR launch, and
 * moves to the authorization server; a problem is shown with a way to try again.
 */
export function LaunchStarter({ iss, launch }: Readonly<{ iss: string; launch?: string }>) {
  const [state, setState] = useState<StartState>({ kind: "starting" });
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  useEffect(() => {
    // React runs an effect twice in development; one attempt starts one launch.
    if (started.current === attempt) return;
    started.current = attempt;
    setState({ kind: "starting" });
    void beginLaunch({ iss, launch }, browserEnvironment()).then((result) => {
      if (!result.ok) {
        setState({ kind: "failed", problem: result.error });
        return;
      }
      setState({ kind: "redirecting" });
      window.location.assign(result.value);
    });
  }, [iss, launch, attempt]);

  return (
    <section aria-labelledby="start-heading" className="flex flex-col gap-4">
      <h2 id="start-heading" className="text-lg font-semibold text-primary">
        {launch === undefined ? "Standalone launch" : "EHR launch"}
      </h2>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-medium">iss</dt>
        <dd className="font-mono break-all">{iss}</dd>
      </dl>
      <RequestSummary standalone={launch === undefined} />
      <p role="status" className="flex items-center gap-2 text-sm">
        {state.kind === "failed" ? (
          "The launch stopped."
        ) : (
          <>
            <Spinner aria-hidden="true" />
            {state.kind === "starting"
              ? "Reading the discovery document."
              : "Going to the authorization server."}
          </>
        )}
      </p>
      {state.kind === "failed" ? (
        <ProblemAlert problem={state.problem}>
          <Button
            type="button"
            variant="outline"
            className="mt-2 h-9"
            onClick={() => setAttempt((n) => n + 1)}
          >
            <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
            Try again
          </Button>
        </ProblemAlert>
      ) : null}
    </section>
  );
}
