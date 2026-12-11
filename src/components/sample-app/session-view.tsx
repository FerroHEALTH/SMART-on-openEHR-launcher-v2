// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import type { SamplePageId } from "@/lib/sample-app/pages";
import type { SampleSession } from "@/lib/sample-app/storage";
import { PAGE_HEADING_ID } from "./detail-page";
import { OverviewPage } from "./overview-page";
import { PageSelect, SideMenu } from "./page-menu";
import { CdrPage, ConfigurationPage, EhrPage, EpisodePage, UserPage } from "./read-pages";
import { SessionHeader } from "./session-header";
import { accessTokenKind, idTokenKind, TokenPage } from "./token-page";
import { RefreshTokenPage, TokenResponsePage } from "./token-response-page";
import { TryApiPage } from "./try-api-page";

/** Renders the one page the URL names. */
function CurrentPage({ page, session }: Readonly<{ page: SamplePageId; session: SampleSession }>) {
  switch (page) {
    case "overview":
      return <OverviewPage session={session} />;
    case "try-api":
      return <TryApiPage session={session} />;
    case "access-token":
      return (
        <TokenPage
          kind={accessTokenKind(session)}
          token={session.accessToken}
          keySetUrl={session.jwksUri}
        />
      );
    case "id-token":
      return (
        <TokenPage
          kind={idTokenKind(session)}
          token={session.idToken}
          keySetUrl={session.jwksUri}
        />
      );
    case "refresh-token":
      return <RefreshTokenPage session={session} />;
    case "user":
      return <UserPage session={session} />;
    case "ehr":
      return <EhrPage session={session} />;
    case "episode":
      return <EpisodePage session={session} />;
    case "cdr":
      return <CdrPage session={session} />;
    case "smart-configuration":
      return <ConfigurationPage session={session} />;
    case "token-response":
      return <TokenResponsePage session={session} />;
    default: {
      const unknown: never = page;
      return unknown;
    }
  }
}

/**
 * Moves focus to the heading of a page the reader opened from the menu, so a screen reader names
 * it; the page the app opens on keeps focus where the browser put it (WCAG 2.2 SC 2.4.3).
 */
function useFocusOnPageChange(page: SamplePageId) {
  const shown = useRef(page);
  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    document.getElementById(PAGE_HEADING_ID)?.focus({ preventScroll: false });
  }, [page]);
}

/**
 * Shows a finished launch as a developer tool: a strip with the launch's status and the actions
 * on its tokens, a menu of pages, and the one page the URL names.
 */
export function SessionView({
  page,
  session,
  onForget,
  onRefreshed,
}: Readonly<{
  page: SamplePageId;
  session: SampleSession;
  onForget: () => void;
  onRefreshed: (session: SampleSession) => void;
}>) {
  useFocusOnPageChange(page);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SessionHeader session={session} onForget={onForget} onRefreshed={onRefreshed} />
      <div className="grid min-w-0 gap-6 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-10">
        <SideMenu />
        <div className="flex min-w-0 flex-col gap-6">
          <PageSelect current={page} />
          <CurrentPage page={page} session={session} />
        </div>
      </div>
    </div>
  );
}
