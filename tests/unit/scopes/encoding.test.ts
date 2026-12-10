// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { decodeScopeIdSegment, encodeScopeId } from "@/lib/scopes/encoding";
import { formatPattern } from "@/lib/scopes/match";
import { parseScope } from "@/lib/scopes/parse";
import { resource } from "./helpers";

// A fixed-seed generator, so a failure names a reproducible input.
function* randomIds(count: number): Generator<string> {
  let state = 0x2545f491;
  const next = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const alphabet = [..."aZ09 ._-/()\"%\\*?:éß😀\u0000\u007f ﻿[]{}~!$&'+,;=@`^|"];
  for (let n = 0; n < count; n += 1) {
    let id = "";
    const length = 1 + (next() % 12);
    for (let i = 0; i < length; i += 1) id += alphabet[next() % alphabet.length] ?? "";
    yield id;
  }
}

describe("canonical percent-encoding of ids (S1, RFC 3986 §2.1 uppercase hex)", () => {
  it("encodes the listed characters and leaves the rest raw", () => {
    expect(encodeScopeId("Vital signs")).toBe("Vital%20signs");
    expect(encodeScopeId("Problem/Diagnosis list item R1")).toBe(
      "Problem/Diagnosis%20list%20item%20R1",
    );
    expect(encodeScopeId('a"b%c\\d*e?f')).toBe("a%22b%25c%5Cd%2Ae%3Ff");
    expect(encodeScopeId("étude")).toBe("%C3%A9tude");
    expect(encodeScopeId("\u0000\u001f\u007f")).toBe("%00%1F%7F");
    expect(encodeScopeId("org.openehr::bp.v1")).toBe("org.openehr::bp.v1");
  });

  it("leaves every scope-token character but %, * and ? raw", () => {
    for (let code = 0x21; code <= 0x7e; code += 1) {
      const char = String.fromCharCode(code);
      const expected = '"%*?\\'.includes(char) ? `%${code.toString(16).toUpperCase()}` : char;
      expect(encodeScopeId(char)).toBe(expected);
    }
  });

  it("round-trips every generated id through encode and decode", () => {
    for (const id of randomIds(500)) {
      const segments = encodeScopeId(id)
        .split("::")
        .map((s) => decodeScopeIdSegment(s));
      expect(segments.every((s) => s.ok)).toBe(true);
      expect(segments.map((s) => (s.ok ? s.value : "")).join("::")).toBe(id);
    }
  });

  it("keeps a leading byte order mark as data", () => {
    expect(decodeScopeIdSegment("%EF%BB%BFx")).toEqual({ ok: true, value: "﻿x" });
  });

  it("refuses a raw ? in a segment", () => {
    expect(decodeScopeIdSegment("a?b")).toEqual({
      ok: false,
      error: { kind: "raw-reserved", at: 1, character: "?" },
    });
  });

  it("refuses a lowercase low nibble", () => {
    expect(decodeScopeIdSegment("%2a")).toEqual({
      ok: false,
      error: { kind: "lowercase-hex", at: 0 },
    });
  });
});

describe("parse and format are inverse", () => {
  it("formats the parsed pattern of every generated literal back to its scope text", () => {
    for (const id of randomIds(300)) {
      const text = encodeScopeId(id);
      if (text.split("::").length > 2 || text.startsWith("::") || text.endsWith("::")) continue;
      const scope = `user/composition-${text}.r`;
      const parsed = parseScope(scope);
      expect(parsed.ok).toBe(true);
      expect(formatPattern(resource(scope).pattern)).toBe(text);
    }
  });

  it.each(["*", "*::*", "*::Template.v0", "MyHospital::*", "Vital%20signs", "org.openehr::x"])(
    "formats %s unchanged",
    (text) => {
      expect(formatPattern(resource(`user/template-${text}.r`).pattern)).toBe(text);
    },
  );
});
