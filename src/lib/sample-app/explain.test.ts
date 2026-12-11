// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { displayValue, formatDate, meaningOf, relativeTime, UNKNOWN_FIELD } from "./explain";

describe("meaningOf", () => {
  const table = { iss: { meaning: "The issuer.", source: "RFC 7519 section 4.1.1" } };

  it("returns a member's meaning, and plainly none for an unknown or inherited name", () => {
    expect(meaningOf(table, "iss").meaning).toBe("The issuer.");
    expect(meaningOf(table, "vendor_extra")).toBe(UNKNOWN_FIELD);
    expect(meaningOf(table, "toString")).toBe(UNKNOWN_FIELD);
  });
});

describe("relativeTime", () => {
  const now = 1_765_400_000;

  it("says how far ahead or behind a time is in the largest whole unit", () => {
    expect(relativeTime(now + 3540, now)).toBe("in 59 minutes");
    expect(relativeTime(now + 3600, now)).toBe("in 1 hour");
    expect(relativeTime(now - 120, now)).toBe("2 minutes ago");
    expect(relativeTime(now + 2 * 86_400, now)).toBe("in 2 days");
    expect(relativeTime(now - 5, now)).toBe("5 seconds ago");
    expect(relativeTime(now, now)).toBe("now");
  });
});

describe("formatDate", () => {
  it("formats a NumericDate (RFC 7519 §2) as a date with its year", () => {
    expect(formatDate(1_765_400_000)).toMatch(/2025/);
  });
});

describe("displayValue", () => {
  it("shows text as it is, a data value by its value, a string list joined, the rest as JSON", () => {
    expect(displayValue("x")).toBe("x");
    expect(displayValue({ _type: "HIER_OBJECT_ID", value: "abc" })).toBe("abc");
    expect(displayValue(["a", "b"])).toBe("a, b");
    expect(displayValue(true)).toBe("true");
    expect(displayValue({ _type: "PARTY_SELF" })).toBe('{"_type":"PARTY_SELF"}');
    expect(displayValue([{ id: 1 }, { id: 2 }])).toBe("2 entries: the JSON view shows them");
    expect(displayValue([{ id: 1 }])).toBe("1 entry: the JSON view shows them");
    expect(displayValue([])).toBe("[]");
  });
});
