// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ip } from "../../../tests/fixtures/remote-cdr";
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

describe("giveBack (#171)", () => {
  it("drops a window given back to 0, so a refused call holds no key-table slot", () => {
    const clock = movableClock(1000);
    const limiter = createRateLimiter(1, clock, { maxKeys: 2 });
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("b").ok).toBe(true);
    limiter.giveBack("b");
    // With "b" gone the table has room, so "c" evicts nothing and "a" keeps its spent window.
    expect(limiter.take("c").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
  });

  it("keeps a window that still holds calls", () => {
    const limiter = createRateLimiter(2, movableClock(1000));
    limiter.take("a");
    limiter.take("a");
    limiter.giveBack("a");
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
    limiter.giveBack("never-taken");
  });
});

describe("createAddressLimiter (SSRF R15, #171)", () => {
  it("takes only a ClientAddress, and refuses a rate-limit key cast past the brand", () => {
    const limiter = createAddressLimiter(10, movableClock(1000));
    // @ts-expect-error a /64 rate-limit key is not a ClientAddress, so the /48 tier cannot be skipped
    expect(limiter.take("2001:db8:1:1::/64")).toEqual({ ok: false, retryAfterSeconds: 60 });
    // @ts-expect-error neither is a bare string
    expect(limiter.take("unknown").ok).toBe(false);
    expect(limiter.take(ip("2001:db8:1:1::1")).ok).toBe(true);
  });

  it("counts each IPv6 /64 on its own, within its /48", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    expect(limiter.take(ip("2001:db8:1:1::1")).ok).toBe(true);
    expect(limiter.take(ip("2001:db8:1:1::2")).ok).toBe(true);
    expect(limiter.take(ip("2001:db8:1:1::3")).ok).toBe(false);
    expect(limiter.take(ip("2001:db8:1:2::1")).ok).toBe(true);
  });

  it(`refuses a /48 past ${WIDE_TIER_FACTOR} times the limit, whatever /64 it uses`, () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    const limit = 2 * WIDE_TIER_FACTOR;
    for (let index = 0; index < limit; index += 1) {
      expect(limiter.take(ip(`2001:db8:1:${index.toString(16)}::1`)).ok).toBe(true);
    }
    expect(limiter.take(ip("2001:db8:1:ffff::1"))).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(limiter.take(ip("2001:db8:2::1")).ok).toBe(true);
  });

  it("keeps a fresh client passing while one /48 floods the table", () => {
    const limiter = createAddressLimiter(10, movableClock(1000));
    for (let index = 0; index < 65_536; index += 1) {
      limiter.take(ip(`2001:db8:1:${index.toString(16)}::1`));
    }
    expect(limiter.take(ip("198.51.100.7"))).toEqual({ ok: true });
    expect(limiter.take(ip("2001:db8:9:1::1"))).toEqual({ ok: true });
  });

  it("refuses an IPv4 /24 past the wide tier, whatever address it uses (S1)", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    for (let index = 1; index <= 2 * WIDE_TIER_FACTOR; index += 1) {
      expect(limiter.take(ip(`198.51.100.${index}`)).ok).toBe(true);
    }
    expect(limiter.take(ip("198.51.100.200"))).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(limiter.take(ip("198.51.101.1")).ok).toBe(true);
  });

  it("counts each scope apart, so a client's spent share of one origin leaves another (B1)", () => {
    const limiter = createAddressLimiter(1, movableClock(1000));
    expect(limiter.take(ip("198.51.100.7"), "https://a.example.org").ok).toBe(true);
    expect(limiter.take(ip("198.51.100.7"), "https://a.example.org").ok).toBe(false);
    expect(limiter.take(ip("198.51.100.7"), "https://b.example.org").ok).toBe(true);
    expect(limiter.take(ip("198.51.100.8"), "https://a.example.org").ok).toBe(true);
  });

  it("keeps one client's share and its wide tier under the origin's limit", () => {
    expect(proxyClientLimit(300)).toBe(60);
    expect(proxyClientLimit(300) * WIDE_TIER_FACTOR).toBeLessThan(300);
    expect(proxyClientLimit(1)).toBe(1);
  });

  it("never counts a refused call against the network: one IPv4 address at 4x its limit leaves its /24 open", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    for (let index = 0; index < 4 * 2 * WIDE_TIER_FACTOR; index += 1)
      limiter.take(ip("198.51.100.7"));
    expect(limiter.take(ip("198.51.100.8"))).toEqual({ ok: true });
    expect(limiter.take(ip("198.51.100.8"))).toEqual({ ok: true });
  });

  it("never counts a refused call against the network: one /64 at 4x its limit leaves its /48 open", () => {
    const limiter = createAddressLimiter(2, movableClock(1000));
    for (let index = 0; index < 4 * 2 * WIDE_TIER_FACTOR; index += 1)
      limiter.take(ip("2001:db8:1:1::1"));
    expect(limiter.take(ip("2001:db8:1:2::1"))).toEqual({ ok: true });
  });

  it("gives the narrow count back when the network tier refuses", () => {
    const clock = movableClock(1000);
    const limiter = createAddressLimiter(2, clock);
    for (let index = 1; index <= WIDE_TIER_FACTOR; index += 1) {
      limiter.take(ip(`198.51.100.${index}`));
      limiter.take(ip(`198.51.100.${index}`));
    }
    clock.set(1030);
    for (let index = 0; index < 3; index += 1) {
      expect(limiter.take(ip("198.51.100.50")).ok).toBe(false);
    }
    clock.set(1060);
    // The /24 window ended; the window of .50 (opened at 1030) is live, and the refused calls
    // left no count on it, so it still admits its full limit.
    expect(limiter.take(ip("198.51.100.50")).ok).toBe(true);
    expect(limiter.take(ip("198.51.100.50")).ok).toBe(true);
    expect(limiter.take(ip("198.51.100.50")).ok).toBe(false);
  });

  it("lets five addresses in two /24s spend the full 300 an origin allows (P1)", () => {
    const clock = movableClock(1000);
    const origin = createRateLimiter(300, clock);
    const share = createAddressLimiter(proxyClientLimit(300), clock);
    const scope = "https://cdr.example.org";
    let spent = 0;
    for (const address of [
      "198.51.100.1",
      "198.51.100.2",
      "198.51.100.3",
      "198.51.100.4",
      "203.0.113.9",
    ]) {
      for (let index = 0; index < 100; index += 1) {
        if (!share.take(ip(address), scope).ok) continue;
        if (origin.take(scope).ok) spent += 1;
        else share.giveBack(ip(address), scope);
      }
    }
    expect(spent).toBe(300);
    expect(origin.take(scope).ok).toBe(false);
  });

  it("keys IPv4 by address alone", () => {
    const limiter = createAddressLimiter(1, movableClock(1000));
    expect(limiter.take(ip("198.51.100.7")).ok).toBe(true);
    expect(limiter.take(ip("198.51.100.7")).ok).toBe(false);
    expect(limiter.take(ip("198.51.100.8")).ok).toBe(true);
  });
});
