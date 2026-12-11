// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { pageTitleOf, type SamplePageId } from "@/lib/sample-app/pages";
import type { SampleSession } from "@/lib/sample-app/storage";
import { DetailPage, type PageSummary, SummaryIcon } from "./detail-page";
import { useNow } from "./explained-fields";
import {
  contextMember,
  useCdr,
  useConfiguration,
  useEhr,
  useEpisode,
  useUserInfo,
} from "./read-pages";
import { LAUNCH_TYPES } from "./session-header";
import { accessTokenKind, idTokenKind, useTokenCheck } from "./token-page";
import { refreshTokenSummary, tokenResponseSummary } from "./token-response-page";

/** Shows the granted scopes as chips that wrap, or says that the response carries none. */
export function ScopeChips({
  scope,
  label,
}: Readonly<{ scope: string | undefined; label: string }>) {
  const items = scope?.split(" ").filter((token) => token !== "") ?? [];
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">The token response carries no scope.</p>;
  }
  return (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
      {items.map((token) => (
        <li key={token} className="min-w-0 max-w-full">
          <Badge
            variant="outline"
            className="h-auto max-w-full font-mono font-normal whitespace-normal break-all"
          >
            {token}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function Fact({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="grid min-w-0 gap-1 border-b py-2 last:border-b-0 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

/** Returns every detail page's one-line summary, in menu order. */
function usePageSummaries(session: SampleSession) {
  const now = useNow();
  const access = useTokenCheck(
    session.accessToken,
    session.jwksUri,
    accessTokenKind(session).expected,
  );
  const id = useTokenCheck(session.idToken, session.jwksUri, idTokenKind(session).expected);
  const user = useUserInfo(session);
  const ehr = useEhr(session);
  const episode = useEpisode(session);
  const cdr = useCdr(session);
  const configuration = useConfiguration(session);
  const summaries: readonly (readonly [SamplePageId, PageSummary])[] = [
    ["access-token", access.summary],
    ["id-token", id.summary],
    ["refresh-token", refreshTokenSummary(session)],
    ["user", user.summary],
    ["ehr", ehr.summary],
    ["episode", episode.summary],
    ["cdr", cdr.summary],
    ["smart-configuration", configuration.summary],
    ["token-response", tokenResponseSummary(session, now)],
  ];
  return summaries;
}

/**
 * The first page of a finished launch: what was launched, with which client and scopes, and one
 * line per detail page that says what it found, linked to the page.
 */
export function OverviewPage({ session }: Readonly<{ session: SampleSession }>) {
  const summaries = usePageSummaries(session);
  const episodeId = contextMember(session, "episodeId");
  const held = [
    "an access token",
    session.idToken === undefined ? undefined : "an id_token",
    session.refreshToken === undefined ? undefined : "a refresh token",
  ].filter((item) => item !== undefined);
  const list =
    held.length > 1 ? `${held.slice(0, -1).join(", ")} and ${held.at(-1) ?? ""}` : held.join("");
  return (
    <DetailPage
      title="Overview"
      summary={{ tone: "good", text: `The launch finished: the app holds ${list}.` }}
      source="What the launch handed the app. Each check links to the page with its fields and the raw JSON."
    >
      <div className="grid min-w-0 items-start gap-x-12 gap-y-8 xl:grid-cols-2">
        <section aria-labelledby="overview-launch" className="flex min-w-0 flex-col gap-2">
          <h3 id="overview-launch" className="font-semibold">
            This launch
          </h3>
          <dl className="flex min-w-0 flex-col">
            <Fact term="Launch type">{LAUNCH_TYPES[session.launchType]}</Fact>
            <Fact term="Client">
              <span className="font-mono">{session.clientId}</span>, a public client
            </Fact>
            <Fact term="Episode (episodeId)">
              {episodeId === undefined ? (
                <span className="text-muted-foreground">None in the token response</span>
              ) : (
                <span className="font-mono break-all">{episodeId}</span>
              )}
            </Fact>
            <Fact term="Granted scopes">
              <ScopeChips scope={contextMember(session, "scope")} label="Granted scopes" />
            </Fact>
          </dl>
        </section>
        <section aria-labelledby="overview-checks" className="flex min-w-0 flex-col gap-2">
          <h3 id="overview-checks" className="font-semibold">
            Checks
          </h3>
          <ul className="flex min-w-0 flex-col">
            {summaries.map(([page, summary]) => (
              <li key={page} className="border-b last:border-b-0">
                <Link
                  to="/sample-app"
                  search={{ page }}
                  className="group flex min-h-10 min-w-0 items-start gap-3 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:gap-3">
                    <span className="shrink-0 font-medium text-primary group-hover:underline sm:w-40">
                      {pageTitleOf(page)}
                    </span>
                    <span className="flex min-w-0 flex-1 items-start gap-2 text-muted-foreground">
                      <SummaryIcon tone={summary.tone} className="mt-0.5" />
                      <span className="min-w-0 wrap-anywhere">{summary.text}</span>
                    </span>
                  </span>
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </DetailPage>
  );
}
