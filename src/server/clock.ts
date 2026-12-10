// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * A JWT time: whole seconds since 1970-01-01T00:00:00Z UTC (RFC 7519 §2, NumericDate).
 *
 * Only {@link toNumericDate} makes one, so a millisecond timestamp never passes for it.
 */
export type NumericDate = number & { readonly __brand: "NumericDate" };

/**
 * Parses a number as a {@link NumericDate}.
 *
 * @throws RangeError when the value is not a non-negative safe integer.
 */
export function toNumericDate(seconds: number): NumericDate {
  if (!Number.isSafeInteger(seconds) || seconds < 0) {
    throw new RangeError(`a NumericDate is a whole number of seconds, got ${seconds}`);
  }
  return seconds as NumericDate;
}

/** The one source of the server's time, injected so tests can pin each boundary. */
export interface Clock {
  /** Returns the current time in whole seconds. */
  now(): NumericDate;
}

/** The clock that reads the system time, truncated to whole seconds. */
export const systemClock: Clock = {
  now: () => toNumericDate(Math.floor(Date.now() / 1000)),
};

/** Returns a clock that always answers `seconds`, for tests. */
export function fixedClock(seconds: number): Clock {
  const now = toNumericDate(seconds);
  return { now: () => now };
}
