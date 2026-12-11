// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { describe, expect, it } from "vitest";
import { alterPart } from "../fixtures/alter";

const HEADER = "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0";
const IV = "AAAAAAAAAAAAAAAA";
const CIPHERTEXT = "Y2lwaGVydGV4dA";

/** A JWE compact serialization with an empty encrypted key, as `dir` produces (RFC 7516 §7.1). */
const jwe = (tag: string) => [HEADER, "", IV, CIPHERTEXT, tag].join(".");

/** The decoded bytes of each part a JWE carries. */
const decodedParts = (compact: string) =>
  compact.split(".").map((part) => Array.from(base64url.decode(part)));

describe("alterPart", () => {
  it.each([
    ["BA", (v: string) => `${v.slice(0, -2)}${v.endsWith("A") ? "B" : "A"}A`],
    ["AA", (v: string) => `${v.slice(0, -2)}AA`],
  ])(
    "alters a 16-octet tag that ends in %s, which a text edit of its tail left unchanged",
    (tail, textEdit) => {
      const compact = jwe(`${"A".repeat(20)}${tail}`);
      expect(textEdit(compact)).toBe(compact);
      const altered = alterPart(compact, 4);
      expect(altered).not.toBe(compact);
      expect(decodedParts(altered)[4]).not.toEqual(decodedParts(compact)[4]);
    },
  );

  it("alters every one of 1024 random 16-octet tags", () => {
    for (let i = 0; i < 1024; i += 1) {
      const compact = jwe(base64url.encode(crypto.getRandomValues(new Uint8Array(16))));
      expect(decodedParts(alterPart(compact, 4))[4]).not.toEqual(decodedParts(compact)[4]);
    }
  });

  it("leaves every other part as it was", () => {
    const compact = jwe(`${"A".repeat(20)}BA`);
    const before = decodedParts(compact);
    const after = decodedParts(alterPart(compact, 3));
    expect(after[3]).not.toEqual(before[3]);
    expect([after[0], after[1], after[2], after[4]]).toEqual([
      before[0],
      before[1],
      before[2],
      before[4],
    ]);
  });

  it("refuses to alter a missing or empty part", () => {
    expect(() => alterPart(jwe("AAAA"), 1)).toThrow(RangeError);
    expect(() => alterPart(jwe("AAAA"), 5)).toThrow(RangeError);
  });
});
