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
import { DetailPage, type PageSummary, ReadView, readSummary } from "./detail-page";
import { ExplainedFields } from "./explained-fields";
import {
  DISCOVERY_FIELDS,
  EHR_FIELDS,
  EHR_STATUS_FIELDS,
  FOLDER_FIELDS,
  SERVER_OPTIONS_FIELDS,
  USERINFO_CLAIMS,
} from "./field-meanings";
import { LaunchCdrName } from "./launch-cdr";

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

function RequestLine({ request }: Readonly<{ request: HttpRequest }>) {
  return (
    <code className="rounded-sm bg-muted px-1 py-0.5 break-all">
      {request.method} {request.url}
    </code>
  );
}

/** Reads the CDR's `OPTIONS /` through the proxy and sums it up in one line. */
export function useCdr(session: SampleSession) {
  const request = proxyRequestOf(session.serviceBaseUrl, { kind: "system-options" });
  const read = useRead("server", session, request);
  const summary = readSummary(read, (body) => {
    const product = [stringOf(body["solution"]), stringOf(body["solution_version"])]
      .filter((part) => part !== undefined)
      .join(" ");
    const spec = stringOf(body["restapi_specs_version"]);
    return `${product === "" ? "The CDR answered" : product}${spec === undefined ? "" : `, ITS-REST ${spec}`}, through the proxy.`;
  });
  return { request, read, summary };
}

/** The CDR's `OPTIONS /` answer through the proxy (ITS-REST 1.1.0, System API). */
export function CdrPage({ session }: Readonly<{ session: SampleSession }>) {
  const { request, read, summary } = useCdr(session);
  return (
    <DetailPage
      title="CDR"
      summary={summary}
      source={
        <>
          Read with <RequestLine request={request} /> and the access token (ITS-REST 1.1.0, System
          API). The proxy forwards it to <LaunchCdrName session={session} />.
        </>
      }
    >
      <ReadView what="Server options" read={read}>
        {(body) => (
          <ExplainedFields label="Server options" table={SERVER_OPTIONS_FIELDS} values={body} />
        )}
      </ReadView>
    </DetailPage>
  );
}

/** Reads the discovery document as the app does and sums it up in one line. */
export function useConfiguration(session: SampleSession) {
  const url = discoveryUrlOf(session.iss);
  const read = useQuery(readQueryOptions("smart-configuration", { method: "GET", url }));
  const summary = readSummary(read, (body) => {
    const capabilities = Array.isArray(body["capabilities"]) ? body["capabilities"].length : 0;
    const pkce = body["code_challenge_methods_supported"];
    return `${capabilities} capabilities, PKCE ${pkce === undefined ? "not listed" : displayValue(pkce)}, from the issuer.`;
  });
  return { url, read, summary };
}

/** The discovery document as the app reads it (SMART App Launch 2.2, Conformance). */
export function ConfigurationPage({ session }: Readonly<{ session: SampleSession }>) {
  const { url, read, summary } = useConfiguration(session);
  return (
    <DetailPage
      title="SMART configuration"
      summary={summary}
      source={
        <>
          Read with <RequestLine request={{ method: "GET", url }} /> (SMART App Launch 2.2,
          Conformance; SMART on openEHR, Service Discovery).
        </>
      }
    >
      <ReadView what="SMART configuration" read={read}>
        {(body) => (
          <ExplainedFields label="SMART configuration" table={DISCOVERY_FIELDS} values={body} />
        )}
      </ReadView>
    </DetailPage>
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

/** Returns a UserInfo answer as "name (sub)", or the `sub` alone when it carries no name. */
export function userLabel(body: Readonly<Record<string, unknown>>): string {
  const name = stringOf(body["name"]);
  const sub = displayValue(body["sub"]);
  return name === undefined ? sub : `${name} (${sub})`;
}

/** Reads UserInfo with the access token, once per token; nothing without a userinfo_endpoint. */
export function useUserInfo(session: SampleSession) {
  const endpoint = session.userinfoEndpoint;
  const read = useRead(
    "userinfo",
    session,
    endpoint === undefined ? undefined : { method: "GET", url: endpoint },
  );
  const summary: PageSummary =
    endpoint === undefined
      ? { tone: "plain", text: "No userinfo_endpoint in the discovery document." }
      : readSummary(read, (body) => `${userLabel(body)}, from UserInfo.`);
  return { endpoint, read, summary };
}

/** The signed-in user from UserInfo (OpenID Connect Core 1.0 §5.3). */
export function UserPage({ session }: Readonly<{ session: SampleSession }>) {
  const { endpoint, read, summary } = useUserInfo(session);
  return (
    <DetailPage
      title="User"
      summary={summary}
      source={
        endpoint === undefined ? (
          "The discovery document lists no userinfo_endpoint, so the app cannot read the user."
        ) : (
          <>
            Read with <RequestLine request={{ method: "GET", url: endpoint }} /> and the access
            token (OpenID Connect Core 1.0 §5.3). The user is a simulated sandbox user.
          </>
        )
      }
    >
      {endpoint === undefined ? null : (
        <ReadView what="UserInfo" read={read}>
          {(body) => (
            <div className="flex min-w-0 flex-col gap-4">
              <SubjectCheck sub={body["sub"]} idToken={session.idToken} />
              <ExplainedFields label="UserInfo claims" table={USERINFO_CLAIMS} values={body} />
            </div>
          )}
        </ReadView>
      )}
    </DetailPage>
  );
}

/** Returns a string member of the token response, or `undefined`. */
export function contextMember(session: SampleSession, name: string): string | undefined {
  return stringOf(session.tokenResponse[name]);
}

/** Returns the one-line summary of the EHR and its `EHR_STATUS`. */
function ehrSummary(ehr: Read, status: Read): PageSummary {
  const first = readSummary(ehr, () => "");
  if (first.tone !== "good") return first;
  return readSummary(status, (body) => {
    const queryable = body["is_queryable"] === true ? "queryable" : "not queryable";
    const modifiable = body["is_modifiable"] === true ? "modifiable" : "not modifiable";
    return `EHR and EHR_STATUS read: ${queryable}, ${modifiable}.`;
  });
}

/** Reads the EHR in context and its `EHR_STATUS` through the proxy, once per token. */
export function useEhr(session: SampleSession) {
  const ehrId = contextMember(session, "ehrId");
  const base = session.serviceBaseUrl;
  const ehrRequest =
    ehrId === undefined ? undefined : proxyRequestOf(base, { kind: "ehr-read", ehrId });
  const statusRequest =
    ehrId === undefined ? undefined : proxyRequestOf(base, { kind: "ehr-status", ehrId });
  const ehr = useRead("ehr", session, ehrRequest);
  const status = useRead("ehr-status", session, statusRequest);
  const summary: PageSummary =
    ehrId === undefined
      ? { tone: "plain", text: "No ehrId in the token response." }
      : ehrSummary(ehr, status);
  return { ehrRequest, statusRequest, ehr, status, summary };
}

/** The EHR in context and its `EHR_STATUS`, read through the proxy (ITS-REST 1.1.0, EHR API). */
export function EhrPage({ session }: Readonly<{ session: SampleSession }>) {
  const { ehrRequest, statusRequest, ehr, status, summary } = useEhr(session);
  return (
    <DetailPage
      title="EHR"
      summary={summary}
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
        <div className="flex min-w-0 flex-col gap-10">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold">EHR</h3>
              <p className="text-sm text-muted-foreground">
                <RequestLine request={ehrRequest} />
              </p>
            </div>
            <ReadView what="EHR" read={ehr}>
              {(body) => <ExplainedFields label="EHR" table={EHR_FIELDS} values={body} />}
            </ReadView>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold">EHR_STATUS</h3>
              <p className="text-sm text-muted-foreground">
                <RequestLine request={statusRequest} />
              </p>
            </div>
            <ReadView what="EHR_STATUS" read={status}>
              {(body) => (
                <ExplainedFields label="EHR_STATUS" table={EHR_STATUS_FIELDS} values={body} />
              )}
            </ReadView>
          </div>
        </div>
      )}
    </DetailPage>
  );
}

/** Reads the episode in context, its folder in the EHR's directory, once per token. */
export function useEpisode(session: SampleSession) {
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
  let summary: PageSummary = {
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
  return { request, read, summary, missing };
}

/** The episode in context: its folder in the EHR's directory (ITS-REST 1.1.0, Directory). */
export function EpisodePage({ session }: Readonly<{ session: SampleSession }>) {
  const { request, read, summary, missing } = useEpisode(session);
  return (
    <DetailPage
      title="Episode"
      summary={summary}
      source={
        <>
          The episodeId of the token response (SMART on openEHR, "Experimental: Episode Context").
          On this launcher it is a folder path in the EHR's directory, read with{" "}
          {request === undefined ? "the path parameter" : <RequestLine request={request} />}{" "}
          (ITS-REST 1.1.0, EHR API, Directory).
        </>
      }
    >
      {request === undefined ? (
        <p className="text-sm">{missing}</p>
      ) : (
        <ReadView what="Episode folder" read={read}>
          {(body) => <ExplainedFields label="Episode folder" table={FOLDER_FIELDS} values={body} />}
        </ReadView>
      )}
    </DetailPage>
  );
}
