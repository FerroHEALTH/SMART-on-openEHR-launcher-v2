// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SampleSession } from "@/lib/sample-app/storage";
import { JsonBlock } from "./json-block";
import { ProxyCalls } from "./proxy-calls";
import { TokenPanel } from "./token-panel";

/** The token response members that carry the launch context and what was granted. */
const CONTEXT_MEMBERS = [
  "ehrId",
  "episodeId",
  "need_patient_banner",
  "smart_style_url",
  "scope",
  "token_type",
  "expires_in",
] as const;

function show(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function LaunchContext({ session }: Readonly<{ session: SampleSession }>) {
  const body = session.tokenResponse;
  return (
    <section aria-labelledby="context-heading" className="flex min-w-0 flex-col gap-3">
      <h2 id="context-heading" className="text-lg font-semibold text-primary">
        Launch context
      </h2>
      <p className="text-sm text-muted-foreground">
        From the token response (SMART on openEHR, "Context Selection"). A member the response does
        not carry is marked as absent.
      </p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-medium">iss</dt>
        <dd className="min-w-0 font-mono break-all">{session.iss}</dd>
        <dt className="font-medium">client_id</dt>
        <dd className="min-w-0 font-mono break-all">{session.clientId}</dd>
        {CONTEXT_MEMBERS.map((name) => (
          <div key={name} className="contents">
            <dt className="font-mono font-medium">{name}</dt>
            <dd className="min-w-0 font-mono break-all">
              {body[name] === undefined ? (
                <span className="font-sans text-muted-foreground">absent</span>
              ) : (
                show(body[name])
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Shows a finished launch: the launch context, the token response, the decoded tokens and the
 * calls through the proxy.
 */
export function SessionView({
  session,
  onForget,
}: Readonly<{ session: SampleSession; onForget: () => void }>) {
  const ehrId = session.tokenResponse["ehrId"];
  const contextEhr = typeof ehrId === "string" ? ehrId : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="flex items-center gap-2 text-sm">
          <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
          The launch finished: the app holds an access token
          {session.idToken === undefined ? "" : " and an id_token"}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-9" onClick={onForget}>
            <LogOutIcon aria-hidden="true" data-icon="inline-start" />
            Forget these tokens
          </Button>
          <Button asChild variant="ghost" className="h-9">
            <Link to="/sample-app/launch">Start another launch</Link>
          </Button>
        </div>
      </div>
      <LaunchContext session={session} />
      <section aria-labelledby="response-heading" className="flex min-w-0 flex-col gap-3">
        <h2 id="response-heading" className="text-lg font-semibold text-primary">
          Token response
        </h2>
        <JsonBlock label="Token response" value={session.tokenResponse} />
      </section>
      <TokenPanel
        title="Access token"
        token={session.accessToken}
        keySetUrl={session.jwksUri}
        expected={{ issuer: session.iss, typ: "at+jwt", audience: session.serviceBaseUrl }}
      />
      {session.idToken === undefined ? null : (
        <TokenPanel
          title="ID token"
          token={session.idToken}
          keySetUrl={session.jwksUri}
          expected={{ issuer: session.iss, audience: session.clientId }}
        />
      )}
      <ProxyCalls session={session} ehrId={contextEhr} />
    </>
  );
}
