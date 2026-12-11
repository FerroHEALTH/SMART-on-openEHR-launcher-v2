// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { parseScalarJson, parseSearch, stringifySearch } from "./search-params";

const REPEATED = '{"keys":[{"kty":"RSA","kty":"EC"}]}';

describe("parseScalarJson", () => {
  it.each([
    ["600", 600],
    ["true", true],
    ["null", null],
    ['"text"', "text"],
  ])("parses the scalar %s", (text, expected) => {
    expect(parseScalarJson(text)).toBe(expected);
  });

  it.each(["{}", "[1]", REPEATED])("throws on the structure %s", (text) => {
    expect(() => parseScalarJson(text)).toThrow(TypeError);
  });
});

describe("parseSearch", () => {
  it("keeps a hand-written JSON object as its own text, repeated members included", () => {
    const search = `?jwks=${encodeURIComponent(REPEATED)}&skipLogin=true&accessTokenLifetime=600`;
    expect(parseSearch(search)).toEqual({
      jwks: REPEATED,
      skipLogin: true,
      accessTokenLifetime: 600,
    });
  });

  it("keeps text that is not JSON", () => {
    expect(parseSearch("?launchType=ehr")).toEqual({ launchType: "ehr" });
  });
});

describe("stringifySearch", () => {
  it.each([REPEATED, "600", "true", '"quoted"', "plain text", "  { not json"])(
    "writes the string %j so parseSearch reads it back unchanged",
    (text) => {
      expect(parseSearch(stringifySearch({ value: text }))).toEqual({ value: text });
    },
  );

  it("round-trips flags and numbers", () => {
    expect(parseSearch(stringifySearch({ flag: true, count: 3 }))).toEqual({
      flag: true,
      count: 3,
    });
  });
});
