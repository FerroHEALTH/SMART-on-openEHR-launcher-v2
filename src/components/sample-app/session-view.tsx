// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SampleSession } from "@/lib/sample-app/storage";
import { ACCESS_TOKEN_CLAIMS, ID_TOKEN_CLAIMS } from "./field-meanings";
import { LaunchSummary, SUMMARY_ANCHOR } from "./launch-summary";
import {
  DETAIL_SECTIONS,
  OpenSectionsProvider,
  sectionAnchor,
  useOpenSections,
} from "./open-sections";
import { CALLS_ANCHOR, ProxyCalls } from "./proxy-calls";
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

const LINK_CLASS =
  "flex min-h-8 items-center rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** The jump links to every part of the page, shown from `lg` up beside the content. */
function SectionNav({ hasIdToken }: Readonly<{ hasIdToken: boolean }>) {
  const sections = useOpenSections();
  return (
    <nav aria-label="On this page" className="hidden lg:block">
      <div className="sticky top-6 flex flex-col gap-2">
        <p className="px-2 text-xs font-medium text-muted-foreground">On this page</p>
        <ul className="flex flex-col">
          <li>
            <a href={`#${SUMMARY_ANCHOR}`} className={LINK_CLASS}>
              Launch summary
            </a>
          </li>
          <li>
            <a href={`#${CALLS_ANCHOR}`} className={LINK_CLASS}>
              Calls through the proxy
            </a>
          </li>
          {DETAIL_SECTIONS.filter((section) => hasIdToken || section.id !== "id-token").map(
            (section) => (
              <li key={section.id}>
                <a
                  href={`#${sectionAnchor(section.id)}`}
                  className={LINK_CLASS}
                  onClick={() => sections.setOpen(section.id, true)}
                >
                  {section.title}
                </a>
              </li>
            ),
          )}
        </ul>
      </div>
    </nav>
  );
}

/** Opens or closes every detail section at once. */
function DetailsBar() {
  const sections = useOpenSections();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <p className="text-sm text-muted-foreground">
        What the launch handed the app, section by section. A section you open stays open when you
        reload this tab.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" className="h-9" onClick={() => sections.setAll(true)}>
          <ChevronsUpDownIcon aria-hidden="true" data-icon="inline-start" />
          Open all sections
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-9"
          onClick={() => sections.setAll(false)}
        >
          <ChevronsDownUpIcon aria-hidden="true" data-icon="inline-start" />
          Close all sections
        </Button>
      </div>
    </div>
  );
}

/**
 * Shows a finished launch in the order a developer checks it: the launch summary, the calls
 * through the proxy, then the server, its SMART configuration, the token response, every token,
 * the user, the EHR and the episode as sections that open on request.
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
    <OpenSectionsProvider>
      <div className="grid min-w-0 gap-8 lg:grid-cols-[11rem_minmax(0,1fr)]">
        <SectionNav hasIdToken={session.idToken !== undefined} />
        <div className="flex min-w-0 flex-col gap-6">
          <LaunchSummary session={session} onForget={onForget} onRefreshed={onRefreshed} />
          <ProxyCalls session={session} ehrId={contextMember(session, "ehrId")} />
          <DetailsBar />
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
            <ServerPanel session={session} />
            <ConfigurationPanel session={session} />
            <TokenResponsePanel session={session} />
            <TokenPanel
              id="access-token"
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
                id="id-token"
                title="ID token"
                source='The id_token of the token response, sent because the app asked for openid (OpenID Connect Core 1.0 §2; SMART App Launch 2.2, "Scopes for requesting identity data").'
                token={session.idToken}
                claims={ID_TOKEN_CLAIMS}
                keySetUrl={session.jwksUri}
                expected={{ issuer: session.iss, audience: session.clientId }}
                secret={false}
              />
            )}
            <RefreshTokenPanel session={session} />
            <UserPanel session={session} />
            <EhrPanel session={session} />
            <EpisodePanel session={session} />
          </div>
        </div>
      </div>
    </OpenSectionsProvider>
  );
}
