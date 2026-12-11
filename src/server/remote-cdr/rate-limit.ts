// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Clock } from "../clock";
import { rateLimitKey, wideRateLimitKey } from "./client-address";

/** The answer of one {@link RateLimiter.take}: allowed, or refused with the seconds to wait. */
export type RateDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryAfterSeconds: number };

/** Counts requests per key in fixed one-minute windows. */
export interface RateLimiter {
  /** Counts one request of `key` and tells whether it is within the limit. */
  take(key: string): RateDecision;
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
  };
}

/** How many times the per-key limit one IPv6 /48 may spend across its /64 keys. */
export const WIDE_TIER_FACTOR = 4;

/**
 * Creates a limiter of client addresses: `limit` per key ({@link rateLimitKey}, an IPv6 /64) and
 * {@link WIDE_TIER_FACTOR} times that per IPv6 /48, so one /48 cannot open more than a few new /64
 * windows a minute (#171). `take` receives the client address, not a key.
 */
export function createAddressLimiter(
  limit: number,
  clock: Clock,
  options: RateLimiterOptions = {},
): RateLimiter {
  const narrow = createRateLimiter(limit, clock, options);
  const wide = createRateLimiter(limit * WIDE_TIER_FACTOR, clock, options);
  return {
    take(address) {
      const prefix = wideRateLimitKey(address);
      if (prefix !== undefined) {
        const decision = wide.take(prefix);
        if (!decision.ok) return decision;
      }
      return narrow.take(rateLimitKey(address));
    },
  };
}
