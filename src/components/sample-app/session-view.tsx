// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SampleSession } from "@/lib/sample-app/storage";
import { ACCESS_TOKEN_CLAIMS, ID_TOKEN_CLAIMS } from "./field-meanings";
import { ProxyCalls } from "./proxy-calls";
import {
  ConfigurationPanel,
  contextMember,
  EhrPanel,
  EpisodePanel,
  ServerPanel,
  UserPanel,
} from "./read-panels";
import { TokenPanel } from "./token-panel";
import { RefreshTokenPanel, TokenResponsePanel } from "./token-response-panel";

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
 * Shows a finished launch: the launch context, the server and its SMART configuration, the token
 * response and every token, the user, the EHR and the episode in context, and the calls through
 * the proxy.
 */
export function SessionView({
  session,
  onForget,
  onRefreshed,
}: Readonly<{
  session: SampleSession;
  onForget: () => void;
  onRefreshed: (session: SampleSession) => void;
}>) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="flex items-center gap-2 text-sm">
          <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
          The launch finished: the app holds an access token
          {session.idToken === undefined ? "" : ", an id_token"}
          {session.refreshToken === undefined ? "" : " and a refresh token"}.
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
      <ServerPanel session={session} />
      <ConfigurationPanel session={session} />
      <TokenResponsePanel session={session} />
      <TokenPanel
        title="Access token"
        source="The access_token of the token response: a JWT access token (RFC 9068) the proxy and UserInfo check."
        token={session.accessToken}
        claims={ACCESS_TOKEN_CLAIMS}
        keySetUrl={session.jwksUri}
        expected={{ issuer: session.iss, typ: "at+jwt", audience: session.serviceBaseUrl }}
        secret
      />
      {session.idToken === undefined ? null : (
        <TokenPanel
          title="ID token"
          source='The id_token of the token response, sent because the app asked for openid (OpenID Connect Core 1.0 §2; SMART App Launch 2.2, "Scopes for requesting identity data").'
          token={session.idToken}
          claims={ID_TOKEN_CLAIMS}
          keySetUrl={session.jwksUri}
          expected={{ issuer: session.iss, audience: session.clientId }}
          secret={false}
        />
      )}
      <RefreshTokenPanel session={session} onRefreshed={onRefreshed} />
      <UserPanel session={session} />
      <EhrPanel session={session} />
      <EpisodePanel session={session} />
      <ProxyCalls session={session} ehrId={contextMember(session, "ehrId")} />
    </>
  );
}
