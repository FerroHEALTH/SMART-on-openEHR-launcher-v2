// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { discoveryUrlOf } from "@/lib/sample-app/discovery";
import { displayValue } from "@/lib/sample-app/explain";
import { type HttpRequest, proxyRequestOf } from "@/lib/sample-app/proxy-call";
import { readQueryOptions } from "@/lib/sample-app/queries";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken } from "@/lib/sample-app/tokens";
import { DataPanel, ReadView, readSummary, type SectionSummary } from "./data-panel";
import { ExplainedFields } from "./explained-fields";
import {
  DISCOVERY_FIELDS,
  EHR_FIELDS,
  EHR_STATUS_FIELDS,
  FOLDER_FIELDS,
  SERVER_OPTIONS_FIELDS,
  USERINFO_CLAIMS,
} from "./field-meanings";

/** Sends one read with the access token, once per token; none when `request` is `undefined`. */
function useRead(what: string, session: SampleSession, request: HttpRequest | undefined) {
  return useQuery({
    ...readQueryOptions(
      what,
      request ?? { method: "GET", url: session.serviceBaseUrl },
      session.accessToken,
    ),
    enabled: request !== undefined,
  });
}

type Read = ReturnType<typeof useRead>;

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The CDR's `OPTIONS /` answer through the proxy (ITS-REST 1.1.0, System API). */
export function ServerPanel({ session }: Readonly<{ session: SampleSession }>) {
  const request = proxyRequestOf(session.serviceBaseUrl, { kind: "system-options" });
  const read = useRead("server", session, request);
  const summary = readSummary(read, (body) => {
    const product = [stringOf(body["solution"]), stringOf(body["solution_version"])]
      .filter((part) => part !== undefined)
      .join(" ");
    const spec = stringOf(body["restapi_specs_version"]);
    return `${product === "" ? "The CDR answered" : product}${spec === undefined ? "" : `, ITS-REST ${spec}`}, through the proxy.`;
  });
  return (
    <DataPanel
      id="server"
      title="Server"
      summary={summary}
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
  const summary = readSummary(read, (body) => {
    const capabilities = Array.isArray(body["capabilities"]) ? body["capabilities"].length : 0;
    const pkce = body["code_challenge_methods_supported"];
    return `${capabilities} capabilities, PKCE ${pkce === undefined ? "not listed" : displayValue(pkce)}, from the issuer.`;
  });
  return (
    <DataPanel
      id="smart-configuration"
      title="SMART configuration"
      summary={summary}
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

/** Reads UserInfo with the access token, once per token; nothing without a userinfo_endpoint. */
export function useUserInfo(session: SampleSession): Read {
  const endpoint = session.userinfoEndpoint;
  return useRead(
    "userinfo",
    session,
    endpoint === undefined ? undefined : { method: "GET", url: endpoint },
  );
}

/** Returns a UserInfo answer as "name (sub)", or the `sub` alone when it carries no name. */
export function userLabel(body: Readonly<Record<string, unknown>>): string {
  const name = stringOf(body["name"]);
  const sub = displayValue(body["sub"]);
  return name === undefined ? sub : `${name} (${sub})`;
}

/** The signed-in user from UserInfo (OpenID Connect Core 1.0 §5.3). */
export function UserPanel({ session }: Readonly<{ session: SampleSession }>) {
  const endpoint = session.userinfoEndpoint;
  const read = useUserInfo(session);
  const summary: SectionSummary =
    endpoint === undefined
      ? { tone: "plain", text: "No userinfo_endpoint in the discovery document." }
      : readSummary(read, (body) => `${userLabel(body)}, from UserInfo.`);
  return (
    <DataPanel
      id="user"
      title="User"
      summary={summary}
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
  return stringOf(session.tokenResponse[name]);
}

function EhrReads({
  ehrRequest,
  statusRequest,
  ehr,
  status,
}: Readonly<{ ehrRequest: HttpRequest; statusRequest: HttpRequest; ehr: Read; status: Read }>) {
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

/** Returns the one-line summary of the EHR and its `EHR_STATUS`. */
function ehrSummary(ehr: Read, status: Read): SectionSummary {
  const first = readSummary(ehr, () => "");
  if (first.tone !== "good") return first;
  return readSummary(status, (body) => {
    const queryable = body["is_queryable"] === true ? "queryable" : "not queryable";
    const modifiable = body["is_modifiable"] === true ? "modifiable" : "not modifiable";
    return `EHR and EHR_STATUS read: ${queryable}, ${modifiable}.`;
  });
}

/** The EHR in context and its `EHR_STATUS`, read through the proxy (ITS-REST 1.1.0, EHR API). */
export function EhrPanel({ session }: Readonly<{ session: SampleSession }>) {
  const ehrId = contextMember(session, "ehrId");
  const base = session.serviceBaseUrl;
  const ehrRequest =
    ehrId === undefined ? undefined : proxyRequestOf(base, { kind: "ehr-read", ehrId });
  const statusRequest =
    ehrId === undefined ? undefined : proxyRequestOf(base, { kind: "ehr-status", ehrId });
  const ehr = useRead("ehr", session, ehrRequest);
  const status = useRead("ehr-status", session, statusRequest);
  return (
    <DataPanel
      id="ehr"
      title="EHR in context"
      summary={
        ehrId === undefined
          ? { tone: "plain", text: "No ehrId in the token response." }
          : ehrSummary(ehr, status)
      }
      source={
        <>
          The ehrId of the token response (SMART on openEHR, Authorization, "Context Selection"),
          read through the proxy with the access token (ITS-REST 1.1.0, EHR API).
        </>
      }
    >
      {ehrRequest === undefined || statusRequest === undefined ? (
        <p className="text-sm">
          The token response has no ehrId, so there is no EHR in context to read.
        </p>
      ) : (
        <EhrReads ehrRequest={ehrRequest} statusRequest={statusRequest} ehr={ehr} status={status} />
      )}
    </DataPanel>
  );
}

/** The episode in context: its folder in the EHR's directory (ITS-REST 1.1.0, Directory). */
export function EpisodePanel({ session }: Readonly<{ session: SampleSession }>) {
  const ehrId = contextMember(session, "ehrId");
  const episodeId = contextMember(session, "episodeId");
  let missing = "";
  if (episodeId === undefined) {
    missing =
      "The token response has no episodeId: no episode was chosen, or launch/episode was not granted.";
  } else if (ehrId === undefined) {
    missing = "The token response has an episodeId but no ehrId, so the episode cannot be read.";
  }
  const request =
    ehrId === undefined || episodeId === undefined
      ? undefined
      : proxyRequestOf(session.serviceBaseUrl, { kind: "episode", ehrId, episodeId });
  const read = useRead("episode", session, request);
  let summary: SectionSummary = {
    tone: "plain",
    text:
      episodeId === undefined
        ? "No episodeId in the token response."
        : "No ehrId to read the episode with.",
  };
  if (request !== undefined) {
    summary = readSummary(read, (body) => {
      const items = Array.isArray(body["items"]) ? body["items"].length : 0;
      return `Folder ${displayValue(body["name"])}, ${items} ${items === 1 ? "item" : "items"}.`;
    });
  }
  return (
    <DataPanel
      id="episode"
      title="Episode in context"
      summary={summary}
      source={
        <>
          The episodeId of the token response (SMART on openEHR, "Experimental: Episode Context").
          On this launcher it is a folder path in the EHR's directory, read with the path parameter
          (ITS-REST 1.1.0, EHR API, Directory).
        </>
      }
    >
      {request === undefined ? (
        <p className="text-sm">{missing}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            <code className="break-all">GET {request.url}</code>
          </p>
          <ReadView what="Episode folder" read={read}>
            {(body) => (
              <ExplainedFields label="Episode folder" table={FOLDER_FIELDS} values={body} />
            )}
          </ReadView>
        </>
      )}
    </DataPanel>
  );
}
