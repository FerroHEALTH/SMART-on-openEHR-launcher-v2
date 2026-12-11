// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, ClockAlertIcon, ClockIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatDate, relativeTime } from "@/lib/sample-app/explain";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken } from "@/lib/sample-app/tokens";
import { isRecord } from "./detail-page";
import { useNow } from "./explained-fields";
import { contextMember, userLabel, useUserInfo } from "./read-pages";
import { RefreshButton, RefreshProblem, useRefresh } from "./token-response-page";

/** The name of each launch type, as the app shows it. */
export const LAUNCH_TYPES: Readonly<Record<SampleSession["launchType"], string>> = {
  ehr: "EHR launch",
  standalone: "Standalone launch",
};

/** Returns when the access token expires: its `exp`, else `expires_in` from the response. */
export function accessTokenExpiry(session: SampleSession): number | undefined {
  const decoded = decodeToken(session.accessToken);
  const exp = decoded.ok ? decoded.value.claims["exp"] : undefined;
  if (typeof exp === "number") return exp;
  const expiresIn = session.tokenResponse["expires_in"];
  return typeof expiresIn === "number" ? session.receivedAt + expiresIn : undefined;
}

/** Says when the access token expires, with an icon and text, so a past expiry never rests on colour (WCAG 2.2 SC 1.4.1). */
export function Expiry({ expiry }: Readonly<{ expiry: number | undefined }>) {
  const now = useNow();
  if (expiry === undefined) {
    return <span className="text-muted-foreground">No exp and no expires_in</span>;
  }
  const expired = expiry <= now;
  return (
    <span className="flex items-start gap-1.5" title={formatDate(expiry)}>
      {expired ? (
        <ClockAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      ) : (
        <ClockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={expired ? "font-medium text-destructive" : undefined}>
        {expired ? "Expired" : "Expires"} {relativeTime(expiry, now)}
      </span>
    </span>
  );
}

function Fact({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function SignedInUser({ session }: Readonly<{ session: SampleSession }>) {
  const { endpoint, read } = useUserInfo(session);
  if (endpoint === undefined) return <span className="text-muted-foreground">Not readable</span>;
  const result = read.data;
  if (result === undefined) {
    return (
      <span className="text-muted-foreground">{read.isError ? "The read failed" : "Reading"}</span>
    );
  }
  const json = result.ok ? result.value.json : undefined;
  if (!result.ok || result.value.status !== 200 || !isRecord(json)) {
    return <span className="text-muted-foreground">Not read: the User page says why</span>;
  }
  return <span className="wrap-anywhere">{userLabel(json)}</span>;
}

/**
 * The strip at the top of a finished launch: its status, the EHR, the signed-in user and the
 * token expiry, with the actions on the tokens (SMART App Launch 2.2, "Obtain access token").
 */
export function SessionHeader({
  session,
  onForget,
  onRefreshed,
}: Readonly<{
  session: SampleSession;
  onForget: () => void;
  onRefreshed: (session: SampleSession) => void;
}>) {
  const { refresh, status, problem } = useRefresh(onRefreshed);
  const ehrId = contextMember(session, "ehrId");
  return (
    <section
      aria-label="Launch status"
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card px-4 py-3 text-card-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 xl:flex xl:flex-wrap">
          <Fact term="Launch">
            <span className="flex items-start gap-1.5">
              <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
              {LAUNCH_TYPES[session.launchType]} finished
            </span>
          </Fact>
          <Fact term="EHR (ehrId)">
            {ehrId === undefined ? (
              <span className="text-muted-foreground">None in the token response</span>
            ) : (
              <span className="font-mono break-all">{ehrId}</span>
            )}
          </Fact>
          <Fact term="Signed-in user">
            <SignedInUser session={session} />
          </Fact>
          <Fact term="Access token">
            <Expiry expiry={accessTokenExpiry(session)} />
          </Fact>
        </dl>
        <div className="flex flex-wrap gap-2">
          {session.refreshToken === undefined ? null : (
            <RefreshButton session={session} refresh={refresh} />
          )}
          <Button type="button" variant="outline" className="h-8" onClick={onForget}>
            <LogOutIcon aria-hidden="true" data-icon="inline-start" />
            Forget these tokens
          </Button>
          <Button asChild variant="ghost" className="h-8">
            <Link to="/sample-app/launch">Start another launch</Link>
          </Button>
        </div>
      </div>
      <p role="status" className={status === "" ? "sr-only" : "text-sm break-words"}>
        {status}
      </p>
      <RefreshProblem problem={problem} />
    </section>
  );
}
