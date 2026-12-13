// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AppConfigurationRow } from "@/lib/launch/app-configuration";
import { CopyButton } from "./copy-button";

const TITLE_ID = "app-configuration-title";

function Code({ children }: Readonly<{ children: string }>) {
  return (
    <code className="block min-w-0 flex-1 rounded-md bg-background px-2 py-1 font-mono text-xs break-all">
      {children}
    </code>
  );
}

function Value({
  row,
  copy,
  stale,
}: Readonly<{
  row: AppConfigurationRow;
  copy: ((row: AppConfigurationRow) => ReactNode) | undefined;
  stale: { readonly unavailable: boolean; readonly describedBy: string | undefined };
}>) {
  const { content } = row;
  const action = (value: string) =>
    copy?.(row) ??
    (row.copyable ? (
      <CopyButton
        value={value}
        what={row.label}
        unavailable={row.encoded && stale.unavailable}
        describedBy={stale.describedBy}
      />
    ) : null);
  switch (content.kind) {
    case "value":
      return (
        <div className="flex min-w-0 items-start gap-1">
          <Code>{content.value}</Code>
          {action(content.value)}
        </div>
      );
    case "values":
      return (
        <ul className="flex min-w-0 flex-col gap-1">
          {content.values.map((item) => (
            <li key={item} className="flex min-w-0 items-start gap-1">
              <Code>{item}</Code>
              {row.copyable ? <CopyButton value={item} what={`${row.label} ${item}`} /> : null}
            </li>
          ))}
        </ul>
      );
    case "rule":
      return <p className="text-sm">{content.text}</p>;
    case "missing":
      return (
        <div className="flex min-w-0 items-start gap-1">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            <InfoIcon aria-hidden="true" className="mr-1.5 inline size-4 align-text-bottom" />
            {content.reason}
          </p>
          {copy?.(row)}
        </div>
      );
    default: {
      const unreachable: never = content;
      return unreachable;
    }
  }
}

/**
 * Lists every value the app is configured with for the chosen launch, as a description list with
 * a copy button per value the app takes as it is.
 *
 * `copy` replaces the copy button of a row, as the issuer of a launch without an EHR does: it is
 * the form's submit, so a press shows the problems when the value is missing. While `updating`,
 * the copy buttons of the values the encoder computes are unavailable, and `describedBy` names
 * the text that says why.
 */
export function AppConfiguration({
  rows,
  copy,
  updating = false,
  describedBy,
}: Readonly<{
  rows: readonly AppConfigurationRow[];
  copy?: ((row: AppConfigurationRow) => ReactNode) | undefined;
  updating?: boolean;
  describedBy?: string;
}>) {
  const stale = { unavailable: updating, describedBy };
  return (
    <div className="flex flex-col gap-3">
      <h3 id={TITLE_ID} className="font-heading text-base font-semibold">
        Configure your app with these values
      </h3>
      <dl
        aria-labelledby={TITLE_ID}
        className="grid grid-cols-1 gap-x-4 gap-y-1 md:grid-cols-[minmax(9rem,max-content)_minmax(0,1fr)] md:gap-y-3"
      >
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="pt-1 text-sm font-medium max-md:mt-2">{row.label}</dt>
            <dd className="flex min-w-0 flex-col gap-1">
              <Value row={row} copy={copy} stale={stale} />
              {row.note === undefined ? null : (
                <p className="text-xs text-muted-foreground">{row.note}</p>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
