// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { parseStrictJson } from "../../lib/json/strict-parse";
import { err, ok, type Result } from "../../lib/result";
import type { Clock, NumericDate } from "../clock";
import { toNumericDate } from "../clock";
import { guardedGet, type OutboundPolicy, type Resolver } from "../outbound/guarded-get";

/**
 * A JWK Set as read from a client's JWKS URL: each key keeps every member, and only `kty` is
 * known to be a string. Keys of a `kty` the launcher does not use are ignored (RFC 7517 §5).
 */
export const fetchedJwkSetSchema = z.looseObject({
  keys: z.array(z.looseObject({ kty: z.string() })),
});

/** A JWK Set read from a client's JWKS URL. */
export type FetchedJwkSet = z.output<typeof fetchedJwkSetSchema>;

/** Reads a client's JWK Set from its JWKS URL; the error is a description for the developer. */
export interface JwksSource {
  get(url: string): Promise<Result<FetchedJwkSet, string>>;
}

/** The longest a fetched key set is cached, whatever the client's `Cache-Control` says. */
export const JWKS_CACHE_MAX_SECONDS = 300;

/** The most key sets the cache holds; the oldest goes first. */
export const JWKS_CACHE_ENTRIES = 32;

/** The outbound limits of a JWKS fetch; no specification governs them: our own design. */
export const JWKS_POLICY = {
  timeoutMs: 5000,
  maxBytes: 65_536,
  allowLoopbackHttp: false,
} as const;

// NOTE: RFC 7517 §8.5.1 registers application/jwk-set+json; SMART App Launch 2.2,
// client-confidential-asymmetric, has the server ask with `Accept: application/json`.
const JWKS_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "application/jwk-set+json",
]);

/**
 * Returns how many seconds a `Cache-Control` value lets the launcher keep an answer: its
 * `max-age`, capped, or 0 with `no-store`, `no-cache` or no `max-age`.
 */
export function cacheSeconds(cacheControl: string | undefined): number {
  if (cacheControl === undefined) return 0;
  const directives = cacheControl.split(",").map((part) => part.trim().toLowerCase());
  if (directives.some((d) => d === "no-store" || d === "no-cache")) return 0;
  const maxAge = directives.find((d) => d.startsWith("max-age="))?.slice("max-age=".length);
  if (maxAge === undefined || !/^\d+$/.test(maxAge)) return 0;
  return Math.min(Number(maxAge), JWKS_CACHE_MAX_SECONDS);
}

/** What {@link createJwksSource} needs. */
export interface JwksSourceOptions {
  readonly policy: OutboundPolicy;
  readonly resolve: Resolver;
  readonly clock: Clock;
}

/**
 * Creates a {@link JwksSource} that fetches under the SSRF rules of {@link guardedGet} and caches
 * each set no longer than the client's `Cache-Control` allows.
 */
export function createJwksSource(options: JwksSourceOptions): JwksSource {
  const cache = new Map<string, { readonly set: FetchedJwkSet; readonly until: NumericDate }>();
  return {
    async get(url) {
      const now = options.clock.now();
      const cached = cache.get(url);
      if (cached !== undefined && cached.until > now) return ok(cached.set);
      cache.delete(url);
      const answer = await guardedGet(url, "application/json", options.policy, options.resolve);
      if (!answer.ok) return err(`the JWKS URL ${url} is refused: ${answer.error.description}`);
      const { status, contentType, cacheControl, body } = answer.value;
      if (status !== 200) return err(`the JWKS URL ${url} answered ${status}, not 200`);
      const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
      if (mediaType === undefined || !JWKS_MEDIA_TYPES.has(mediaType)) {
        return err(
          `the JWKS URL ${url} answered with Content-Type ${contentType ?? "(none)"}; serve application/json or application/jwk-set+json`,
        );
      }
      const json = parseStrictJson(new TextDecoder().decode(body));
      if (!json.ok) return err(`the JWKS URL ${url} answered ${json.error.description}`);
      const set = fetchedJwkSetSchema.safeParse(json.value);
      if (!set.success) {
        return err(
          `the JWKS URL ${url} answered no JWK Set with a keys array (RFC 7517 section 5)`,
        );
      }
      const seconds = cacheSeconds(cacheControl);
      if (seconds > 0) {
        // NOTE: SMART App Launch 2.2, client-confidential-asymmetric: the server "SHALL NOT cache
        // a JWKS for longer than the client's cache-control header indicates".
        if (cache.size >= JWKS_CACHE_ENTRIES) {
          const oldest = cache.keys().next();
          if (oldest.done !== true) cache.delete(oldest.value);
        }
        cache.set(url, { set: set.data, until: toNumericDate(now + seconds) });
      }
      return ok(set.data);
    },
  };
}
