// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { isIP } from "node:net";
import { z } from "zod";

/** What the server knows of where a request came from. */
export interface RequestOrigin {
  /** The `X-Forwarded-For` header, or `undefined` when the request carries none. */
  readonly forwardedFor: string | undefined;
  /** The address of the socket's peer, or `undefined` when the runtime gives none. */
  readonly peer: string | undefined;
}

const clientAddressSchema = z
  .string()
  .transform((value) => value.split("%")[0] ?? value)
  .refine((value) => isIP(value) !== 0)
  .brand<"ClientAddress">();

/**
 * An IPv4 or IPv6 client address, made only by {@link parseClientAddress}, so a rate-limit key
 * such as `2001:db8::/64` can never stand in for one (#171).
 */
export type ClientAddress = z.output<typeof clientAddressSchema>;

/**
 * Parses a client address: an IPv4 or IPv6 address (an IPv6 zone id dropped), or `undefined` for
 * anything else, a prefix or a rate-limit key included.
 */
export function parseClientAddress(value: string): ClientAddress | undefined {
  const parsed = clientAddressSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The address a request counts under when the runtime names no usable peer: the unspecified
 * address, one key that every such request shares, so they never escape the limits (#171).
 */
export const UNKNOWN_CLIENT: ClientAddress = parseUnknownClient();

function parseUnknownClient(): ClientAddress {
  const unknown = parseClientAddress("0.0.0.0");
  if (unknown === undefined) throw new Error("0.0.0.0 is not an IPv4 address");
  return unknown;
}

/**
 * Returns the client address of a request (SSRF R15): the last `X-Forwarded-For` hop only when
 * `trustProxy` says a reverse proxy appends it, else the socket's peer; a value that is not an
 * address counts as {@link UNKNOWN_CLIENT}.
 *
 * No specification governs this: our own design (S2; #171); without a trusted proxy a client
 * could name any address in the header and so pick its own rate-limit key.
 */
export function clientAddressOf(origin: RequestOrigin, trustProxy: boolean): ClientAddress {
  if (trustProxy) {
    const last = origin.forwardedFor?.split(",").at(-1)?.trim();
    if (last !== undefined && last !== "") return parseClientAddress(last) ?? UNKNOWN_CLIENT;
  }
  return origin.peer === undefined
    ? UNKNOWN_CLIENT
    : (parseClientAddress(origin.peer) ?? UNKNOWN_CLIENT);
}

function expandIpv6(address: string): string[] | undefined {
  const bare = address.split("%")[0] ?? address;
  let text = bare;
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (tail !== null) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
    const hex = (high: number, low: number) => ((high << 8) | low).toString(16);
    text = `${bare.slice(0, tail.index)}${hex(a, b)}:${hex(c, d)}`;
  }
  const [head = "", rest] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = rest === undefined || rest === "" ? [] : rest.split(":");
  const fill = rest === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  const groups = [...left, ...fill, ...right];
  return groups.length === 8 ? groups.map((group) => group.padStart(4, "0")) : undefined;
}

/**
 * Returns the rate-limit key of a client address: an IPv4 address as it is, an IPv4-mapped IPv6
 * address as its IPv4 address, and any other IPv6 address as its /64 prefix.
 *
 * No specification governs this: our own design (S2); one host is commonly given a whole /64
 * (RFC 4291 §2.5.1 interface ids are 64 bits), so a per-address key lets it take 2^64 keys.
 */
export function rateLimitKey(address: string): string {
  if (isIP(address) !== 6) return address;
  const groups = expandIpv6(address);
  if (groups === undefined) return address;
  if (groups.slice(0, 5).every((group) => group === "0000") && groups[5] === "ffff") {
    const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16));
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * Returns the network key of a client address: its IPv6 /48 or its IPv4 /24 (an IPv4-mapped
 * address counts as IPv4), or `undefined` for a value that is not an address (#171).
 *
 * No specification governs this: our own design; a /48 is the common end-site assignment, which
 * holds 65,536 /64 keys, and a /24 the smallest block commonly routed.
 */
export function wideRateLimitKey(address: string): string | undefined {
  const narrow = rateLimitKey(address);
  if (isIP(narrow) === 4) return `${narrow.split(".").slice(0, 3).join(".")}.0/24`;
  if (isIP(address) !== 6) return undefined;
  const groups = expandIpv6(address);
  if (groups === undefined) return undefined;
  return `${groups.slice(0, 3).join(":")}::/48`;
}

/**
 * Returns the key that names one client network in the socket budget: {@link wideRateLimitKey},
 * or the value itself when it is not an address (#171, B2).
 */
export function clientNetworkKey(address: string): string {
  return wideRateLimitKey(address) ?? address;
}

/** What the server knows of a browser request beside its body. */
export interface BrowserRequestHeaders {
  /** The `Origin` header, or `undefined` when the browser sent none. */
  readonly origin: string | undefined;
  /** The `Sec-Fetch-Site` header, or `undefined` when the browser sent none. */
  readonly fetchSite: string | undefined;
}

/**
 * Tells whether a request comes from a page of the launcher itself: an `Origin` equal to the
 * launcher's, or, for a GET the browser sent without `Origin`, `Sec-Fetch-Site: same-origin`.
 *
 * Fetch Standard, "Origin header" and W3C Fetch Metadata, `Sec-Fetch-Site`: a browser sends
 * no `Origin` on a same-origin GET, so the fetch metadata header stands in for it.
 */
export function fromLauncherPage(headers: BrowserRequestHeaders, launcherOrigin: string): boolean {
  if (headers.origin !== undefined) return headers.origin === launcherOrigin;
  return headers.fetchSite === "same-origin";
}
