// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Clock } from "../clock";
import {
  type ClientAddress,
  parseClientAddress,
  rateLimitKey,
  wideRateLimitKey,
} from "./client-address";

/** The answer of one {@link RateLimiter.take}: allowed, or refused with the seconds to wait. */
export type RateDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryAfterSeconds: number };

/** Counts requests per key in fixed one-minute windows. */
export interface RateLimiter {
  /** Counts one request of `key` and tells whether it is within the limit. */
  take(key: string): RateDecision;
  /** Uncounts one request of `key` that a wider limit refused after this one admitted it. */
  giveBack(key: string): void;
}

/** The most keys a limiter holds at once; past it, a new key evicts the oldest window. */
export const RATE_LIMIT_MAX_KEYS = 10_000;

/** How a limiter counts: the window and the most keys it holds. */
export interface RateLimiterOptions {
  readonly windowSeconds?: number;
  readonly maxKeys?: number;
}

/**
 * Creates an in-process rate limiter of `limit` requests per key per minute (SSRF R15), on the
 * server clock.
 *
 * No specification governs the window: our own design, a fixed window per key, held in memory
 * like the store of spent ids, so it needs one replica. The keys sit in the order their windows
 * opened, so expired windows are dropped from the front in amortised constant time; a new key past
 * `maxKeys` live windows evicts the oldest, so a flood of keys never refuses a fresh client (#171).
 */
export function createRateLimiter(
  limit: number,
  clock: Clock,
  options: RateLimiterOptions = {},
): RateLimiter {
  const windowSeconds = options.windowSeconds ?? 60;
  const maxKeys = options.maxKeys ?? RATE_LIMIT_MAX_KEYS;
  // NOTE: a Map iterates in insertion order; a window that reopens is deleted and set again, so
  // the first entry is always the oldest window.
  const windows = new Map<string, { start: number; count: number }>();
  const dropExpired = (now: number): void => {
    for (const [held, window] of windows) {
      if (now - window.start < windowSeconds) return;
      windows.delete(held);
    }
  };
  return {
    take(key) {
      const now = clock.now();
      dropExpired(now);
      const window = windows.get(key);
      if (window === undefined) {
        if (windows.size >= maxKeys) {
          const [oldest] = windows.keys();
          if (oldest !== undefined) windows.delete(oldest);
        }
        windows.set(key, { start: now, count: 1 });
        return { ok: true };
      }
      if (window.count >= limit) {
        return { ok: false, retryAfterSeconds: window.start + windowSeconds - now };
      }
      window.count += 1;
      return { ok: true };
    },
    giveBack(key) {
      const window = windows.get(key);
      if (window === undefined) return;
      // A window back at 0 holds no call, so it gives its slot in the key table back too.
      if (window.count <= 1) windows.delete(key);
      else window.count -= 1;
    },
  };
}

/** How many times the per-key limit one IPv6 /48 or IPv4 /24 may spend across its keys. */
export const WIDE_TIER_FACTOR = 4;

/** Counts requests per client address, optionally within a scope such as a CDR origin. */
export interface AddressLimiter {
  /**
   * Counts one request of the client at `address` within `scope` (default: none). A value that is
   * not an address (a cast around the brand) is refused, never counted under a narrower key.
   */
  take(address: ClientAddress, scope?: string): RateDecision;
  /** Uncounts one admitted request of `address` within `scope` that a later limit refused. */
  giveBack(address: ClientAddress, scope?: string): void;
}

/**
 * Creates a limiter of client addresses: `limit` per key ({@link rateLimitKey}, an IPv6 /64 or an
 * IPv4 address) and {@link WIDE_TIER_FACTOR} times that per IPv6 /48 or IPv4 /24, so one network
 * cannot open more than a few new windows a minute (#171). Each `scope` counts apart.
 */
export function createAddressLimiter(
  limit: number,
  clock: Clock,
  options: RateLimiterOptions = {},
): AddressLimiter {
  const narrow = createRateLimiter(limit, clock, options);
  const wide = createRateLimiter(limit * WIDE_TIER_FACTOR, clock, options);
  return {
    take(address, scope = "") {
      if (parseClientAddress(address) === undefined) {
        return { ok: false, retryAfterSeconds: options.windowSeconds ?? 60 };
      }
      // NOTE: no specification governs this: our own design (#171); the narrowest key first, and
      // a call is counted only where it is admitted, so one address over its own limit never
      // fills its network's tier.
      const key = `${scope} ${rateLimitKey(address)}`;
      const decision = narrow.take(key);
      if (!decision.ok) return decision;
      const prefix = wideRateLimitKey(address);
      if (prefix === undefined) return decision;
      const wider = wide.take(`${scope} ${prefix}`);
      if (!wider.ok) narrow.giveBack(key);
      return wider;
    },
    giveBack(address, scope = "") {
      narrow.giveBack(`${scope} ${rateLimitKey(address)}`);
      const prefix = wideRateLimitKey(address);
      if (prefix !== undefined) wide.giveBack(`${scope} ${prefix}`);
    },
  };
}

/** The fraction of a remote CDR origin's calls per minute one client may spend: 1/5 (#171, B1). */
export const PROXY_CLIENT_SHARE_DIVISOR = 5;

/**
 * Returns one client's calls per minute to one remote CDR origin: a fifth of the origin's limit, at
 * least 1, so even its /48 or /24 tier ({@link WIDE_TIER_FACTOR} times) stays under the origin's.
 */
export function proxyClientLimit(originLimit: number): number {
  return Math.max(1, Math.floor(originLimit / PROXY_CLIENT_SHARE_DIVISOR));
}
