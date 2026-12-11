// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ip } from "../../../tests/fixtures/remote-cdr";
import {
  type Admission,
  createSocketBudget,
  IP_LITERAL_DOMAIN,
  MAX_CONNECTIONS_PER_CLIENT,
  MAX_CONNECTIONS_PER_DOMAIN,
  registrableDomain,
} from "./network";

function admitted(admission: Admission): () => void {
  if (typeof admission !== "function") throw new Error(admission.refused);
  return admission;
}

describe("createSocketBudget (OWASP ASVS 5.0 2.4.1, #171)", () => {
  it("refuses a ninth connection from one client while another client still gets a slot", () => {
    const budget = createSocketBudget();
    expect(MAX_CONNECTIONS_PER_CLIENT).toBe(8);
    const held = Array.from({ length: 8 }, (_, index) =>
      admitted(budget.admit(ip("2001:db8:1:1::1"), `cdr${index}.attacker${index}.example.org`)),
    );
    expect(budget.admit(ip("2001:db8:1:1::1"), "cdr8.attacker8.example.org")).toEqual({
      refused:
        "this client network holds 8 connections to CDRs developers named, its share; try again when one ends",
    });
    expect(typeof budget.admit(ip("198.51.100.7"), "cdr.example.test")).toBe("function");
    held[0]?.();
    expect(typeof budget.admit(ip("2001:db8:1:1::1"), "cdr8.attacker8.example.org")).toBe(
      "function",
    );
  });

  it("holds 8 clients of one IPv6 /48 to 8 slots in total; another /48 still gets one (B2)", () => {
    const budget = createSocketBudget();
    for (let index = 0; index < 8; index += 1) {
      admitted(budget.admit(ip(`2001:db8:1:${index}::1`), `cdr.a${index}.example.org`));
    }
    for (let index = 8; index < 16; index += 1) {
      expect(
        budget.admit(ip(`2001:db8:1:${index}::1`), `cdr.a${index}.example.org`),
      ).toHaveProperty("refused");
    }
    expect(typeof budget.admit(ip("2001:db8:2::1"), "cdr.other.example.org")).toBe("function");
  });

  it("holds the addresses of one IPv4 /24 to one share (B2)", () => {
    const budget = createSocketBudget();
    for (let index = 1; index <= 8; index += 1) {
      admitted(budget.admit(ip(`198.51.100.${index}`), `cdr.b${index}.example.org`));
    }
    expect(budget.admit(ip("198.51.100.99"), "cdr.b99.example.org")).toHaveProperty("refused");
    expect(typeof budget.admit(ip("198.51.101.1"), "cdr.b99.example.org")).toBe("function");
  });

  it("counts every IP-literal host under one domain key (B2)", () => {
    const budget = createSocketBudget();
    for (let index = 0; index < MAX_CONNECTIONS_PER_DOMAIN; index += 1) {
      const host = index % 2 === 0 ? `192.0.2.${index}` : `[2001:db8::${index}]`;
      admitted(budget.admit(ip(`198.51.${index}.7`), host));
    }
    expect(budget.admit(ip("203.0.113.77"), "198.51.100.1")).toEqual({
      refused: `the launcher holds ${MAX_CONNECTIONS_PER_DOMAIN} connections to CDRs under ${IP_LITERAL_DOMAIN}, the most for one domain; try again shortly`,
    });
  });

  it("caps the connections to the hosts of one registrable domain across clients", () => {
    const budget = createSocketBudget();
    for (let index = 0; index < MAX_CONNECTIONS_PER_DOMAIN; index += 1) {
      admitted(budget.admit(ip(`198.51.${index}.7`), `cdr${index}.wild.example.org`));
    }
    expect(budget.admit(ip("203.0.113.77"), "another.wild.example.org.")).toEqual({
      refused: `the launcher holds ${MAX_CONNECTIONS_PER_DOMAIN} connections to CDRs under example.org, the most for one domain; try again shortly`,
    });
    expect(typeof budget.admit(ip("203.0.113.77"), "cdr.example.test")).toBe("function");
  });

  it("releases a place once, however often its release runs", () => {
    const budget = createSocketBudget(1, 10);
    const release = admitted(budget.admit(ip("198.51.100.1"), "cdr.example.test"));
    release();
    release();
    const again = admitted(budget.admit(ip("198.51.100.1"), "cdr.example.test"));
    expect(budget.admit(ip("198.51.100.1"), "cdr.example.test")).toHaveProperty("refused");
    again();
  });
});

describe("registrableDomain (the Public Suffix List)", () => {
  it.each([
    ["cdr.example.org", "example.org"],
    ["cdr.example.org.", "example.org"],
    ["a.b.example.co.uk", "example.co.uk"],
    ["CDR.Example.Test", "example.test"],
    ["203.0.113.9", IP_LITERAL_DOMAIN],
    ["[2001:db8::1]", IP_LITERAL_DOMAIN],
  ])("names %s as %s", (host, domain) => {
    expect(registrableDomain(host)).toBe(domain);
  });
});
