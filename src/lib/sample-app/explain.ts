// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** What one field means and the specification section that defines it. */
export interface FieldMeaning {
  readonly meaning: string;
  readonly source: string;
}

/** The fields of one kind of document, by name. */
export type FieldTable = Readonly<Record<string, FieldMeaning>>;

/**
 * Returns a value as one line of text: a string as it is, an openEHR data value or id by its
 * `value`, an array of strings joined, other arrays counted, anything else as compact JSON.
 */
export function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string")) {
    return value.join(", ");
  }
  if (Array.isArray(value) && value.length > 0) {
    return `${value.length} ${value.length === 1 ? "entry" : "entries"}: the JSON view shows them`;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const inner: unknown = (value as Readonly<Record<string, unknown>>)["value"];
    if (typeof inner === "string") return inner;
  }
  return JSON.stringify(value) ?? String(value);
}

/** The claims whose value is a NumericDate (RFC 7519 §2), shown as a date. */
export const TIME_CLAIMS: ReadonlySet<string> = new Set(["iat", "exp", "nbf", "auth_time"]);

/** What a field no table explains shows instead of a meaning. */
export const UNKNOWN_FIELD: FieldMeaning = {
  meaning: "No specification the sample app follows defines this member.",
  source: "",
};

/** Returns what `name` means in `table`, or {@link UNKNOWN_FIELD}. */
export function meaningOf(table: FieldTable, name: string): FieldMeaning {
  return Object.hasOwn(table, name) ? (table[name] ?? UNKNOWN_FIELD) : UNKNOWN_FIELD;
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
  ["second", 1],
];

/** Says how far `seconds` is from `now`, both in seconds since the epoch: "in 59 minutes". */
export function relativeTime(seconds: number, now: number): string {
  const delta = seconds - now;
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(delta) >= size || unit === "second") {
      return format.format(Math.round(delta / size), unit);
    }
  }
  return format.format(0, "second");
}

/** Formats seconds since the epoch as a date and time in the reader's time zone. */
export function formatDate(seconds: number): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "long" }).format(
    new Date(seconds * 1000),
  );
}
