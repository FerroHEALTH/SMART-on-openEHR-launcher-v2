// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { BlockList, isIP } from "node:net";

// NOTE: the IANA IPv4 and IPv6 Special-Purpose Address Registries (RFC 6890) plus multicast;
// OWASP SSRF Prevention Cheat Sheet, "Case 2": only public unicast addresses are reached.
const IPV4_DENIED: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

// Inside 2000::/3, the global unicast block: NAT64, Teredo and the other IETF assignments,
// documentation, and 6to4, each of which can reach an IPv4 or private address.
const IPV6_DENIED: readonly (readonly [string, number])[] = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
];

const ipv4Denied = new BlockList();
for (const [network, prefix] of IPV4_DENIED) ipv4Denied.addSubnet(network, prefix, "ipv4");
const ipv6Denied = new BlockList();
for (const [network, prefix] of IPV6_DENIED) ipv6Denied.addSubnet(network, prefix, "ipv6");
const ipv6GlobalUnicast = new BlockList();
ipv6GlobalUnicast.addSubnet("2000::", 3, "ipv6");

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Tells whether an IP address is public unicast: not loopback, private, link-local, shared,
 * multicast, reserved, documentation, a cloud metadata address or a transition prefix.
 *
 * An IPv4-mapped IPv6 address is judged as the IPv4 address it carries; any other IPv6 address
 * must sit in 2000::/3 (RFC 4291 §2.4).
 */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !ipv4Denied.check(address, "ipv4");
    case 6: {
      const mapped = MAPPED_IPV4.exec(address)?.[1];
      if (mapped !== undefined) return isPublicAddress(mapped);
      return ipv6GlobalUnicast.check(address, "ipv6") && !ipv6Denied.check(address, "ipv6");
    }
    default:
      return false;
  }
}

// NOTE: RFC 6761 §6.3, RFC 6762, RFC 8375 and ICANN's `.internal`: names that resolve inside a
// network, never to a client's public JWKS host.
const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".arpa"] as const;

/**
 * Returns why an outbound host name is refused before any lookup, or `undefined` when it may be
 * resolved: it must be a DNS name of at least two labels, not an IP literal, not a local name and
 * not one of `ownHosts`.
 */
export function hostNameProblem(hostname: string, ownHosts: readonly string[]): string | undefined {
  const host = hostname.toLowerCase();
  if (isIP(host) !== 0 || host.startsWith("[")) {
    return `the host ${host} is an IP address; name a DNS host`;
  }
  if (!host.includes(".")) return `the host ${host} is a single-label name; name a public DNS host`;
  if (host === "localhost" || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return `the host ${host} is a local name; name a public DNS host`;
  }
  if (ownHosts.includes(host)) return `the host ${host} is the launcher itself`;
  return undefined;
}
