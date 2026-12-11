// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon, ClockAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { type FieldTable, formatDate, relativeTime } from "@/lib/sample-app/explain";
import { keySetQueryOptions, tokenCheckQueryOptions } from "@/lib/sample-app/queries";
import { decodeToken, type TokenExpectation } from "@/lib/sample-app/tokens";
import { DataPanel, ReadableOrJson, SandboxSecretNote, type SectionSummary } from "./data-panel";
import { ExplainedFields, useNow } from "./explained-fields";
import { JWT_HEADER_FIELDS } from "./field-meanings";
import { JsonBlock } from "./json-block";

/** Checks a token's signature and claims against the issuer's key set, once per token. */
function useTokenCheck(
  token: string,
  keySetUrl: string | undefined,
  expected: Omit<TokenExpectation, "keySet">,
) {
  const queryClient = useQueryClient();
  return useQuery({
    ...tokenCheckQueryOptions(token, keySetUrl ?? "", expected, (url) =>
      queryClient.fetchQuery(keySetQueryOptions(url)),
    ),
    enabled: keySetUrl !== undefined,
  });
}

type Check = ReturnType<typeof useTokenCheck>;

/** Returns a token check as a one-line summary: "Valid, signature checked, expires in 59 minutes". */
function checkSummary(check: Check, keySetUrl: string | undefined, now: number): SectionSummary {
  if (keySetUrl === undefined) return { tone: "bad", text: "Not checked: no jwks_uri." };
  if (check.data === undefined) return { tone: "pending", text: "Checking the signature." };
  switch (check.data.kind) {
    case "valid": {
      const expiresAt = check.data.expiresAt;
      return {
        tone: "good",
        text: `Valid, signature checked${expiresAt === undefined ? "" : `, expires ${relativeTime(expiresAt, now)}`}.`,
      };
    }
    case "expired":
      return { tone: "bad", text: "Expired." };
    case "invalid":
      return { tone: "bad", text: `Not valid: ${check.data.message}` };
    default: {
      const unknown: never = check.data;
      return unknown;
    }
  }
}

/** Says whether a token's signature and claims check out, with an icon and text (WCAG 1.4.1). */
function Validity({ check, keySetUrl }: Readonly<{ check: Check; keySetUrl: string | undefined }>) {
  let content: ReactNode;
  if (keySetUrl === undefined) {
    content = (
      <>
        <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
        Not checked: the discovery document lists no jwks_uri.
      </>
    );
  } else if (check.data === undefined) {
    content = (
      <>
        <Spinner aria-hidden="true" />
        Checking the signature against the issuer's key set.
      </>
    );
  } else if (check.data.kind === "valid") {
    content = (
      <>
        <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0 text-success" />
        Valid: the signature matches the issuer's key set
        {check.data.expiresAt === undefined
          ? "."
          : `, and it expires ${formatDate(check.data.expiresAt)}.`}
      </>
    );
  } else {
    content = (
      <>
        {check.data.kind === "expired" ? (
          <ClockAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
        ) : (
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
        )}
        {check.data.kind === "expired" ? "Expired: " : "Not valid: "}
        {check.data.message}
      </>
    );
  }
  return (
    <p role="status" className="flex items-start gap-2 text-sm break-words">
      {content}
    </p>
  );
}

/**
 * Shows one JWT decoded: its validity, then its claims and header, each member explained with
 * its specification, or as JSON.
 */
export function TokenPanel({
  id,
  title,
  source,
  token,
  claims,
  keySetUrl,
  expected,
  secret,
}: Readonly<{
  id: "access-token" | "id-token";
  title: string;
  source: ReactNode;
  token: string;
  claims: FieldTable;
  keySetUrl: string | undefined;
  expected: Omit<TokenExpectation, "keySet">;
  /** Whether the token is a credential, which gets the sandbox-only note. */
  secret: boolean;
}>) {
  const decoded = decodeToken(token);
  const check = useTokenCheck(token, keySetUrl, expected);
  const now = useNow();
  const summary: SectionSummary = decoded.ok
    ? checkSummary(check, keySetUrl, now)
    : { tone: "bad", text: decoded.error };
  return (
    <DataPanel id={id} title={title} summary={summary} source={source}>
      {decoded.ok ? (
        <>
          <Validity check={check} keySetUrl={keySetUrl} />
          {secret ? <SandboxSecretNote what={`the ${title.toLowerCase()}`} /> : null}
          <ReadableOrJson
            label={title}
            json={
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <JsonBlock label={`${title} header`} value={decoded.value.header} />
                <JsonBlock label={`${title} claims`} value={decoded.value.claims} />
              </div>
            }
          >
            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-semibold">Claims</h3>
                <ExplainedFields
                  label={`${title} claims`}
                  table={claims}
                  values={decoded.value.claims}
                  expiry="exp"
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-semibold">Header</h3>
                <ExplainedFields
                  label={`${title} header`}
                  table={JWT_HEADER_FIELDS}
                  values={decoded.value.header}
                />
              </div>
            </div>
          </ReadableOrJson>
        </>
      ) : (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {decoded.error}
        </p>
      )}
    </DataPanel>
  );
}
