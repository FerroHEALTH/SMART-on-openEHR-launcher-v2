// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  clientAddressOf,
  clientNetworkKey,
  fromLauncherPage,
  parseClientAddress,
  rateLimitKey,
  UNKNOWN_CLIENT,
  wideRateLimitKey,
} from "./client-address";

describe("clientAddressOf (SSRF R15, S2)", () => {
  const spoofed = { forwardedFor: "198.51.100.7, 203.0.113.9", peer: "192.0.2.1" };

  it("ignores X-Forwarded-For without the trust-proxy setting", () => {
    expect(clientAddressOf(spoofed, false)).toBe("192.0.2.1");
  });

  it("takes the last hop the trusted reverse proxy appended", () => {
    expect(clientAddressOf(spoofed, true)).toBe("203.0.113.9");
  });

  it("falls back to the peer when the trusted proxy sent no header", () => {
    expect(clientAddressOf({ forwardedFor: undefined, peer: "192.0.2.1" }, true)).toBe("192.0.2.1");
    expect(clientAddressOf({ forwardedFor: " , ", peer: "192.0.2.1" }, true)).toBe("192.0.2.1");
  });

  it("names an unknown peer, or a value that is not an address, as one shared address (#171)", () => {
    expect(clientAddressOf({ forwardedFor: undefined, peer: undefined }, false)).toBe(
      UNKNOWN_CLIENT,
    );
    expect(clientAddressOf({ forwardedFor: undefined, peer: "x::/64" }, false)).toBe(
      UNKNOWN_CLIENT,
    );
    expect(clientAddressOf({ forwardedFor: "2001:db8::/64", peer: "192.0.2.1" }, true)).toBe(
      UNKNOWN_CLIENT,
    );
    expect(UNKNOWN_CLIENT).toBe("0.0.0.0");
  });
});

describe("parseClientAddress (#171)", () => {
  it("makes a ClientAddress of an IPv4 or IPv6 address, dropping a zone id", () => {
    expect(parseClientAddress("203.0.113.9")).toBe("203.0.113.9");
    expect(parseClientAddress("2001:db8::1")).toBe("2001:db8::1");
    expect(parseClientAddress("fe80::1%eth0")).toBe("fe80::1");
  });

  it.each(["2001:db8:1:1::/64", "2001:0db8:0001::/48", "203.0.113.0/24", "x::/64", "unknown", ""])(
    "refuses %j, which is not an address",
    (value) => {
      expect(parseClientAddress(value)).toBeUndefined();
    },
  );
});

describe("rateLimitKey (S2)", () => {
  it("keys an IPv4 address as it is", () => {
    expect(rateLimitKey("203.0.113.9")).toBe("203.0.113.9");
  });

  it("keys every address of one IPv6 /64 the same", () => {
    const key = rateLimitKey("2001:db8:1:2::1");
    expect(key).toBe("2001:0db8:0001:0002::/64");
    expect(rateLimitKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(key);
    expect(rateLimitKey("2001:db8:1:2:0:0:0:1%eth0")).toBe(key);
    expect(rateLimitKey("2001:db8:1:3::1")).not.toBe(key);
  });

  it("keys an IPv4-mapped IPv6 address as its IPv4 address", () => {
    expect(rateLimitKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKey("::ffff:cb00:7109")).toBe("203.0.113.9");
  });

  it("expands an embedded IPv4 tail and a leading ::", () => {
    expect(rateLimitKey("::1")).toBe("0000:0000:0000:0000::/64");
    expect(rateLimitKey("64:ff9b::192.0.2.1")).toBe("0064:ff9b:0000:0000::/64");
  });

  it("keys a value that is not an address as it is", () => {
    expect(rateLimitKey("unknown")).toBe("unknown");
  });
});

describe("wideRateLimitKey (#171)", () => {
  it("keys every /64 of one IPv6 /48 the same", () => {
    expect(wideRateLimitKey("2001:db8:1:2::1")).toBe("2001:0db8:0001::/48");
    expect(wideRateLimitKey("2001:db8:1:ffff::9")).toBe("2001:0db8:0001::/48");
    expect(wideRateLimitKey("2001:db8:2::1")).not.toBe(wideRateLimitKey("2001:db8:1::1"));
  });

  it("keys IPv4 and IPv4-mapped addresses by their /24, and has none for a non-address (S1)", () => {
    expect(wideRateLimitKey("203.0.113.9")).toBe("203.0.113.0/24");
    expect(wideRateLimitKey("203.0.113.250")).toBe("203.0.113.0/24");
    expect(wideRateLimitKey("::ffff:203.0.113.9")).toBe("203.0.113.0/24");
    expect(wideRateLimitKey("203.0.114.9")).not.toBe("203.0.113.0/24");
    expect(wideRateLimitKey("unknown")).toBeUndefined();
    expect(clientNetworkKey("unknown")).toBe("unknown");
    expect(clientNetworkKey("2001:db8:1:2::1")).toBe("2001:0db8:0001::/48");
  });
});

describe("fromLauncherPage (OWASP ASVS 5.0 3.5.1)", () => {
  const launcher = "https://launch.example.org";

  it.each([
    [{ origin: launcher, fetchSite: "same-origin" }, true],
    [{ origin: launcher, fetchSite: undefined }, true],
    [{ origin: undefined, fetchSite: "same-origin" }, true],
    [{ origin: "https://evil.example.org", fetchSite: "same-origin" }, false],
    [{ origin: "null", fetchSite: undefined }, false],
    [{ origin: undefined, fetchSite: "same-site" }, false],
    [{ origin: undefined, fetchSite: "cross-site" }, false],
    [{ origin: undefined, fetchSite: "none" }, false],
    [{ origin: undefined, fetchSite: undefined }, false],
  ])("judges %o as %s", (headers, expected) => {
    expect(fromLauncherPage(headers, launcher)).toBe(expected);
  });
});
