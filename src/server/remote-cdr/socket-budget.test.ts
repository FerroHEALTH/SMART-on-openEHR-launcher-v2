// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  type Admission,
  createSocketBudget,
  MAX_CONNECTIONS_PER_CLIENT,
  MAX_CONNECTIONS_PER_DOMAIN,
  registrableDomain,
} from "./network";

function admitted(admission: Admission): () => void {
  if (typeof admission !== "function") throw new Error(admission.refused);
  return admission;
}

describe("createSocketBudget (OWASP ASVS 5.0 2.4.1, #171)", () => {
  it("refuses a ninth origin from one client while another client still gets a slot", () => {
    const budget = createSocketBudget();
    expect(MAX_CONNECTIONS_PER_CLIENT).toBe(8);
    const held = Array.from({ length: 8 }, (_, index) =>
      admitted(budget.admit("2001:db8:1:1::/64", `cdr${index}.attacker.example.org`)),
    );
    expect(budget.admit("2001:db8:1:1::/64", "cdr8.attacker.example.org")).toEqual({
      refused:
        "this client holds 8 connections to CDRs developers named, its share; try again when one ends",
    });
    expect(typeof budget.admit("198.51.100.7", "cdr.example.test")).toBe("function");
    held[0]?.();
    expect(typeof budget.admit("2001:db8:1:1::/64", "cdr8.attacker.example.org")).toBe("function");
  });

  it("caps the connections to the hosts of one registrable domain across clients", () => {
    const budget = createSocketBudget();
    for (let index = 0; index < MAX_CONNECTIONS_PER_DOMAIN; index += 1) {
      admitted(budget.admit(`client-${index}`, `cdr${index}.wild.example.org`));
    }
    expect(budget.admit("client-x", "another.wild.example.org")).toEqual({
      refused: `the launcher holds ${MAX_CONNECTIONS_PER_DOMAIN} connections to CDRs under example.org, the most for one domain; try again shortly`,
    });
    expect(typeof budget.admit("client-x", "cdr.example.test")).toBe("function");
  });

  it("releases a place once, however often its release runs", () => {
    const budget = createSocketBudget(1, 10);
    const release = admitted(budget.admit("a", "cdr.example.test"));
    release();
    release();
    const again = admitted(budget.admit("a", "cdr.example.test"));
    expect(budget.admit("a", "cdr.example.test")).toHaveProperty("refused");
    again();
  });
});

describe("registrableDomain (the Public Suffix List)", () => {
  it.each([
    ["cdr.example.org", "example.org"],
    ["a.b.example.co.uk", "example.co.uk"],
    ["CDR.Example.Test", "example.test"],
    ["203.0.113.9", "203.0.113.9"],
  ])("names %s as %s", (host, domain) => {
    expect(registrableDomain(host)).toBe(domain);
  });
});
