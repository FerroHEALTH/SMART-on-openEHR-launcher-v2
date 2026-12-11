// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The transport rules of the configured CDR that both the server and `pnpm configure` apply, so
// configure never writes a .env the server refuses. Node runs this file directly: every relative
// import names its extension.

import { X509Certificate } from "node:crypto";
import { Agent } from "node:https";
import { isIP } from "node:net";
import { getCACertificates } from "node:tls";
import { err, ok, type Result } from "../../lib/result.ts";

/** Tells whether a URL host is a loopback address: `127.0.0.0/8` or `[::1]` (RFC 6890). */
function isLoopbackAddress(host: string): boolean {
  if (host === "[::1]") return true;
  return isIP(host) === 4 && host.startsWith("127.");
}

/**
 * Returns why a base URL may not carry a Basic credential, or `undefined` when it may: an
 * `http:` URL may only when its host is a loopback address or a single-label name such as
 * `localhost` or a Compose service, so the password never crosses a network in cleartext.
 *
 * `variable` names the variable the URL came from in the message.
 */
export function plaintextBasicProblem(url: URL, variable: string): string | undefined {
  if (url.protocol !== "http:") return undefined;
  const host = url.hostname;
  // NOTE: RFC 7617 §4: Basic sends the password in cleartext and SHOULD NOT be used without
  // HTTPS; RFC 9700 §2.6 recommends end-to-end TLS. A loopback host or a single-label name
  // (a Compose service on the host's own network) never leaves the machine or that network:
  // no specification governs that exception, it is our own design (#150).
  const singleLabel = isIP(host) === 0 && !host.startsWith("[") && !host.includes(".");
  if (singleLabel || isLoopbackAddress(host)) return undefined;
  return `${variable} uses http with CDR_AUTH=basic, which sends the CDR password in cleartext to ${host}: use https, or a loopback host or a single-label service name (RFC 7617 section 4)`;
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
