// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { type FieldTable, relativeTime } from "@/lib/sample-app/explain";
import { keySetQueryOptions, tokenCheckQueryOptions } from "@/lib/sample-app/queries";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken, type TokenExpectation } from "@/lib/sample-app/tokens";
import { DetailPage, type PageSummary, ReadableOrJson, SandboxSecretNote } from "./detail-page";
import { ExplainedFields, useNow } from "./explained-fields";
import { ACCESS_TOKEN_CLAIMS, ID_TOKEN_CLAIMS, JWT_HEADER_FIELDS } from "./field-meanings";
import { JsonBlock, JwtBlock } from "./json-block";

/** What the app expects of one of its JWTs, and what its page says about it. */
interface TokenKind {
  readonly title: string;
  readonly source: ReactNode;
  readonly claims: FieldTable;
  readonly expected: Omit<TokenExpectation, "keySet">;
  /** Whether the token is a credential, which gets the sandbox-only note. */
  readonly secret: boolean;
}

/** The access token: a JWT access token (RFC 9068) the proxy and UserInfo check. */
export function accessTokenKind(session: SampleSession): TokenKind {
  return {
    title: "Access token",
    source:
      "The access_token of the token response: a JWT access token (RFC 9068) the proxy and UserInfo check.",
    claims: ACCESS_TOKEN_CLAIMS,
    expected: { issuer: session.iss, typ: "at+jwt", audience: session.serviceBaseUrl },
    secret: true,
  };
}

/** The id_token, sent because the app asked for `openid`. */
export function idTokenKind(session: SampleSession): TokenKind {
  return {
    title: "ID token",
    source:
      'The id_token of the token response, sent because the app asked for openid (OpenID Connect Core 1.0 §2; SMART App Launch 2.2, "Scopes for requesting identity data").',
    claims: ID_TOKEN_CLAIMS,
    expected: { issuer: session.iss, audience: session.clientId },
    secret: false,
  };
}

/**
 * Checks a token's signature and claims against the issuer's key set, once per token, and sums
 * the outcome up in one line.
 */
export function useTokenCheck(
  token: string | undefined,
  keySetUrl: string | undefined,
  expected: Omit<TokenExpectation, "keySet">,
) {
  const queryClient = useQueryClient();
  const now = useNow();
  const check = useQuery({
    ...tokenCheckQueryOptions(token ?? "", keySetUrl ?? "", expected, (url) =>
      queryClient.fetchQuery(keySetQueryOptions(url)),
    ),
    enabled: keySetUrl !== undefined && token !== undefined,
  });
  let summary: PageSummary;
  const decoded = token === undefined ? undefined : decodeToken(token);
  if (decoded === undefined) summary = { tone: "plain", text: "None in the token response." };
  else if (!decoded.ok) summary = { tone: "bad", text: decoded.error };
  else if (keySetUrl === undefined) {
    summary = { tone: "bad", text: "Not checked: the discovery document lists no jwks_uri." };
  } else if (check.data === undefined) {
    summary = { tone: "pending", text: "Checking the signature against the issuer's key set." };
  } else {
    switch (check.data.kind) {
      case "valid": {
        const expiresAt = check.data.expiresAt;
        summary = {
          tone: "good",
          text: `Valid: the signature matches the issuer's key set${expiresAt === undefined ? "" : `, and it expires ${relativeTime(expiresAt, now)}`}.`,
        };
        break;
      }
      case "expired":
        summary = { tone: "bad", text: `Expired: ${check.data.message}` };
        break;
      case "invalid":
        summary = { tone: "bad", text: `Not valid: ${check.data.message}` };
        break;
      default: {
        const unknown: never = check.data;
        summary = unknown;
      }
    }
  }
  return { decoded, summary };
}

/**
 * Shows one JWT the app holds: whether its signature and claims check out, then its claims and
 * header, each explained with its specification, or the token as received and decoded.
 */
export function TokenPage({
  kind,
  token,
  keySetUrl,
}: Readonly<{ kind: TokenKind; token: string | undefined; keySetUrl: string | undefined }>) {
  const { decoded, summary } = useTokenCheck(token, keySetUrl, kind.expected);
  const lower = kind.title.toLowerCase();
  const idBase = lower.replaceAll(" ", "-");
  return (
    <DetailPage title={kind.title} summary={summary} source={kind.source}>
      {token === undefined || decoded === undefined ? (
        <p className="text-sm">
          The token response carries no {lower}. The app gets one when it asks for openid and the
          scope is granted.
        </p>
      ) : null}
      {decoded?.ok === false ? (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {decoded.error}
        </p>
      ) : null}
      {token !== undefined && decoded?.ok === true ? (
        <>
          {kind.secret ? <SandboxSecretNote what={`the ${lower}`} /> : null}
          <ReadableOrJson
            label={kind.title}
            json={
              <>
                <JwtBlock label={`${kind.title} as received`} token={token} />
                <div className="grid min-w-0 gap-3 2xl:grid-cols-2">
                  <JsonBlock label={`${kind.title} header`} value={decoded.value.header} />
                  <JsonBlock label={`${kind.title} claims`} value={decoded.value.claims} />
                </div>
              </>
            }
          >
            <div className="flex min-w-0 flex-col gap-8">
              <section aria-labelledby={`${idBase}-claims`} className="flex min-w-0 flex-col gap-2">
                <h3 id={`${idBase}-claims`} className="font-semibold">
                  Claims
                </h3>
                <ExplainedFields
                  label={`${kind.title} claims`}
                  table={kind.claims}
                  values={decoded.value.claims}
                  expiry="exp"
                />
              </section>
              <section aria-labelledby={`${idBase}-header`} className="flex min-w-0 flex-col gap-2">
                <h3 id={`${idBase}-header`} className="font-semibold">
                  Header
                </h3>
                <ExplainedFields
                  label={`${kind.title} header`}
                  table={JWT_HEADER_FIELDS}
                  values={decoded.value.header}
                />
              </section>
            </div>
          </ReadableOrJson>
        </>
      ) : null}
    </DetailPage>
  );
}
