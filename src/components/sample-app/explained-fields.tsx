// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ClockAlertIcon, ClockIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  displayValue,
  type FieldTable,
  formatDate,
  meaningOf,
  relativeTime,
  TIME_CLAIMS,
} from "@/lib/sample-app/explain";

/**
 * A token-like value (no spaces or commas) longer than this shows its start in the readable view;
 * the JSON view has it whole. Lists and text wrap instead.
 */
const LONG_VALUE = 96;
const OPAQUE = /^[\w.~+/=-]+$/;

/** Returns the browser's clock in whole seconds, moving every 15 seconds; call it in the browser only. */
export function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** Shows a NumericDate as a date and a relative time; an expiry in the past says so in text. */
export function TimeNote({
  seconds,
  now,
  expiry,
}: Readonly<{ seconds: number; now: number; expiry: boolean }>) {
  const expired = expiry && seconds <= now;
  return (
    <span className="flex items-start gap-1.5 font-sans">
      {expired ? (
        <ClockAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      ) : (
        <ClockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0">
        {expired ? <strong className="font-semibold text-destructive">Expired </strong> : null}
        {expiry && !expired ? "Expires " : ""}
        {formatDate(seconds)} ({relativeTime(seconds, now)})
      </span>
    </span>
  );
}

/** The members whose string value is a space-separated list (RFC 6749 §3.3; RFC 9068 §2.2.3). */
const SPACE_LISTS: ReadonlySet<string> = new Set(["scope", "grant_scope"]);

/** Returns the items of a list value: an array of strings, or a space-separated scope string. */
function listItems(name: string, value: unknown): readonly string[] | undefined {
  if (Array.isArray(value) && value.length > 0) {
    const items = value.filter((item) => typeof item === "string");
    return items.length === value.length ? items : undefined;
  }
  if (typeof value === "string" && SPACE_LISTS.has(name)) {
    const items = value.split(" ").filter((item) => item !== "");
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

/** Shows a list value as chips that wrap inside their cell. */
function Chips({ label, items }: Readonly<{ label: string; items: readonly string[] }>) {
  return (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
      {items.map((item) => (
        <li key={item} className="min-w-0 max-w-full">
          <Badge variant="outline" className="h-auto max-w-full whitespace-normal break-all">
            {item}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function ValueText({ text }: Readonly<{ text: string }>) {
  if (!OPAQUE.test(text)) return <span className="min-w-0 wrap-anywhere">{text}</span>;
  if (text.length <= LONG_VALUE) return <span className="min-w-0 break-all">{text}</span>;
  return (
    <span className="min-w-0 break-all">
      {text.slice(0, 40)}…{" "}
      <span className="font-sans text-muted-foreground">
        ({text.length} characters; the JSON view shows it whole)
      </span>
    </span>
  );
}

/**
 * Lists the members of a JSON object, each with its value and a one-line meaning that cites the
 * specification defining it. React escapes every value, so untrusted text renders as text.
 *
 * `dates` gives a member a NumericDate to show beside its value (`expires_in` has one counted
 * from the response); a NumericDate claim gets one by itself. `expiry` names the member whose
 * date is an expiry, so a past one is marked "Expired" in text (WCAG 2.2 SC 1.4.1).
 */
export function ExplainedFields({
  label,
  table,
  values,
  dates = {},
  expiry,
}: Readonly<{
  label: string;
  table: FieldTable;
  values: Readonly<Record<string, unknown>>;
  dates?: Readonly<Record<string, number>>;
  expiry?: string;
}>) {
  const now = useNow();
  const entries = Object.entries(values);
  if (entries.length === 0) return <p className="text-sm">The {label} has no members.</p>;
  return (
    <div className="@container min-w-0">
      <div
        aria-hidden="true"
        className="hidden border-b pb-2 text-xs font-medium text-muted-foreground @2xl:grid @2xl:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-x-6"
      >
        <span>Field</span>
        <span>Value</span>
        <span>What it means</span>
      </div>
      <dl aria-label={label} className="flex min-w-0 flex-col text-sm">
        {entries.map(([name, value]) => {
          const meaning = meaningOf(table, name);
          const items = listItems(name, value);
          const date =
            dates[name] ?? (TIME_CLAIMS.has(name) && typeof value === "number" ? value : undefined);
          return (
            <div
              key={name}
              className="grid min-w-0 gap-x-6 gap-y-1 border-b py-2.5 last:border-b-0 @2xl:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1fr)]"
            >
              <dt className="font-mono font-medium break-all">{name}</dt>
              <dd className="flex min-w-0 flex-col gap-1 font-mono">
                {items === undefined ? (
                  <ValueText text={displayValue(value)} />
                ) : (
                  <Chips label={`${name}: ${items.length} values`} items={items} />
                )}
                {date === undefined ? null : (
                  <TimeNote seconds={date} now={now} expiry={name === expiry} />
                )}
              </dd>
              <dd className="min-w-0 break-words text-muted-foreground">
                {meaning.meaning}
                {meaning.source === "" ? null : (
                  <cite className="not-italic"> ({meaning.source})</cite>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
