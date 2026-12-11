// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { type Clock, type NumericDate, toNumericDate } from "../clock";
import { createRateLimiter, RATE_LIMIT_MAX_KEYS } from "./rate-limit";

function movableClock(start: number): Clock & { set(seconds: number): void } {
  let now: NumericDate = toNumericDate(start);
  return {
    now: () => now,
    set: (seconds) => {
      now = toNumericDate(seconds);
    },
  };
}

describe("createRateLimiter (SSRF R15)", () => {
  it("allows the limit in one minute, then refuses with the seconds left", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(2, clock);
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("a")).toEqual({ ok: true });
    clock.set(1015);
    expect(limiter.take("a")).toEqual({ ok: false, retryAfterSeconds: 45 });
  });

  it("counts each key on its own", () => {
    const limiter = createRateLimiter(1, movableClock(1000));
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("b").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
  });

  it("opens a new window at the minute boundary, not before", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock);
    limiter.take("a");
    clock.set(1059);
    expect(limiter.take("a").ok).toBe(false);
    clock.set(1060);
    expect(limiter.take("a").ok).toBe(true);
  });

  it("drops expired windows once it holds many keys", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock);
    for (let index = 0; index < 10_000; index += 1) limiter.take(`k${index}`);
    clock.set(1100);
    expect(limiter.take("k0").ok).toBe(true);
    expect(limiter.take("k0").ok).toBe(false);
  });

  it("refuses a new key past the cap until the oldest window ends, and fails closed (S2)", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(5, clock, { maxKeys: 3 });
    for (const key of ["a", "b", "c"]) expect(limiter.take(key).ok).toBe(true);
    clock.set(1010);
    expect(limiter.take("d")).toEqual({ ok: false, retryAfterSeconds: 50 });
    expect(limiter.take("a")).toEqual({ ok: true });
    clock.set(1060);
    expect(limiter.take("d")).toEqual({ ok: true });
  });

  it("drops an expired window from the front when its key comes back", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock, { maxKeys: 2 });
    limiter.take("a");
    clock.set(1030);
    limiter.take("b");
    clock.set(1060);
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("c")).toEqual({ ok: false, retryAfterSeconds: 30 });
    clock.set(1090);
    expect(limiter.take("c")).toEqual({ ok: true });
  });

  it("takes 20 000 distinct keys in one window in bounded time and memory (S2)", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(10, clock);
    const started = performance.now();
    let refused = 0;
    for (let index = 0; index < 20_000; index += 1) {
      if (!limiter.take(`2001:db8:1:${index.toString(16)}::/64`).ok) refused += 1;
    }
    expect(performance.now() - started).toBeLessThan(500);
    expect(refused).toBe(20_000 - RATE_LIMIT_MAX_KEYS);
  });
});
