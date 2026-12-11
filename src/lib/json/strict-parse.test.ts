// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Result } from "../result";
import { parseStrictJson, type StrictJsonError } from "./strict-parse";

function failure<T>(result: Result<T, StrictJsonError>): StrictJsonError {
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

describe("parseStrictJson", () => {
  it.each([
    ["an object", `{"a":1,"b":[1,{"c":"d"}]}`, { a: 1, b: [1, { c: "d" }] }],
    ["the same name in sibling objects", `[{"a":1},{"a":2}]`, [{ a: 1 }, { a: 2 }]],
    ["the same name at two depths", `{"a":{"a":1}}`, { a: { a: 1 } }],
    ["a value equal to a name", `{"a":"a","b":"a"}`, { a: "a", b: "a" }],
    [
      "structural characters inside strings",
      `{"{\\"[":"}],","x":"\\\\"}`,
      { '{"[': "}],", x: "\\" },
    ],
    ["whitespace", ` { "a" : 1 , "b" : 2 } `, { a: 1, b: 2 }],
    ["a scalar", "42", 42],
    ["an empty object", "{}", {}],
  ])("parses %s", (_, text, expected) => {
    expect(parseStrictJson(text)).toEqual({ ok: true, value: expected });
  });

  it("refuses a repeated top-level member (RFC 8259 §4)", () => {
    expect(failure(parseStrictJson(`{"a":1,"b":2,"a":3}`))).toEqual({
      kind: "duplicate-member",
      member: "a",
      path: "",
      description:
        "the member `a` appears more than once in the top-level object (RFC 8259 section 4)",
    });
  });

  it("refuses a repeat whose spelling differs only by an escape (RFC 8259 §8.3)", () => {
    expect(failure(parseStrictJson(`{"a":1,"\\u0061":2}`))).toMatchObject({
      kind: "duplicate-member",
      member: "a",
    });
  });

  it("refuses a repeat inside an array, naming its path", () => {
    expect(failure(parseStrictJson(`{"x/y":[0,{"k":{"m":1,"m":2}}]}`))).toMatchObject({
      kind: "duplicate-member",
      member: "m",
      path: "/x~1y/1/k",
      description:
        "the member `m` appears more than once in the object at `/x~1y/1/k` (RFC 8259 section 4)",
    });
  });

  it("refuses a repeat after a nested object closes", () => {
    expect(failure(parseStrictJson(`{"a":{"b":{}},"c":[],"a":0}`))).toMatchObject({
      kind: "duplicate-member",
      member: "a",
      path: "",
    });
  });

  it.each(["", "{", `{"a":1,}`, "{'a':1}", "NaN"])("refuses %j as a syntax error", (text) => {
    expect(failure(parseStrictJson(text))).toMatchObject({
      kind: "syntax",
      description: "the text is not JSON (RFC 8259 section 2)",
    });
  });
});
