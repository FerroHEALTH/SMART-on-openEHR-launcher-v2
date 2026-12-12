// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { useHydrated } from "@tanstack/react-router";
import { CircleCheckIcon, InfoIcon, KeyRoundIcon } from "lucide-react";
import { useRef, useState } from "react";
import { withForm } from "@/components/form/app-form";
import { Button } from "@/components/ui/button";
import type { LaunchFormValues } from "@/lib/launch/form-values";
import {
  type SampleAppMisfit,
  sampleAppMisfits,
  withSampleAppClient,
} from "@/lib/launch/sample-app-client";
import { SAMPLE_APP_CLIENT_ID, sampleAppRedirectUri } from "@/lib/sample-app/config";
import { launchFormOptions } from "./launch-form-options";

const ICON = "mr-1.5 inline size-4 align-text-bottom";

/** The client registration as one string, so a change to it is seen with a primitive selector. */
function registrationOf(values: LaunchFormValues): string {
  return JSON.stringify([
    values.clientMode,
    values.clientType,
    values.clientId,
    values.redirectUris,
  ]);
}

function misfitText(misfit: SampleAppMisfit, clientId: string): string {
  switch (misfit) {
    case "client-id":
      return clientId.trim() === "" ? "no client id" : `the client id “${clientId.trim()}”`;
    case "redirect-uri":
      return "no redirect URI that is the sample app’s";
    case "client-type":
      return "a confidential client type";
    default: {
      const unreachable: never = misfit;
      return unreachable;
    }
  }
}

function sameMisfits(a: readonly SampleAppMisfit[], b: readonly SampleAppMisfit[]): boolean {
  return a.length === b.length && a.every((misfit, index) => misfit === b[index]);
}

function joined(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

/**
 * Says why the sample app cannot launch with the registered client in the launch options, and
 * offers to fill in the sample app's client: client id `sample-app`, a public client and its
 * redirect URI on the launcher at `origin`. No specification governs this: our own design (#241).
 */
export const SampleAppClientNote = withForm({
  ...launchFormOptions,
  props: { origin: "" },
  render: function SampleAppClientNoteRender({ form, origin }) {
    const hydrated = useHydrated();
    const reasons = useStore(
      form.store,
      (state) => sampleAppMisfits(state.values, origin),
      sameMisfits,
    );
    const clientId = useStore(form.store, (state) => state.values.clientId);
    const registration = useStore(form.store, (state) => registrationOf(state.values));
    const [filled, setFilled] = useState<string | undefined>(undefined);
    const confirmation = useRef<HTMLParagraphElement>(null);
    const redirectUri = sampleAppRedirectUri(origin);

    const fill = () => {
      const next = withSampleAppClient(form.state.values, origin);
      form.setFieldValue("clientType", next.clientType);
      form.setFieldValue("redirectUris", next.redirectUris);
      form.setFieldValue("clientId", next.clientId);
      setFilled(registrationOf(next));
      // The button leaves the page, so the focus goes to the sentence that says what changed.
      requestAnimationFrame(() => confirmation.current?.focus());
    };

    return (
      <>
        {reasons.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-[1_1_20rem] text-sm">
              <InfoIcon aria-hidden="true" className={`${ICON} text-info`} />
              The sample app cannot launch with this registered client. It signs in as the public
              client <code className="font-mono">{SAMPLE_APP_CLIENT_ID}</code> with the redirect URI{" "}
              <code className="font-mono break-all">{redirectUri}</code>, and this registration has{" "}
              {joined(reasons.map((reason) => misfitText(reason, clientId)))}.
            </p>
            <Button
              type="button"
              variant="outline"
              className="h-9 w-full sm:w-auto"
              disabled={!hydrated}
              onClick={fill}
            >
              <KeyRoundIcon aria-hidden="true" data-icon="inline-start" />
              Use the sample app&rsquo;s client
            </Button>
          </div>
        )}
        <p
          ref={confirmation}
          role="status"
          tabIndex={-1}
          className="text-sm rounded-sm empty:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {filled !== undefined && filled === registration && reasons.length === 0 ? (
            <>
              <CircleCheckIcon aria-hidden="true" className={`${ICON} text-success`} />
              The client registration now uses the sample app&rsquo;s client: the public client{" "}
              <code className="font-mono">{SAMPLE_APP_CLIENT_ID}</code> with its redirect URI added.
              Your scopes and launch settings are kept.
            </>
          ) : null}
        </p>
      </>
    );
  },
});
