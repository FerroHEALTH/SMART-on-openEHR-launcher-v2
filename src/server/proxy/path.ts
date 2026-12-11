// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";

/** The path below the proxy base: the segments as sent, to forward, and decoded, to check. */
export interface ProxyPath {
  readonly raw: readonly string[];
  readonly decoded: readonly string[];
}

// NOTE: RFC 3986 §3.3: a segment is pchar = unreserved / pct-encoded / sub-delims / ":" / "@".
const PCHARS = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Splits the path below the proxy base into segments, refusing every form that could leave the
 * configured CDR base on the CDR or on the way there.
 *
 * The remainder is empty or `/` for the API root. Otherwise every segment is non-empty, holds only
 * RFC 3986 `pchar`, decodes as UTF-8 without control characters, and neither it nor any part of it
 * between decoded `/` or `\` is `.` or `..` (RFC 3986 §5.2.4), so an encoded `%2e%2e` or `..%2F`
 * never reaches the CDR. The refusal says which segment broke which rule.
 */
export function splitProxyPath(remainder: string): Result<ProxyPath, string> {
  if (remainder === "" || remainder === "/") {
    return ok({ raw: [], decoded: [] });
  }
  if (!remainder.startsWith("/")) {
    return err("the path does not continue below the proxy base");
  }
  const raw = remainder.slice(1).split("/");
  const decoded: string[] = [];
  for (const [index, segment] of raw.entries()) {
    const at = `path segment ${index + 1}`;
    if (segment === "") {
      return err(`${at} is empty: the path holds // or ends in /`);
    }
    if (!PCHARS.test(segment)) {
      return err(`${at} holds a character RFC 3986 §3.3 does not allow raw in a path`);
    }
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return err(`${at} is not percent-encoded UTF-8`);
    }
    if (CONTROL.test(value)) {
      return err(`${at} decodes to a control character`);
    }
    if (value.split(/[/\\]/).some((part) => part === "." || part === "..")) {
      return err(`${at} decodes to a dot segment, which could leave the CDR base`);
    }
    decoded.push(value);
  }
  return ok({ raw, decoded });
}
