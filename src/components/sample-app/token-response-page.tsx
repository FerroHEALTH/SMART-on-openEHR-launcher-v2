// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useMutation } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatDate, relativeTime } from "@/lib/sample-app/explain";
import { refreshMutationOptions } from "@/lib/sample-app/queries";
import type { SampleSession } from "@/lib/sample-app/storage";
import { browserEnvironment } from "./browser";
import { DetailPage, type PageSummary, ReadableOrJson, SandboxSecretNote } from "./detail-page";
import { ExplainedFields, useNow } from "./explained-fields";
import { TOKEN_RESPONSE_FIELDS } from "./field-meanings";
import { JsonBlock } from "./json-block";
import { ProblemAlert } from "./problem-alert";

const GRANT_NAMES: Readonly<Record<SampleSession["grant"], string>> = {
  authorization_code: "the authorization_code grant",
  refresh_token: "the refresh_token grant",
};

/** Sums up the last token response in one line: the grant, its size and when it came. */
export function tokenResponseSummary(session: SampleSession, now: number): PageSummary {
  return {
    tone: "plain",
    text: `From ${GRANT_NAMES[session.grant]}, ${Object.keys(session.tokenResponse).length} members, received ${relativeTime(session.receivedAt, now)}.`,
  };
}

/** Sums up the refresh token in one line. */
export function refreshTokenSummary(session: SampleSession): PageSummary {
  const token = session.refreshToken;
  return token === undefined
    ? { tone: "plain", text: "None: the token response carries no refresh_token." }
    : {
        tone: "plain",
        text: `Sealed by the launcher, ${token.length} characters, opaque to the app.`,
      };
}

/** The last token response the app received, each member explained (SMART App Launch 2.2). */
export function TokenResponsePage({ session }: Readonly<{ session: SampleSession }>) {
  const now = useNow();
  const expiresIn = session.tokenResponse["expires_in"];
  const dates =
    typeof expiresIn === "number" ? { expires_in: session.receivedAt + expiresIn } : undefined;
  return (
    <DetailPage
      title="Token response"
      summary={tokenResponseSummary(session, now)}
      source={
        <>
          The answer of{" "}
          <code className="rounded-sm bg-muted px-1 py-0.5 break-all">
            POST {session.tokenEndpoint}
          </code>{" "}
          to {GRANT_NAMES[session.grant]}, received {formatDate(session.receivedAt)} (SMART App
          Launch 2.2, "Obtain access token" and "Refresh access token").
        </>
      }
    >
      <SandboxSecretNote what="every token in this response" />
      <ReadableOrJson
        label="Token response"
        json={<JsonBlock label="Token response" value={session.tokenResponse} />}
      >
        <ExplainedFields
          label="Token response"
          table={TOKEN_RESPONSE_FIELDS}
          values={session.tokenResponse}
          {...(dates === undefined ? {} : { dates })}
          expiry="expires_in"
        />
      </ReadableOrJson>
    </DetailPage>
  );
}

/**
 * The refresh token: opaque to the app, kept and sent back to the token endpoint by "Refresh now"
 * at the top of the app (SMART App Launch 2.2, "Refresh access token").
 */
export function RefreshTokenPage({ session }: Readonly<{ session: SampleSession }>) {
  const token = session.refreshToken;
  return (
    <DetailPage
      title="Refresh token"
      summary={refreshTokenSummary(session)}
      source={
        <>
          The refresh_token of the token response, granted for offline_access (SMART App Launch 2.2,
          "Scopes for requesting a refresh token"). This launcher seals it, so the app cannot read
          it: the app keeps it as an opaque string and sends it back to the token endpoint.
        </>
      }
    >
      {token === undefined ? (
        <p className="text-sm">
          The token response carries no refresh_token, so the app cannot refresh. The sample app
          asks for offline_access; the overview lists the scopes that were granted.
        </p>
      ) : (
        <>
          <SandboxSecretNote what="the refresh token" />
          <JsonBlock label="Refresh token (sealed)" value={token} />
          <p className="text-sm">
            Refresh now, at the top of the app, runs the refresh grant:{" "}
            <code className="rounded-sm bg-muted px-1 py-0.5">grant_type=refresh_token</code> with
            the refresh token and the client_id, and no credential, because the sample app is a
            public client (RFC 6749 §6). Each answer brings a new refresh token and spends this one.
          </p>
        </>
      )}
    </DetailPage>
  );
}

/**
 * The "Refresh now" action: runs the refresh grant as a public client (RFC 6749 §6), announces
 * the outcome and shows a refusal with its OAuth error.
 */
export function useRefresh(onRefreshed: (session: SampleSession) => void) {
  const refresh = useMutation({
    ...refreshMutationOptions(browserEnvironment),
    onSuccess: (result) => {
      if (result.ok) onRefreshed(result.value);
    },
  });
  const result = refresh.data;
  let status = "";
  if (refresh.isPending) status = "Refreshing: sending the refresh token to the token endpoint.";
  else if (result?.ok === true) {
    status = `Refreshed ${formatDate(result.value.receivedAt)}: the token response, the access token and the refresh token are the new ones.`;
  } else if (result?.ok === false) status = "The refresh failed.";
  return { refresh, status, problem: result?.ok === false ? result.error : undefined };
}

/** The "Refresh now" button; it is disabled while a refresh runs. */
export function RefreshButton({
  session,
  refresh,
}: Readonly<{ session: SampleSession; refresh: ReturnType<typeof useRefresh>["refresh"] }>) {
  return (
    <Button
      type="button"
      variant="outline"
      className="h-8"
      disabled={refresh.isPending}
      onClick={() => refresh.mutate(session)}
    >
      {refresh.isPending ? (
        <Spinner aria-hidden="true" data-icon="inline-start" />
      ) : (
        <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
      )}
      Refresh now
    </Button>
  );
}

/** Shows a refused refresh as an alert with the OAuth error. */
export function RefreshProblem({
  problem,
}: Readonly<{ problem: ReturnType<typeof useRefresh>["problem"] }>) {
  return problem === undefined ? null : <ProblemAlert problem={problem} />;
}
