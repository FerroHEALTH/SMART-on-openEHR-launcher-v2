// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { BlockList } from "node:net";
import { describe, expect, it } from "vitest";
import { AddressRefusedError } from "../cdr/transport";
import {
  createRemoteAgent,
  MAX_CONNECTIONS_PER_ORIGIN,
  type RemoteNetwork,
  remoteAddressAllowed,
  remoteLookup,
} from "./network";

const NO_DENY = new BlockList();

describe("remoteAddressAllowed (SSRF R8; RFC 6890; RFC 4291 §2.4)", () => {
  it.each([
    ["public IPv4", "1.1.1.1"],
    ["public IPv6", "2606:4700:4700::1111"],
  ])("allows %s", (_name, address) => {
    expect(remoteAddressAllowed(address, NO_DENY)).toBe(true);
  });

  it.each([
    ["private 10/8 (RFC 6890)", "10.0.0.1"],
    ["private 172.16/12", "172.16.0.1"],
    ["private 192.168/16", "192.168.1.1"],
    ["IPv4 loopback", "127.0.0.1"],
    ["IPv6 loopback", "::1"],
    ["IPv4 unspecified", "0.0.0.0"],
    ["IPv6 unspecified", "::"],
    ["IPv4 link-local", "169.254.1.1"],
    ["the cloud metadata address", "169.254.169.254"],
    ["the AWS IPv6 metadata address", "fd00:ec2::254"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 unique local", "fc00::1"],
    ["CGNAT shared space", "100.64.0.1"],
    ["IPv4 multicast", "224.0.0.1"],
    ["IPv6 multicast", "ff02::1"],
    ["IPv4 documentation", "192.0.2.1"],
    ["IPv4 documentation 2", "198.51.100.1"],
    ["IPv4 documentation 3", "203.0.113.1"],
    ["IPv6 documentation", "2001:db8::1"],
    ["benchmarking", "198.18.0.1"],
    ["limited broadcast", "255.255.255.255"],
    ["IPv4-mapped loopback", "::ffff:127.0.0.1"],
    ["IPv4-mapped metadata", "::ffff:169.254.169.254"],
    ["IPv4-mapped private", "::ffff:10.0.0.1"],
    ["NAT64 of the metadata address", "64:ff9b::a9fe:a9fe"],
    ["6to4 of loopback", "2002:7f00:1::1"],
    ["Teredo", "2001:0:4136:e378:8000:63bf:3fff:fdd2"],
    ["not an IP address", "cdr.example.test"],
  ])("refuses %s (%s)", (_name, address) => {
    expect(remoteAddressAllowed(address, NO_DENY)).toBe(false);
  });

  it("refuses a public address inside REMOTE_CDR_DENY_CIDRS", () => {
    const deny = new BlockList();
    deny.addSubnet("1.1.1.0", 24, "ipv4");
    expect(remoteAddressAllowed("1.1.1.1", deny)).toBe(false);
    expect(remoteAddressAllowed("::ffff:1.1.1.1", deny)).toBe(false);
    expect(remoteAddressAllowed("8.8.8.8", deny)).toBe(true);
  });
});

function network(addresses: { address: string; family: number }[]): RemoteNetwork {
  return {
    resolve: async () => addresses,
    addressAllowed: (address) => remoteAddressAllowed(address, NO_DENY),
    ca: [],
  };
}

function lookup(net: RemoteNetwork, all: boolean) {
  return new Promise<{ error: Error | null; address: unknown }>((resolve) => {
    remoteLookup(net)("cdr.example.test", { all }, (error, address) => resolve({ error, address }));
  });
}

describe("remoteLookup (SSRF R8, R9)", () => {
  it("hands the socket the one address it checked", async () => {
    const result = await lookup(network([{ address: "1.1.1.1", family: 4 }]), false);
    expect(result).toEqual({ error: null, address: "1.1.1.1" });
  });

  it("hands every checked address when the socket asks for all", async () => {
    const addresses = [
      { address: "1.1.1.1", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ];
    expect((await lookup(network(addresses), true)).address).toEqual(addresses);
  });

  it("refuses a name when any of its addresses is not public (DNS rebinding, R8)", async () => {
    const result = await lookup(
      network([
        { address: "1.1.1.1", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ]),
      false,
    );
    expect(result.error).toBeInstanceOf(AddressRefusedError);
    expect(result.error?.message).toContain("(SSRF R8)");
    expect(result.error?.message).not.toContain("169.254.169.254");
  });

  it("refuses a name that resolves to no address", async () => {
    const result = await lookup(network([]), false);
    expect(result.error?.message).toContain("resolves to no address");
  });

  it("refuses a name that does not resolve", async () => {
    const failing: RemoteNetwork = {
      ...network([]),
      resolve: () => Promise.reject(new Error("ENOTFOUND")),
    };
    const result = await lookup(failing, false);
    expect(result.error).toBeInstanceOf(AddressRefusedError);
    expect(result.error?.message).toContain("does not resolve");
  });

  it("resolves again for each lookup, so a later answer is checked too (R9)", async () => {
    let calls = 0;
    const flipping: RemoteNetwork = {
      ...network([]),
      resolve: async () => {
        calls += 1;
        return [{ address: calls === 1 ? "1.1.1.1" : "127.0.0.1", family: 4 }];
      },
    };
    expect((await lookup(flipping, false)).error).toBeNull();
    expect((await lookup(flipping, false)).error).toBeInstanceOf(AddressRefusedError);
  });
});

describe("createRemoteAgent (SSRF R10, R15)", () => {
  it("checks certificates, keeps no socket alive and caps connections per origin", () => {
    const agent = createRemoteAgent(network([]));
    expect(agent.options.rejectUnauthorized).toBe(true);
    expect(agent.options.keepAlive).toBe(false);
    expect(agent.maxSockets).toBe(MAX_CONNECTIONS_PER_ORIGIN);
    agent.destroy();
  });
});
