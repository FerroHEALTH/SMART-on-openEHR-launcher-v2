// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { describeOrigin, readDotenvFiles, withOrigins } from "./env-origin";

const missing = (path: string) =>
  Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" }));

describe("readDotenvFiles", () => {
  it("parses the files that exist, in order, and skips a missing one", async () => {
    const files: Record<string, string> = { ".env": "A=1\n", ".env.local": "A=2\nB=3\n" };
    const read = (path: string) => {
      const text = files[path];
      return text === undefined ? missing(path) : Promise.resolve(text);
    };
    expect(await readDotenvFiles([".env", ".env.missing", ".env.local"], read)).toEqual([
      { name: ".env", values: { A: "1" } },
      { name: ".env.local", values: { A: "2", B: "3" } },
    ]);
  });

  it("rethrows a read failure other than a missing file", async () => {
    const denied = () => Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
    await expect(readDotenvFiles([".env"], denied)).rejects.toThrow("EACCES");
  });
});

describe("describeOrigin", () => {
  const files = [
    { name: ".env", values: { A: "file", B: "first" } },
    { name: ".env.local", values: { B: "second" } },
  ];

  it("says nothing of a variable the environment does not set", () => {
    expect(describeOrigin("Z", {}, files)).toBeUndefined();
  });

  it("names the dotenv file that holds the value", () => {
    expect(describeOrigin("A", { A: "file" }, files)).toBe("A is in the dotenv file .env");
  });

  it("names the last dotenv file that holds the value", () => {
    expect(describeOrigin("B", { B: "second" }, files)).toBe("B is in the dotenv file .env.local");
  });

  it("names the environment, with the fix, when no file holds the value", () => {
    expect(describeOrigin("A", { A: "exported" }, files)).toBe(
      "A is exported in the environment (run `unset A` or open a new terminal)",
    );
  });

  it("names the environment for an exported empty value", () => {
    expect(describeOrigin("A", { A: "" }, [])).toMatch(/^A is exported in the environment/);
  });
});

describe("withOrigins", () => {
  it("leaves a problem that names no set variable as it is", () => {
    expect(withOrigins("CDR_AUTH must be basic or none", {}, [])).toBe(
      "CDR_AUTH must be basic or none",
    );
  });

  it("names each variable once, and never its value", () => {
    const text = withOrigins(
      "PORT and PORT clash with CDR_PASSWORD",
      { PORT: "3000", CDR_PASSWORD: "made-up-pw" },
      [{ name: ".env", values: { CDR_PASSWORD: "made-up-pw" } }],
    );
    expect(text).toBe(
      "PORT and PORT clash with CDR_PASSWORD (PORT is exported in the environment (run `unset PORT` or open a new terminal); CDR_PASSWORD is in the dotenv file .env)",
    );
    expect(text).not.toContain("made-up-pw");
  });
});
