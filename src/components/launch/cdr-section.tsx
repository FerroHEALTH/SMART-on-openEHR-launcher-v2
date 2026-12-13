// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { withForm } from "@/components/form/app-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { CheckRemoteCdrResult } from "@/server/remote-cdr/functions";
import { checkRemoteCdr } from "@/server/remote-cdr/functions";
import { type CheckRemoteCdrInput, checkRemoteCdrMutation } from "@/server/remote-cdr/queries";
import { launchFormOptions } from "./launch-form-options";

const AUTH_CHOICES = [
  { value: "none", label: "No login" },
  { value: "basic", label: "Basic: user and password" },
  { value: "bearer", label: "Bearer token" },
] as const;

function CheckResult({ result }: Readonly<{ result: CheckRemoteCdrResult }>) {
  switch (result.outcome) {
    case "passed": {
      const { report } = result;
      const product = [report.solution, report.solutionVersion].filter((v) => v !== null);
      return (
        <Alert>
          <AlertTitle>The CDR passed the check</AlertTitle>
          <AlertDescription>
            <p>
              {report.baseUrl} speaks ITS-REST {report.version}
              {product.length > 0 ? ` (${product.join(" ")})` : ""}. Launches use it for 24 hours.
            </p>
            {report.notes.length > 0 ? (
              <ul className="list-disc pl-5">
                {report.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </AlertDescription>
        </Alert>
      );
    }
    case "failed":
    case "refused":
    case "unavailable":
      return (
        <Alert variant="destructive">
          <AlertTitle>The CDR cannot be used</AlertTitle>
          <AlertDescription>{result.description}</AlertDescription>
        </Alert>
      );
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

/**
 * The CDR section of the launch form: the configured CDR, or a CDR the developer names, checked
 * before it is used (docs/architecture.md section 3.12). The login stays in this component and in
 * the check's POST body; it never enters the form values or the page URL.
 */
export const CdrSection = withForm({
  ...launchFormOptions,
  props: { sessionMode: false },
  render: function CdrSectionRender({ form, sessionMode }) {
    const cdrUrl = useStore(form.store, (state) => state.values.cdrUrl);
    const cdrAuth = useStore(form.store, (state) => state.values.cdrAuth);
    const descriptor = useStore(form.store, (state) => state.values.cdrDescriptor);
    const [username, setUsername] = useState("");
    const [secret, setSecret] = useState("");
    const id = useId();
    const run = useServerFn(checkRemoteCdr);
    const queryClient = useQueryClient();
    const check = useMutation(checkRemoteCdrMutation(run, queryClient));
    const authChoices = sessionMode ? AUTH_CHOICES : AUTH_CHOICES.slice(0, 1);
    const changed = () => {
      form.setFieldValue("cdrDescriptor", "");
      check.reset();
    };

    function input(): CheckRemoteCdrInput {
      const baseUrl = cdrUrl.trim();
      switch (cdrAuth) {
        case "basic":
          return { baseUrl, credential: { kind: "basic", username, password: secret } };
        case "bearer":
          return { baseUrl, credential: { kind: "bearer", token: secret } };
        default:
          return { baseUrl, credential: { kind: "none" } };
      }
    }

    return (
      <FieldSet>
        {/* A mounted field, so setting the descriptor runs the listener that writes the URL. */}
        <form.Field name="cdrDescriptor">{() => null}</form.Field>
        <FieldLegend variant="label">CDR</FieldLegend>
        <FieldDescription>
          Leave the base URL empty to use the CDR this launcher is configured with. A CDR you name
          must hold synthetic data only: the launcher reads its EHR ids and directory.
        </FieldDescription>
        <FieldGroup className="gap-4">
          <form.AppField name="cdrUrl" listeners={{ onChange: changed }}>
            {(field) => (
              <field.TextField
                label="CDR base URL"
                description="An https URL that ends in /v1, such as https://cdr.example.org/openehr/rest/v1."
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
          <form.AppField name="cdrAuth" listeners={{ onChange: changed }}>
            {(field) => (
              <field.RadioGroupField
                label="CDR login"
                description={
                  sessionMode
                    ? "Sent once to the check; the launcher keeps it sealed in a cookie of this browser for 8 hours."
                    : "This launcher reaches CDRs without a login only."
                }
                choices={authChoices}
              />
            )}
          </form.AppField>
          {cdrAuth === "basic" ? (
            <Field>
              <FieldLabel htmlFor={`${id}-user`}>CDR user</FieldLabel>
              <Input
                id={`${id}-user`}
                className="h-9"
                autoComplete="off"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  changed();
                }}
              />
            </Field>
          ) : null}
          {cdrAuth === "none" ? null : (
            <Field>
              <FieldLabel htmlFor={`${id}-secret`}>
                {cdrAuth === "basic" ? "CDR password" : "CDR bearer token"}
              </FieldLabel>
              <Input
                id={`${id}-secret`}
                className="h-9"
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(event) => {
                  setSecret(event.target.value);
                  changed();
                }}
              />
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={cdrUrl.trim() === "" || check.isPending}
              onClick={() =>
                check.mutate(input(), {
                  // Runs after the factory's onSuccess has seeded the strip's read of this CDR.
                  onSuccess: (result) => {
                    form.setFieldValue(
                      "cdrDescriptor",
                      result.outcome === "passed" ? result.descriptor : "",
                    );
                  },
                })
              }
            >
              {check.isPending ? <Spinner aria-hidden="true" /> : null}
              Check the CDR
            </Button>
            {descriptor === "" && cdrUrl === "" ? null : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  form.setFieldValue("cdrUrl", "");
                  form.setFieldValue("cdrAuth", "none");
                  setUsername("");
                  setSecret("");
                  changed();
                }}
              >
                Use the configured CDR
              </Button>
            )}
          </div>
          <div role="status" aria-live="polite" aria-busy={check.isPending}>
            {check.data === undefined ? (
              descriptor !== "" ? (
                <p className="text-sm text-muted-foreground">
                  Launches use the CDR at {cdrUrl}, checked earlier.
                </p>
              ) : cdrUrl.trim() !== "" ? (
                <p className="text-sm text-muted-foreground">Check the CDR before you launch.</p>
              ) : null
            ) : (
              <CheckResult result={check.data} />
            )}
            {check.error === null ? null : (
              <Alert variant="destructive">
                <AlertTitle>The check did not run</AlertTitle>
                <AlertDescription>{check.error.message}</AlertDescription>
              </Alert>
            )}
          </div>
        </FieldGroup>
      </FieldSet>
    );
  },
});
