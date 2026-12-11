// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";

// NOTE: RFC 3986 §3.3: a segment is pchar = unreserved / pct-encoded / sub-delims / ":" / "@".
const PCHARS = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// NOTE: no specification governs this: our own design; `/` and `\` inside a segment and `;`
// (a path parameter to Tomcat and Spring, as in `..;`) could make the CDR see another path than the
// one checked, so a segment that decodes to one is refused (docs/architecture.md section 3.10).
const SEPARATORS = /[/\\;]/;
// NOTE: RFC 3986 §2.3 and §3.3: unreserved characters and the sub-delims other than `;`, `:` and
// `@` stay as they are; every other octet is percent-encoded in upper case (§2.1).
const KEEP = /[A-Za-z0-9\-._~!$&'()*+,=:@]/;

/**
 * Splits the path below the proxy base into decoded segments, refusing every form that could leave
 * the configured CDR base or reach another resource than the one checked.
 *
 * The remainder is empty or `/` for the API root. Otherwise every segment is non-empty, holds only
 * RFC 3986 `pchar`, is decoded once as UTF-8, and its value holds no control character, no `/`,
 * `\` or `;`, and is not `.` or `..` (RFC 3986 §5.2.4). The refusal says which segment broke which
 * rule.
 */
export function splitProxyPath(remainder: string): Result<readonly string[], string> {
  if (remainder === "" || remainder === "/") {
    return ok([]);
  }
  if (!remainder.startsWith("/")) {
    return err("the path does not continue below the proxy base");
  }
  const decoded: string[] = [];
  for (const [index, segment] of remainder.slice(1).split("/").entries()) {
    const at = `path segment ${index + 1}`;
    if (segment === "") {
      return err(`${at} is empty: the path holds // or ends in /`);
    }
    if (!PCHARS.test(segment)) {
      return err(`${at} holds a character RFC 3986 section 3.3 does not allow raw in a path`);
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
    if (SEPARATORS.test(value)) {
      return err(
        `${at} decodes to a slash, a backslash or a semicolon, which the CDR could read as another path`,
      );
    }
    if (value === "." || value === "..") {
      return err(`${at} is a dot segment, which could leave the CDR base`);
    }
    decoded.push(value);
  }
  return ok(decoded);
}

/**
 * Encodes one decoded segment in the canonical form the proxy forwards: every octet outside
 * RFC 3986 unreserved, the sub-delims but `;`, `:` and `@` is percent-encoded in upper case.
 */
export function encodeSegment(value: string): string {
  let out = "";
  for (const char of value) {
    out += KEEP.test(char)
      ? char
      : [...new TextEncoder().encode(char)]
          .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
          .join("");
  }
  return out;
}
