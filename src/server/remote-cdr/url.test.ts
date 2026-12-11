// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { hostOf, parseRemoteCdrUrl, REMOTE_CDR_URL_MAX_LENGTH, type UrlPolicy } from "./url";

const POLICY: UrlPolicy = {
  ownHosts: ["launch.example.org", "cdr.example.org"],
  allowHosts: undefined,
  allowedPorts: new Set([443]),
};

function refusal(input: string, policy: UrlPolicy = POLICY) {
  const parsed = parseRemoteCdrUrl(input, policy);
  if (parsed.ok) throw new Error(`expected ${input} to be refused`);
  return parsed.error;
}

describe("parseRemoteCdrUrl (docs/architecture.md 3.12, SSRF R2 to R7)", () => {
  it("returns the canonical ITS-REST root without a trailing slash", () => {
    const parsed = parseRemoteCdrUrl("https://CDR.Example.test/openehr/rest/v1/", POLICY);
    expect(parsed).toEqual({ ok: true, value: "https://cdr.example.test/openehr/rest/v1" });
    if (parsed.ok) expect(hostOf(parsed.value)).toBe("cdr.example.test");
  });

  it("keeps an allowed port other than 443", () => {
    const policy = { ...POLICY, allowedPorts: new Set([443, 8443]) };
    expect(parseRemoteCdrUrl("https://cdr.example.test:8443/v1", policy)).toEqual({
      ok: true,
      value: "https://cdr.example.test:8443/v1",
    });
  });

  it.each([
    [
      "over the length cap (R2)",
      `https://cdr.example.test/${"a".repeat(REMOTE_CDR_URL_MAX_LENGTH)}/v1`,
      "SSRF R2",
    ],
    ["not an absolute URL (R2)", "cdr.example.test/v1", "SSRF R2"],
    ["plain http (R3)", "http://cdr.example.test/v1", "SSRF R3"],
    ["a file URL (R3)", "file:///etc/v1", "SSRF R3"],
    ["a gopher URL (R3)", "gopher://cdr.example.test/v1", "SSRF R3"],
    ["a user and password (R4)", "https://user:pass@cdr.example.test/v1", "SSRF R4"],
    ["an empty user info (R4)", "https://@cdr.example.test/v1", "SSRF R4"],
    ["a user only (R4)", "https://user@cdr.example.test/v1", "SSRF R4"],
    ["a query (R4)", "https://cdr.example.test/v1?x=1", "SSRF R4"],
    ["an empty query (R4)", "https://cdr.example.test/v1?", "SSRF R4"],
    ["a fragment (R4)", "https://cdr.example.test/v1#top", "SSRF R4"],
    ["a trailing dot (R5)", "https://cdr.example.test./v1", "SSRF R5"],
    ["an IPv4 literal (R5)", "https://203.0.113.7/v1", "SSRF R5"],
    ["a decimal IPv4 form (R5)", "https://2130706433/v1", "SSRF R5"],
    ["a hex IPv4 form (R5)", "https://0x7f.1/v1", "SSRF R5"],
    ["an IPv6 literal (R5)", "https://[2001:db8::1]/v1", "SSRF R5"],
    ["an IPv4-mapped IPv6 literal (R5)", "https://[::ffff:127.0.0.1]/v1", "SSRF R5"],
    ["a single label (R5)", "https://cdr/v1", "SSRF R5"],
    ["localhost (R5)", "https://localhost/v1", "SSRF R5"],
    ["a .localhost name (RFC 6761 §6.3, R5)", "https://cdr.localhost/v1", "SSRF R5"],
    ["a .local name (RFC 6762, R5)", "https://cdr.local/v1", "SSRF R5"],
    ["a .home.arpa name (RFC 8375, R5)", "https://cdr.home.arpa/v1", "SSRF R5"],
    ["an .internal name (R5)", "https://metadata.google.internal/v1", "SSRF R5"],
    ["the launcher's own host (R5)", "https://launch.example.org/v1", "SSRF R5"],
    ["the configured CDR's host (R5)", "https://CDR.example.org/v1", "SSRF R5"],
    ["a port that is not allowed (R6)", "https://cdr.example.test:8443/v1", "SSRF R6"],
    ["port 80 over https (R6)", "https://cdr.example.test:80/v1", "SSRF R6"],
    ["a path that does not end in /v1 (R7)", "https://cdr.example.test/openehr/rest", "SSRF R7"],
    ["a path below /v1 (R7)", "https://cdr.example.test/v1/ehr", "SSRF R7"],
  ])("refuses %s", (_name, input, rule) => {
    const refused = refusal(input);
    expect(refused.rule).toBe(rule);
    expect(refused.description).toContain(`(${rule})`);
  });

  it("refuses a host outside REMOTE_CDR_ALLOW_HOSTS (R5)", () => {
    const policy = { ...POLICY, allowHosts: ["cdr.example.test"] };
    expect(parseRemoteCdrUrl("https://cdr.example.test/v1", policy).ok).toBe(true);
    expect(refusal("https://other.example.test/v1", policy)).toMatchObject({
      rule: "SSRF R5",
      description: expect.stringContaining("REMOTE_CDR_ALLOW_HOSTS"),
    });
  });

  it("never echoes a password it refuses (R4)", () => {
    expect(refusal("https://user:s3cret-value@cdr.example.test/v1").description).not.toContain(
      "s3cret-value",
    );
  });
});
