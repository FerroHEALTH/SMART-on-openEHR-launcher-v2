// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, ok, type Result } from "../../lib/result";
import { hostNameProblem } from "../outbound/public-address";

declare const remoteCdrUrlBrand: unique symbol;

/**
 * The canonical ITS-REST root of a CDR the developer named, ending in `/v1`, made only by
 * {@link parseRemoteCdrUrl}.
 */
export type RemoteCdrUrl = string & { readonly [remoteCdrUrlBrand]: "RemoteCdrUrl" };

/** The longest base URL the launcher takes, so a launch code stays within its budget. */
export const REMOTE_CDR_URL_MAX_LENGTH = 512;

/** The SSRF rules of docs/architecture.md section 3.12 that a URL can break before any lookup. */
export type UrlRule = "SSRF R2" | "SSRF R3" | "SSRF R4" | "SSRF R5" | "SSRF R6" | "SSRF R7";

/** A refused URL: the rule it breaks and a message that says what to fix. */
export interface UrlRefusal {
  readonly rule: UrlRule;
  readonly description: string;
}

/** What the URL rules compare a host and a port with. */
export interface UrlPolicy {
  /** The launcher's own host and the configured CDR's hosts, which are never remote CDRs. */
  readonly ownHosts: readonly string[];
  /** When set, the only hosts a developer may name. */
  readonly allowHosts: readonly string[] | undefined;
  readonly allowedPorts: ReadonlySet<number>;
}

function refuse(rule: UrlRule, description: string): Result<never, UrlRefusal> {
  return err({ rule, description: `${description} (${rule})` });
}

/**
 * Parses the base URL of a CDR the developer names under the SSRF rules R2 to R7: one parse with
 * the WHATWG URL parser, `https` only, no user info, query or fragment, a public DNS name of two
 * or more labels that is neither the launcher nor the configured CDR, an allowed port, and a path
 * that ends in `/v1`.
 *
 * Only the returned canonical form is used afterwards (OWASP ASVS 5.0 1.5.3).
 */
export function parseRemoteCdrUrl(
  input: string,
  policy: UrlPolicy,
): Result<RemoteCdrUrl, UrlRefusal> {
  if (input.length > REMOTE_CDR_URL_MAX_LENGTH) {
    return refuse("SSRF R2", `the CDR base URL is over ${REMOTE_CDR_URL_MAX_LENGTH} characters`);
  }
  if (!URL.canParse(input)) return refuse("SSRF R2", "the CDR base URL is not an absolute URL");
  const url = new URL(input);
  if (url.protocol !== "https:") {
    return refuse("SSRF R3", `the CDR base URL uses ${url.protocol.slice(0, -1)}; use https`);
  }
  // NOTE: OWASP ASVS 5.0 14.2.1: no credential in a URL; WHATWG drops an empty user info
  // ("https://@host"), so the raw authority is read too.
  if (url.username !== "" || url.password !== "" || /^[^:]*:[\\/]*[^\\/?#]*@/.test(input)) {
    return refuse(
      "SSRF R4",
      "the CDR base URL carries a user name or password; enter the credential in its own fields",
    );
  }
  // NOTE: WHATWG URL keeps an empty `?` or `#` in href while search and hash read empty.
  if (url.href.includes("?") || url.href.includes("#")) {
    return refuse("SSRF R4", "the CDR base URL carries a query or a fragment; remove it");
  }
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".")) {
    return refuse("SSRF R5", `the host ${host} ends in a dot; name it without the trailing dot`);
  }
  const hostProblem = hostNameProblem(host, []);
  if (hostProblem !== undefined) return refuse("SSRF R5", hostProblem);
  if (policy.ownHosts.includes(host)) {
    return refuse(
      "SSRF R5",
      `the host ${host} is the launcher or its configured CDR; leave the CDR fields empty to use the configured CDR`,
    );
  }
  if (policy.allowHosts !== undefined && !policy.allowHosts.includes(host)) {
    return refuse(
      "SSRF R5",
      `the host ${host} is not one this launcher allows (REMOTE_CDR_ALLOW_HOSTS)`,
    );
  }
  const port = url.port === "" ? 443 : Number(url.port);
  if (!policy.allowedPorts.has(port)) {
    const allowed = [...policy.allowedPorts].sort((a, b) => a - b).join(", ");
    return refuse(
      "SSRF R6",
      `the port ${port} is not allowed; this launcher reaches port ${allowed}`,
    );
  }
  const href = url.href.replace(/\/$/, "");
  // NOTE: ITS-REST 1.1.0 `system.openapi.yaml`, servers: the API root is `{baseUrl}/v1`.
  if (!href.endsWith("/v1")) {
    return refuse("SSRF R7", "the CDR base URL must be the ITS-REST root, ending in /v1");
  }
  return ok(href as RemoteCdrUrl);
}

/** Tells a host name from a canonical URL, for messages and logs (SSRF R16). */
export function hostOf(url: RemoteCdrUrl): string {
  return new URL(url).host;
}
