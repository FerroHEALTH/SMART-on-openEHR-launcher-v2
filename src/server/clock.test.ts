// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { fixedClock, systemClock, toNumericDate } from "./clock";

describe("toNumericDate (RFC 7519 §2)", () => {
  it("accepts whole seconds", () => {
    expect(toNumericDate(1_797_000_000)).toBe(1_797_000_000);
  });

  it.each([1.5, -1, Number.NaN, Number.POSITIVE_INFINITY])("refuses %s", (value) => {
    expect(() => toNumericDate(value)).toThrow(RangeError);
  });
});

describe("systemClock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("truncates the system time to whole seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_797_000_000_999);
    expect(systemClock.now()).toBe(1_797_000_000);
  });
});

describe("fixedClock", () => {
  it("always answers the same time", () => {
    const clock = fixedClock(42);
    expect([clock.now(), clock.now()]).toEqual([42, 42]);
  });
});
