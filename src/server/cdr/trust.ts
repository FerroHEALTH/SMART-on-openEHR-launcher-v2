// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The transport rules of the configured CDR that both the server and `pnpm configure` apply, so
// configure never writes a .env the server refuses. Node runs this file directly: every relative
// import names its extension.

import { X509Certificate } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { Agent as HttpAgent } from "node:http";
import { Agent } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { getCACertificates } from "node:tls";
import { err, ok, type Result } from "../../lib/result.ts";
import { AddressRefusedError } from "./transport.ts";

/** Tells whether a URL host is a loopback address: `127.0.0.0/8` or `[::1]` (RFC 6890). */
function isLoopbackAddress(host: string): boolean {
  if (host === "[::1]") return true;
  return isIP(host) === 4 && host.startsWith("127.");
}

/**
 * How Basic over `http:` may reach a host: `free` for a loopback literal or `localhost`,
 * `private-only` for another single-label name, which the launcher connects to only at a
 * loopback or private address ({@link privateOnlyAgent}).
 */
export type PlaintextReach = "free" | "private-only";

/**
 * Returns how an `http:` URL may carry a Basic credential, or why it may not: only a loopback
 * literal, `localhost` or a single-label name such as a Compose service qualifies.
 *
 * `variable` names the variable the URL came from in the message.
 */
export function plaintextBasicReach(url: URL, variable: string): Result<PlaintextReach, string> {
  if (url.protocol !== "http:") return ok("free");
  const host = url.hostname;
  // NOTE: RFC 7617 §4: Basic sends the password in cleartext; the loopback and single-label
  // exception is our own design (#150), and a single-label name may only resolve privately.
  if (host === "localhost" || isLoopbackAddress(host)) return ok("free");
  if (isIP(host) === 0 && !host.startsWith("[") && !host.includes(".")) return ok("private-only");
  return err(
    `${variable} uses http with CDR_AUTH=basic, which sends the CDR password in cleartext to ${host}: use https, or a loopback host or a single-label service name (RFC 7617 section 4)`,
  );
}

/** One address a host name resolves to. */
export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

/** Resolves a host name to every address it has; injected so tests need no DNS. */
export type Resolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

const systemResolver: Resolver = (hostname) => dnsLookup(hostname, { all: true });

const PRIVATE = new BlockList();
PRIVATE.addSubnet("127.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE.addAddress("::1", "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Tells whether an address is loopback (`127.0.0.0/8`, `::1`) or private (`10/8`,
 * `172.16/12`, `192.168/16`, `fc00::/7`; the RFC 6890 registries), an IPv4-mapped IPv6 address
 * judged as its IPv4 address.
 */
export function isPrivateAddress(address: string): boolean {
  const folded = MAPPED_IPV4.exec(address)?.[1] ?? address;
  const family = isIP(folded);
  if (family === 0) return false;
  return PRIVATE.check(folded, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Returns the DNS lookup of a single-label CDR host that carries Basic over `http:`: it resolves
 * the name and refuses it, before any byte is sent, when any address is neither loopback nor
 * private, so a search domain cannot carry the name to a public address.
 */
export function privateOnlyLookup(resolve: Resolver = systemResolver): LookupFunction {
  return (hostname, options, callback) => {
    const refuse = (why: string, cause?: unknown) =>
      callback(
        new AddressRefusedError(
          `the CDR host ${hostname} ${why}; with CDR_AUTH=basic over http the launcher reaches a single-label host only at a loopback or private address (RFC 7617 section 4)`,
          cause === undefined ? undefined : { cause },
        ),
        "",
        0,
      );
    resolve(hostname).then(
      (addresses) => {
        const first = addresses[0];
        if (first === undefined) return refuse("resolves to no address");
        if (addresses.some((entry) => !isPrivateAddress(entry.address))) {
          return refuse("resolves to an address outside the loopback and private ranges");
        }
        if (options.all === true) callback(null, [...addresses]);
        else callback(null, first.address, first.family);
      },
      (cause: unknown) => refuse("does not resolve", cause),
    );
  };
}

/** How the `pnpm configure` check reaches the CDR: the CA bundle it adds, or private addresses only. */
export interface CdrTrust {
  readonly ca: readonly string[] | undefined;
  readonly privateOnly: boolean;
}

/** Returns the agent that applies a {@link CdrTrust}, or `undefined` for Node's own agent. */
export function agentFor(trust: CdrTrust): HttpAgent | undefined {
  if (trust.ca !== undefined) return cdrTrustAgent(trust.ca);
  return trust.privateOnly ? privateOnlyAgent() : undefined;
}

/** Creates the agent of a single-label `http:` CDR with a Basic login: {@link privateOnlyLookup}. */
export function privateOnlyAgent(resolve?: Resolver): HttpAgent {
  return new HttpAgent({ keepAlive: true, lookup: privateOnlyLookup(resolve) });
}

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----\r?\n[\s\S]*?-----END \1-----/g;

/**
 * Parses the text of `CDR_CA_FILE`: one or more PEM certificates and nothing but certificates.
 *
 * Each block is parsed as an X.509 certificate, so a damaged file stops the server at start and
 * never turns into a TLS failure at the first request. `variable` and `path` name the file in
 * each message; no message quotes its content.
 */
export function parseCaBundle(
  text: string,
  variable: string,
  path: string,
): Result<readonly string[], string> {
  const blocks = [...text.matchAll(PEM_BLOCK)];
  const where = `${variable} names ${path}, which`;
  if (blocks.length === 0) return err(`${where} holds no PEM certificate`);
  const leftover = text.replace(PEM_BLOCK, "").trim();
  if (leftover !== "") {
    return err(`${where} holds text outside its PEM blocks; keep only CERTIFICATE blocks`);
  }
  const certificates: string[] = [];
  for (const [index, block] of blocks.entries()) {
    const [pem, label] = block;
    if (label !== "CERTIFICATE") {
      return err(`${where} holds a ${label} block; keep only CERTIFICATE blocks`);
    }
    try {
      new X509Certificate(pem);
    } catch {
      // NOTE: no specification governs this: our own design; the parser's message is dropped
      // because it may quote the bytes it read.
      return err(`${where} holds a certificate that does not parse (block ${index + 1})`);
    }
    certificates.push(pem);
  }
  return ok(certificates);
}

/**
 * Creates the agent of every connection to the configured CDR when `CDR_CA_FILE` is set: Node's
 * default trust store (its bundled roots and `NODE_EXTRA_CA_CERTS`) with the bundle added, the
 * host name checked, and kept-alive sockets as Node's own agent keeps them.
 */
export function cdrTrustAgent(bundle: readonly string[]): Agent {
  return new Agent({
    keepAlive: true,
    ca: [...getCACertificates("default"), ...bundle],
    rejectUnauthorized: true,
  });
}
