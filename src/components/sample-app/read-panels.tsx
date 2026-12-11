// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { discoveryUrlOf } from "@/lib/sample-app/discovery";
import { proxyRequestOf } from "@/lib/sample-app/proxy-call";
import { readQueryOptions } from "@/lib/sample-app/queries";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken } from "@/lib/sample-app/tokens";
import { DataPanel, ReadView } from "./data-panel";
import { ExplainedFields } from "./explained-fields";
import {
  DISCOVERY_FIELDS,
  EHR_FIELDS,
  EHR_STATUS_FIELDS,
  FOLDER_FIELDS,
  SERVER_OPTIONS_FIELDS,
  USERINFO_CLAIMS,
} from "./field-meanings";

/** The CDR's `OPTIONS /` answer through the proxy (ITS-REST 1.1.0, System API). */
export function ServerPanel({ session }: Readonly<{ session: SampleSession }>) {
  const request = proxyRequestOf(session.serviceBaseUrl, { kind: "system-options" });
  const read = useQuery(readQueryOptions("server", request, session.accessToken));
  return (
    <DataPanel
      title="Server"
      source={
        <>
          Read with <code className="break-all">OPTIONS {request.url}</code> and the access token
          (ITS-REST 1.1.0, System API). The proxy forwards it to the CDR this launcher is configured
          with.
        </>
      }
    >
      <ReadView what="Server options" read={read}>
        {(body) => (
          <ExplainedFields label="Server options" table={SERVER_OPTIONS_FIELDS} values={body} />
        )}
      </ReadView>
    </DataPanel>
  );
}

/** The discovery document as the app reads it (SMART App Launch 2.2, Conformance). */
export function ConfigurationPanel({ session }: Readonly<{ session: SampleSession }>) {
  const url = discoveryUrlOf(session.iss);
  const read = useQuery(readQueryOptions("smart-configuration", { method: "GET", url }));
  return (
    <DataPanel
      title="SMART configuration"
      source={
        <>
          Read with <code className="break-all">GET {url}</code> (SMART App Launch 2.2, Conformance;
          SMART on openEHR, Service Discovery).
        </>
      }
    >
      <ReadView what="SMART configuration" read={read}>
        {(body) => (
          <ExplainedFields label="SMART configuration" table={DISCOVERY_FIELDS} values={body} />
        )}
      </ReadView>
    </DataPanel>
  );
}

/** Says whether UserInfo's `sub` equals the id_token's (OpenID Connect Core 1.0 §5.3.2). */
function SubjectCheck({ sub, idToken }: Readonly<{ sub: unknown; idToken: string | undefined }>) {
  if (idToken === undefined) return null;
  const decoded = decodeToken(idToken);
  if (!decoded.ok) return null;
  const same = decoded.value.claims["sub"] === sub;
  return (
    <p className="flex items-start gap-2 text-sm">
      {same ? (
        <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0 text-success" />
      ) : (
        <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
      )}
      {same
        ? "sub equals the id_token's sub, so this is the user who signed in."
        : "sub differs from the id_token's sub: the app must not use these claims (OpenID Connect Core 1.0 §5.3.2)."}
    </p>
  );
}

/** The signed-in user from UserInfo (OpenID Connect Core 1.0 §5.3). */
export function UserPanel({ session }: Readonly<{ session: SampleSession }>) {
  const endpoint = session.userinfoEndpoint;
  const read = useQuery({
    ...readQueryOptions("userinfo", { method: "GET", url: endpoint ?? "" }, session.accessToken),
    enabled: endpoint !== undefined,
  });
  return (
    <DataPanel
      title="User"
      source={
        endpoint === undefined ? (
          "The discovery document lists no userinfo_endpoint, so the app cannot read the user."
        ) : (
          <>
            Read with <code className="break-all">GET {endpoint}</code> and the access token (OpenID
            Connect Core 1.0 §5.3). The user is a simulated sandbox user.
          </>
        )
      }
    >
      {endpoint === undefined ? null : (
        <ReadView what="UserInfo" read={read}>
          {(body) => (
            <div className="flex min-w-0 flex-col gap-3">
              <SubjectCheck sub={body["sub"]} idToken={session.idToken} />
              <ExplainedFields label="UserInfo claims" table={USERINFO_CLAIMS} values={body} />
            </div>
          )}
        </ReadView>
      )}
    </DataPanel>
  );
}

/** Returns a string member of the token response, or `undefined`. */
export function contextMember(session: SampleSession, name: string): string | undefined {
  const value = session.tokenResponse[name];
  return typeof value === "string" ? value : undefined;
}

function EhrReads({ session, ehrId }: Readonly<{ session: SampleSession; ehrId: string }>) {
  const ehrRequest = proxyRequestOf(session.serviceBaseUrl, { kind: "ehr-read", ehrId });
  const statusRequest = proxyRequestOf(session.serviceBaseUrl, { kind: "ehr-status", ehrId });
  const ehr = useQuery(readQueryOptions("ehr", ehrRequest, session.accessToken));
  const status = useQuery(readQueryOptions("ehr-status", statusRequest, session.accessToken));
  return (
    <>
      <section aria-labelledby="ehr-record-heading" className="flex min-w-0 flex-col gap-2">
        <h3 id="ehr-record-heading" className="font-semibold">
          EHR
        </h3>
        <p className="text-sm text-muted-foreground">
          <code className="break-all">GET {ehrRequest.url}</code>
        </p>
        <ReadView what="EHR" read={ehr}>
          {(body) => <ExplainedFields label="EHR" table={EHR_FIELDS} values={body} />}
        </ReadView>
      </section>
      <section aria-labelledby="ehr-status-heading" className="flex min-w-0 flex-col gap-2">
        <h3 id="ehr-status-heading" className="font-semibold">
          EHR_STATUS
        </h3>
        <p className="text-sm text-muted-foreground">
          <code className="break-all">GET {statusRequest.url}</code>
        </p>
        <ReadView what="EHR_STATUS" read={status}>
          {(body) => <ExplainedFields label="EHR_STATUS" table={EHR_STATUS_FIELDS} values={body} />}
        </ReadView>
      </section>
    </>
  );
}

/** The EHR in context and its `EHR_STATUS`, read through the proxy (ITS-REST 1.1.0, EHR API). */
export function EhrPanel({ session }: Readonly<{ session: SampleSession }>) {
  const ehrId = contextMember(session, "ehrId");
  return (
    <DataPanel
      title="EHR in context"
      source={
        <>
          The ehrId of the token response (SMART on openEHR, Authorization, "Context Selection"),
          read through the proxy with the access token (ITS-REST 1.1.0, EHR API).
        </>
      }
    >
      {ehrId === undefined ? (
        <p className="text-sm">
          The token response has no ehrId, so there is no EHR in context to read.
        </p>
      ) : (
        <EhrReads session={session} ehrId={ehrId} />
      )}
    </DataPanel>
  );
}

function EpisodeRead({
  session,
  ehrId,
  episodeId,
}: Readonly<{ session: SampleSession; ehrId: string; episodeId: string }>) {
  const request = proxyRequestOf(session.serviceBaseUrl, { kind: "episode", ehrId, episodeId });
  const read = useQuery(readQueryOptions("episode", request, session.accessToken));
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <code className="break-all">GET {request.url}</code>
      </p>
      <ReadView what="Episode folder" read={read}>
        {(body) => <ExplainedFields label="Episode folder" table={FOLDER_FIELDS} values={body} />}
      </ReadView>
    </>
  );
}

/** The episode in context: its folder in the EHR's directory (ITS-REST 1.1.0, Directory). */
export function EpisodePanel({ session }: Readonly<{ session: SampleSession }>) {
  const ehrId = contextMember(session, "ehrId");
  const episodeId = contextMember(session, "episodeId");
  let missing: string | undefined;
  if (episodeId === undefined) {
    missing =
      "The token response has no episodeId: no episode was chosen, or launch/episode was not granted.";
  } else if (ehrId === undefined) {
    missing = "The token response has an episodeId but no ehrId, so the episode cannot be read.";
  }
  return (
    <DataPanel
      title="Episode in context"
      source={
        <>
          The episodeId of the token response (SMART on openEHR, "Experimental: Episode Context").
          On this launcher it is a folder path in the EHR's directory, read with the path parameter
          (ITS-REST 1.1.0, EHR API, Directory).
        </>
      }
    >
      {missing !== undefined || ehrId === undefined || episodeId === undefined ? (
        <p className="text-sm">{missing}</p>
      ) : (
        <EpisodeRead session={session} ehrId={ehrId} episodeId={episodeId} />
      )}
    </DataPanel>
  );
}
