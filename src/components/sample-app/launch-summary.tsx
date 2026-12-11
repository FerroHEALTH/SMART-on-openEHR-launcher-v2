// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken } from "@/lib/sample-app/tokens";
import { isRecord } from "./data-panel";
import { TimeNote, useNow } from "./explained-fields";
import { contextMember, userLabel, useUserInfo } from "./read-panels";
import { RefreshButton, RefreshProblem, useRefresh } from "./token-response-panel";

const LAUNCH_TYPES: Readonly<Record<SampleSession["launchType"], string>> = {
  ehr: "EHR launch",
  standalone: "Standalone launch",
};

/** The anchor of the launch summary, for the jump links. */
export const SUMMARY_ANCHOR = "section-summary";

function Fact({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{term}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function Absent({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** Returns when the access token expires: its `exp`, else `expires_in` from the response. */
function accessTokenExpiry(session: SampleSession): number | undefined {
  const decoded = decodeToken(session.accessToken);
  const exp = decoded.ok ? decoded.value.claims["exp"] : undefined;
  if (typeof exp === "number") return exp;
  const expiresIn = session.tokenResponse["expires_in"];
  return typeof expiresIn === "number" ? session.receivedAt + expiresIn : undefined;
}

function SignedInUser({ session }: Readonly<{ session: SampleSession }>) {
  const read = useUserInfo(session);
  if (session.userinfoEndpoint === undefined) return <Absent>No userinfo_endpoint</Absent>;
  const result = read.data;
  if (result === undefined) return <Absent>{read.isError ? "The read failed" : "Reading"}</Absent>;
  const json = result.ok ? result.value.json : undefined;
  if (!result.ok || result.value.status !== 200 || !isRecord(json)) {
    return <Absent>UserInfo gave no user; the User section says why</Absent>;
  }
  return <span className="wrap-anywhere">{userLabel(json)}</span>;
}

/**
 * The top of a finished launch: what was launched, for whom, with which scopes and until when,
 * and the actions on the tokens (SMART App Launch 2.2, "Obtain access token").
 */
export function LaunchSummary({
  session,
  onForget,
  onRefreshed,
}: Readonly<{
  session: SampleSession;
  onForget: () => void;
  onRefreshed: (session: SampleSession) => void;
}>) {
  const now = useNow();
  const { refresh, status, problem } = useRefresh(onRefreshed);
  const ehrId = contextMember(session, "ehrId");
  const episodeId = contextMember(session, "episodeId");
  const scope = contextMember(session, "scope");
  const expiry = accessTokenExpiry(session);
  return (
    <section
      id={SUMMARY_ANCHOR}
      aria-labelledby="summary-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-5 rounded-xl border bg-card p-4 text-card-foreground sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="summary-heading" className="text-lg font-semibold text-primary">
            Launch summary
          </h2>
          <p role="status" className="flex items-start gap-2 text-sm">
            <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
            <span>
              The launch finished: the app holds an access token
              {session.idToken === undefined ? "" : ", an id_token"}
              {session.refreshToken === undefined ? "" : " and a refresh token"}.
            </span>
          </p>
          <p role="status" className="text-sm break-words">
            {status}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {session.refreshToken === undefined ? null : (
            <RefreshButton session={session} refresh={refresh} />
          )}
          <Button type="button" variant="outline" className="h-9" onClick={onForget}>
            <LogOutIcon aria-hidden="true" data-icon="inline-start" />
            Forget these tokens
          </Button>
          <Button asChild variant="ghost" className="h-9">
            <Link to="/sample-app/launch">Start another launch</Link>
          </Button>
        </div>
      </div>
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
        <Fact term="Launch type">{LAUNCH_TYPES[session.launchType]}</Fact>
        <Fact term="Client">
          <span className="font-mono">{session.clientId}</span>, a public client
        </Fact>
        <Fact term="Signed-in user">
          <SignedInUser session={session} />
        </Fact>
        <Fact term="EHR in context (ehrId)">
          {ehrId === undefined ? (
            <Absent>None in the token response</Absent>
          ) : (
            <span className="flex flex-col gap-0.5">
              <span className="font-mono break-all">{ehrId}</span>
              <span className="text-xs text-muted-foreground">
                The token response names the EHR, not the patient: openEHR keeps demographics
                outside the EHR.
              </span>
            </span>
          )}
        </Fact>
        <Fact term="Episode in context (episodeId)">
          {episodeId === undefined ? (
            <Absent>None in the token response</Absent>
          ) : (
            <span className="font-mono break-all">{episodeId}</span>
          )}
        </Fact>
        <Fact term="Access token">
          {expiry === undefined ? (
            <Absent>No exp and no expires_in</Absent>
          ) : (
            <TimeNote seconds={expiry} now={now} expiry />
          )}
        </Fact>
      </dl>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 id="scopes-heading" className="text-xs font-medium text-muted-foreground">
          Granted scopes (scope of the token response)
        </h3>
        {scope === undefined ? (
          <p className="text-sm">
            <Absent>The token response carries no scope.</Absent>
          </p>
        ) : (
          <ul aria-labelledby="scopes-heading" className="flex flex-wrap gap-1.5">
            {scope
              .split(" ")
              .filter((token) => token !== "")
              .map((token) => (
                <li key={token} className="min-w-0 max-w-full">
                  <Badge
                    variant="outline"
                    className="h-auto max-w-full font-mono whitespace-normal break-all"
                  >
                    {token}
                  </Badge>
                </li>
              ))}
          </ul>
        )}
      </div>
      <RefreshProblem problem={problem} />
    </section>
  );
}
