// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { LOOPBACK_HOSTS } from "../../lib/loopback";
import { err, ok, type Result } from "../../lib/result";
import { hostNameProblem, isPublicAddress } from "./public-address";

/** One address a host name resolves to. */
export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

/** Resolves a host name to every address it has, as the socket would. */
export type Resolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

/** The resolver of the operating system, every address in its own order. */
export const systemResolver: Resolver = (hostname) =>
  dnsLookup(hostname, { all: true, order: "verbatim" });

/** What an outbound GET to a URL a developer named may do. */
export interface OutboundPolicy {
  readonly timeoutMs: number;
  readonly maxBytes: number;
  /** Host names of the launcher itself, which are never fetched. */
  readonly ownHosts: readonly string[];
  /**
   * Lets a test reach `http` on a loopback address; the server always runs with `false`.
   */
  readonly allowLoopbackHttp: boolean;
}

/**
 * Why an outbound GET was refused or failed, named for the developer.
 *
 * - `url`: the URL breaks a rule before any lookup (scheme, credentials, port, host name).
 * - `address`: the name resolves to an address that is not public unicast, or to none.
 * - `redirect`: the answer is a 3xx, which is never followed.
 * - `too-large`: the body is over the size cap.
 * - `timeout`: the answer did not complete in time.
 * - `network`: the connection or TLS failed.
 */
export type OutboundFailure = {
  readonly kind: "url" | "address" | "redirect" | "too-large" | "timeout" | "network";
  readonly description: string;
};

/** The answer to an outbound GET: its status, the headers the caller reads and the body. */
export interface OutboundResponse {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly cacheControl: string | undefined;
  readonly body: Uint8Array;
}

class AddressRefused extends Error {}

function urlProblem(url: URL, policy: OutboundPolicy): string | undefined {
  const loopbackHttp =
    policy.allowLoopbackHttp && url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (loopbackHttp) return undefined;
  if (url.protocol !== "https:") return `the URL uses ${url.protocol.slice(0, -1)}; use https`;
  if (url.username !== "" || url.password !== "") {
    return "the URL carries user info; a public key set needs no credential";
  }
  if (url.hash !== "") return "the URL carries a fragment";
  // NOTE: OWASP ASVS 5.0 1.3.6 (an allowlist of ports): only the default https port is reached.
  if (url.port !== "") return `the URL names port ${url.port}; use the default https port 443`;
  return hostNameProblem(url.hostname, policy.ownHosts);
}

function guardedLookup(resolve: Resolver): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        const refused = addresses.find((entry) => !isPublicAddress(entry.address));
        const first = addresses[0];
        if (first === undefined || refused !== undefined) {
          const why =
            refused === undefined ? "to no address" : "to an address that is not public unicast";
          callback(new AddressRefused(`the host ${hostname} resolves ${why}`), "", 0);
          return;
        }
        if (options.all === true) callback(null, [...addresses]);
        else callback(null, first.address, first.family);
      },
      (cause: unknown) => {
        callback(new AddressRefused(`the host ${hostname} does not resolve`, { cause }), "", 0);
      },
    );
  };
}

function header(response: IncomingMessage, name: string): string | undefined {
  const value = response.headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
}

/**
 * Sends one GET to a URL a developer named, under the SSRF rules: `https` on port 443 to a
 * public DNS name, every resolved address public unicast and checked inside the socket's own
 * lookup, no redirect followed, a deadline and a size cap.
 *
 * TLS certificates are checked against the host name by Node's defaults.
 */
export function guardedGet(
  target: string,
  accept: string,
  policy: OutboundPolicy,
  resolve: Resolver,
): Promise<Result<OutboundResponse, OutboundFailure>> {
  if (!URL.canParse(target)) {
    return Promise.resolve(err({ kind: "url", description: "the URL is not an absolute URL" }));
  }
  const url = new URL(target);
  const problem = urlProblem(url, policy);
  if (problem !== undefined) return Promise.resolve(err({ kind: "url", description: problem }));
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  // NOTE: OWASP SSRF Prevention Cheat Sheet (DNS rebinding): the check runs in the socket's own
  // lookup, so the address checked is the address connected.
  const lookup = url.protocol === "https:" ? guardedLookup(resolve) : undefined;

  return new Promise((settle) => {
    let done = false;
    const finish = (outcome: Result<OutboundResponse, OutboundFailure>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      request.destroy();
      settle(outcome);
    };
    const request = send(url, {
      method: "GET",
      headers: { Accept: accept },
      agent: false,
      ...(lookup === undefined ? {} : { lookup }),
    });
    const timer = setTimeout(() => {
      finish(
        err({ kind: "timeout", description: `no complete answer within ${policy.timeoutMs} ms` }),
      );
    }, policy.timeoutMs);
    request.on("error", (cause) => {
      finish(
        err(
          cause instanceof AddressRefused
            ? { kind: "address", description: cause.message }
            : { kind: "network", description: "the connection failed" },
        ),
      );
    });
    request.on("response", (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        finish(
          err({
            kind: "redirect",
            description: `the answer is a ${status} redirect, which is not followed`,
          }),
        );
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > policy.maxBytes) {
          finish(
            err({
              kind: "too-large",
              description: `the answer is over the limit of ${policy.maxBytes} octets`,
            }),
          );
          return;
        }
        chunks.push(chunk);
      });
      response.on("error", () => {
        finish(err({ kind: "network", description: "the answer was cut off" }));
      });
      response.on("end", () => {
        finish(
          ok({
            status,
            contentType: header(response, "content-type"),
            cacheControl: header(response, "cache-control"),
            body: new Uint8Array(Buffer.concat(chunks)),
          }),
        );
      });
    });
    request.end();
  });
}
