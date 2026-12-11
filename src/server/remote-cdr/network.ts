// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { Agent } from "node:https";
import { type BlockList, isIP, type LookupFunction } from "node:net";
import { rootCertificates } from "node:tls";
import { AddressRefusedError } from "../cdr/transport";
import type { Resolver } from "../outbound/guarded-get";
import { systemResolver } from "../outbound/guarded-get";
import { isPublicAddress } from "../outbound/public-address";

/** The most connections the launcher holds open to one remote CDR origin (SSRF R15). */
export const MAX_CONNECTIONS_PER_ORIGIN = 8;

/** The most connections the launcher holds to all remote CDRs at once (SSRF R15, S3). */
export const MAX_CONNECTIONS_TOTAL = 64;

/** The time limits of every remote CDR exchange (SSRF R12), in milliseconds. */
export const REMOTE_LIMITS = {
  connectTimeoutMs: 2_000,
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
} as const;

/** The most octets the compatibility check and the pickers read of one answer (SSRF R13). */
export const CHECK_MAX_BYTES = 1_048_576;

/**
 * How the launcher reaches a remote CDR: the resolver, the address rule and the trust anchors.
 *
 * The server uses {@link publicNetwork}; a test hands in its own resolver and trust anchors.
 */
export interface RemoteNetwork {
  readonly resolve: Resolver;
  readonly addressAllowed: (address: string) => boolean;
  /** The certificates a remote CDR's chain must end in, as PEM. */
  readonly ca: readonly string[];
}

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Tells whether a remote CDR connection may reach an address: public unicast (RFC 6890; RFC 4291
 * §2.4) and outside `REMOTE_CDR_DENY_CIDRS`, an IPv4-mapped IPv6 address judged as its IPv4
 * address (RFC 4291 §2.5.5.2).
 */
export function remoteAddressAllowed(address: string, deny: BlockList): boolean {
  const folded = MAPPED_IPV4.exec(address)?.[1] ?? address;
  const family = isIP(folded);
  if (family === 0 || !isPublicAddress(folded)) return false;
  return !deny.check(folded, family === 4 ? "ipv4" : "ipv6");
}

/** The network of the running server: the system resolver and the public trust anchors. */
export function publicNetwork(deny: BlockList): RemoteNetwork {
  return {
    resolve: systemResolver,
    addressAllowed: (address) => remoteAddressAllowed(address, deny),
    // NOTE: OWASP ASVS 5.0 12.3.2 (SSRF R10): Node's bundled roots only, so NODE_EXTRA_CA_CERTS
    // and the configured CDR's private CA never vouch for a remote CDR.
    ca: rootCertificates,
  };
}

/**
 * Returns the DNS lookup of every remote CDR socket: it resolves the name, refuses it when any
 * address is not allowed (SSRF R8), and hands the socket the addresses it checked, so the
 * address checked is the address connected on every new connection (SSRF R9).
 */
export function remoteLookup(network: RemoteNetwork): LookupFunction {
  return (hostname, options, callback) => {
    const refuse = (why: string, cause?: unknown) =>
      callback(
        new AddressRefusedError(
          `the CDR host ${hostname} ${why}; the launcher reaches public unicast addresses only (SSRF R8)`,
          cause === undefined ? undefined : { cause },
        ),
        "",
        0,
      );
    network.resolve(hostname).then(
      (addresses) => {
        const first = addresses[0];
        if (first === undefined) return refuse("resolves to no address");
        if (addresses.some((entry) => !network.addressAllowed(entry.address))) {
          return refuse("resolves to an address the launcher does not reach");
        }
        if (options.all === true) callback(null, [...addresses]);
        else callback(null, first.address, first.family);
      },
      (cause: unknown) => refuse("does not resolve", cause),
    );
  };
}

/**
 * Creates the agent of every remote CDR connection: the guarded lookup, the given trust anchors
 * with the host name checked (SSRF R10), no kept-alive sockets, and at most
 * {@link MAX_CONNECTIONS_PER_ORIGIN} connections per origin and `maxTotal` in all (SSRF R15).
 */
export function createRemoteAgent(
  network: RemoteNetwork,
  maxTotal: number = MAX_CONNECTIONS_TOTAL,
): Agent {
  return new Agent({
    keepAlive: false,
    maxSockets: Math.min(MAX_CONNECTIONS_PER_ORIGIN, maxTotal),
    maxTotalSockets: maxTotal,
    lookup: remoteLookup(network),
    ca: [...network.ca],
    rejectUnauthorized: true,
  });
}
