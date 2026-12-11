// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { hostNameProblem, isPublicAddress } from "./public-address";

describe("isPublicAddress (IANA special-purpose registries, RFC 6890)", () => {
  it.each([
    ["0.0.0.0", "this network"],
    ["10.1.2.3", "private"],
    ["100.64.0.1", "shared address space"],
    ["127.0.0.1", "loopback"],
    ["169.254.169.254", "link-local, the cloud metadata address"],
    ["172.16.5.4", "private"],
    ["192.0.0.8", "IETF protocol assignments"],
    ["192.0.2.1", "documentation"],
    ["192.168.1.1", "private"],
    ["198.18.0.1", "benchmarking"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.9", "documentation"],
    ["224.0.0.1", "multicast"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "broadcast"],
    ["::", "unspecified"],
    ["::1", "loopback"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:10.0.0.1", "IPv4-mapped private"],
    ["64:ff9b::a00:1", "NAT64"],
    ["fc00::1", "unique local"],
    ["fd12:3456::1", "unique local"],
    ["fe80::1", "link-local"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "documentation"],
    ["2001::1", "Teredo"],
    ["2002:a00:1::1", "6to4"],
    ["not-an-address", "not an IP address"],
  ])("refuses %s (%s)", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    "93.184.215.14",
    "8.8.8.8",
    "::ffff:93.184.215.14",
    "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
  ])("accepts the public unicast address %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe("hostNameProblem (OWASP SSRF Prevention Cheat Sheet, Case 2)", () => {
  it.each([
    ["127.0.0.1", "is an IP address"],
    ["[::1]", "is an IP address"],
    ["intranet", "single-label"],
    ["localhost", "single-label"],
    ["app.localhost", "local name"],
    ["printer.local", "local name"],
    ["db.internal", "local name"],
    ["router.home.arpa", "local name"],
    ["1.0.0.127.in-addr.arpa", "local name"],
    ["launch.ferrohealth.eu", "the launcher itself"],
  ])("refuses %s as %s", (host, why) => {
    expect(hostNameProblem(host, ["launch.ferrohealth.eu"])).toContain(why);
  });

  it("accepts a public DNS name", () => {
    expect(hostNameProblem("app.example.test", ["launch.ferrohealth.eu"])).toBeUndefined();
  });
});
