// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon, ClockAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { keySetQueryOptions, tokenCheckQueryOptions } from "@/lib/sample-app/queries";
import { decodeToken, type TokenExpectation } from "@/lib/sample-app/tokens";
import { JsonBlock } from "./json-block";

function formatTime(seconds: number): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "long" }).format(
    new Date(seconds * 1000),
  );
}

/** Says whether a token's signature and claims check out, with an icon and text (WCAG 1.4.1). */
function Validity({
  token,
  keySetUrl,
  expected,
}: Readonly<{
  token: string;
  keySetUrl: string | undefined;
  expected: Omit<TokenExpectation, "keySet">;
}>) {
  const queryClient = useQueryClient();
  const check = useQuery({
    ...tokenCheckQueryOptions(token, keySetUrl ?? "", expected, (url) =>
      queryClient.fetchQuery(keySetQueryOptions(url)),
    ),
    enabled: keySetUrl !== undefined,
  });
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
          : `, and it expires ${formatTime(check.data.expiresAt)}.`}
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

/** Shows one JWT decoded, its header and claims each in its own scroll region, and its validity. */
export function TokenPanel({
  title,
  token,
  keySetUrl,
  expected,
}: Readonly<{
  title: string;
  token: string;
  keySetUrl: string | undefined;
  expected: Omit<TokenExpectation, "keySet">;
}>) {
  const decoded = decodeToken(token);
  const id = `token-${title.toLowerCase().replaceAll(/[^a-z]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold text-primary">
        {title}
      </h2>
      {decoded.ok ? (
        <>
          <Validity token={token} keySetUrl={keySetUrl} expected={expected} />
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            <JsonBlock label={`${title} header`} value={decoded.value.header} />
            <JsonBlock label={`${title} claims`} value={decoded.value.claims} />
          </div>
        </>
      ) : (
        <p className="flex items-start gap-2 text-sm">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          {decoded.error}
        </p>
      )}
    </section>
  );
}
