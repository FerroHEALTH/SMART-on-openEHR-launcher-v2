// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { type Clock, type NumericDate, toNumericDate } from "../clock";
import {
  createAddressLimiter,
  createRateLimiter,
  proxyClientLimit,
  RATE_LIMIT_MAX_KEYS,
  WIDE_TIER_FACTOR,
} from "./rate-limit";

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

  it("evicts the oldest window for a new key past the cap, never refusing the new key (#171)", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock, { maxKeys: 3 });
    for (const key of ["a", "b", "c"]) expect(limiter.take(key).ok).toBe(true);
    clock.set(1010);
    expect(limiter.take("d")).toEqual({ ok: true });
    // "a" was the oldest window, so it starts over; "b" keeps its spent window.
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("c")).toEqual({ ok: false, retryAfterSeconds: 50 });
  });

  it("drops an expired window from the front when its key comes back", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock, { maxKeys: 2 });
    limiter.take("a");
    clock.set(1030);
    limiter.take("b");
    clock.set(1060);
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("b")).toEqual({ ok: false, retryAfterSeconds: 30 });
  });

  it("lets a fresh client pass with 10 000 attacker keys live, in bounded time (#171)", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(10, clock);
    const started = performance.now();
    for (let index = 0; index < RATE_LIMIT_MAX_KEYS; index += 1) {
      expect(limiter.take(`attacker-${index}`).ok).toBe(true);
    }
    expect(limiter.take("fresh-client")).toEqual({ ok: true });
    for (let index = 0; index < 10_000; index += 1) limiter.take(`more-${index}`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("createAddressLimiter (SSRF R15, #171)", () => {
  it("counts each IPv6 /64 on its own, within its /48", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    expect(limiter.take("2001:db8:1:1::1").ok).toBe(true);
    expect(limiter.take("2001:db8:1:1::2").ok).toBe(true);
    expect(limiter.take("2001:db8:1:1::3").ok).toBe(false);
    expect(limiter.take("2001:db8:1:2::1").ok).toBe(true);
  });

  it(`refuses a /48 past ${WIDE_TIER_FACTOR} times the limit, whatever /64 it uses`, () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    const limit = 2 * WIDE_TIER_FACTOR;
    for (let index = 0; index < limit; index += 1) {
      expect(limiter.take(`2001:db8:1:${index.toString(16)}::1`).ok).toBe(true);
    }
    expect(limiter.take("2001:db8:1:ffff::1")).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(limiter.take("2001:db8:2::1").ok).toBe(true);
  });

  it("keeps a fresh client passing while one /48 floods the table", () => {
    const limiter = createAddressLimiter(10, movableClock(1000));
    for (let index = 0; index < 65_536; index += 1) {
      limiter.take(`2001:db8:1:${index.toString(16)}::1`);
    }
    expect(limiter.take("198.51.100.7")).toEqual({ ok: true });
    expect(limiter.take("2001:db8:9:1::1")).toEqual({ ok: true });
  });

  it("refuses an IPv4 /24 past the wide tier, whatever address it uses (S1)", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    for (let index = 1; index <= 2 * WIDE_TIER_FACTOR; index += 1) {
      expect(limiter.take(`198.51.100.${index}`).ok).toBe(true);
    }
    expect(limiter.take("198.51.100.200")).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(limiter.take("198.51.101.1").ok).toBe(true);
  });

  it("counts each scope apart, so a client's spent share of one origin leaves another (B1)", () => {
    const limiter = createAddressLimiter(1, movableClock(1000));
    expect(limiter.take("198.51.100.7", "https://a.example.org").ok).toBe(true);
    expect(limiter.take("198.51.100.7", "https://a.example.org").ok).toBe(false);
    expect(limiter.take("198.51.100.7", "https://b.example.org").ok).toBe(true);
    expect(limiter.take("198.51.100.8", "https://a.example.org").ok).toBe(true);
  });

  it("keeps one client's share and its wide tier under the origin's limit", () => {
    expect(proxyClientLimit(300)).toBe(60);
    expect(proxyClientLimit(300) * WIDE_TIER_FACTOR).toBeLessThan(300);
    expect(proxyClientLimit(1)).toBe(1);
  });

  it("keys IPv4 by address alone", () => {
    const limiter = createAddressLimiter(1, movableClock(1000));
    expect(limiter.take("198.51.100.7").ok).toBe(true);
    expect(limiter.take("198.51.100.7").ok).toBe(false);
    expect(limiter.take("198.51.100.8").ok).toBe(true);
  });
});
