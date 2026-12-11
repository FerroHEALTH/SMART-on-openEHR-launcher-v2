// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { Agent } from "node:https";
import { type BlockList, isIP, type LookupFunction } from "node:net";
import { rootCertificates } from "node:tls";
import { getDomain } from "tldts";
import { AddressRefusedError } from "../cdr/transport";
import type { Resolver } from "../outbound/guarded-get";
import { systemResolver } from "../outbound/guarded-get";
import { isPublicAddress } from "../outbound/public-address";
import { type ClientAddress, clientNetworkKey } from "./client-address";

/** The most connections the launcher holds open to one remote CDR origin (SSRF R15). */
export const MAX_CONNECTIONS_PER_ORIGIN = 8;

/** The most connections the launcher holds to all remote CDRs at once (SSRF R15, S3). */
export const MAX_CONNECTIONS_TOTAL = 64;

/** The most remote CDR connections one client holds at once: its share of the total (#171). */
export const MAX_CONNECTIONS_PER_CLIENT = 8;

/** The most remote CDR connections to the hosts of one registrable domain at once (#171). */
export const MAX_CONNECTIONS_PER_DOMAIN = 16;

/** Admits one exchange: a function that releases its place, or why it is refused. */
export type Admission = (() => void) | { readonly refused: string };

/** Shares the remote CDR connections between clients and registrable domains (#171). */
export interface SocketBudget {
  /**
   * Takes a place for one exchange of the client at `clientAddress` with `host`, or says which
   * share is full. The client counts by its /48 or /24 ({@link clientNetworkKey}).
   */
  admit(clientAddress: ClientAddress, host: string): Admission;
}

/**
 * Returns the registrable domain of a host name (the Public Suffix List, through `tldts`), or the
 * host itself for an IP address or a name under no known suffix.
 */
export function registrableDomain(host: string): string {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (isIP(name.replace(/^\[|\]$/g, "")) !== 0) return IP_LITERAL_DOMAIN;
  return getDomain(name, { allowPrivateDomains: true }) ?? name;
}

/** The one domain key every IP-literal host counts under (#171, B2). */
export const IP_LITERAL_DOMAIN = "IP-literal hosts";

/**
 * Creates the budget of remote CDR connections: at most `perClient` per client network (an IPv6
 * /48 or an IPv4 /24) and `perDomain` per registrable domain, every IP-literal host under one key.
 * The client share is the bound; the domain cap is a second one, since a private suffix such as a
 * dynamic-DNS service gives each name its own domain (OWASP ASVS 5.0 2.4.1; #171).
 *
 * No specification governs the shares: our own design. Counts live only while an exchange is
 * open, so the maps hold at most as many keys as open exchanges.
 */
export function createSocketBudget(
  perClient: number = MAX_CONNECTIONS_PER_CLIENT,
  perDomain: number = MAX_CONNECTIONS_PER_DOMAIN,
): SocketBudget {
  const clients = new Map<string, number>();
  const domains = new Map<string, number>();
  const change = (counts: Map<string, number>, key: string, by: number) => {
    const next = (counts.get(key) ?? 0) + by;
    if (next <= 0) counts.delete(key);
    else counts.set(key, next);
  };
  return {
    admit(clientAddress, host) {
      const client = clientNetworkKey(clientAddress);
      const domain = registrableDomain(host);
      if ((clients.get(client) ?? 0) >= perClient) {
        return {
          refused: `this client network holds ${perClient} connections to CDRs developers named, its share; try again when one ends`,
        };
      }
      if ((domains.get(domain) ?? 0) >= perDomain) {
        return {
          refused: `the launcher holds ${perDomain} connections to CDRs under ${domain}, the most for one domain; try again shortly`,
        };
      }
      change(clients, client, 1);
      change(domains, domain, 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        change(clients, client, -1);
        change(domains, domain, -1);
      };
    },
  };
}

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
