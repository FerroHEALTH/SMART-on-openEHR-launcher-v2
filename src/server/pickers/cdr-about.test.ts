// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { type CdrAnswer, type CdrClient, CdrError } from "../cdr/client";
import { cdrAboutOf, cdrAboutSchema, readCdrAbout } from "./cdr-about";

const json = (body: unknown): CdrAnswer => ({ kind: "json", body });
const CONFIGURED = "the configured CDR";
const readCdrAboutProblemOf = (error: CdrError) => error.toProblem().kind;

function client(options: () => Promise<CdrAnswer>): CdrClient {
  return {
    name: "the configured CDR",
    get: () => Promise.reject(new Error("not called")),
    queryAql: () => Promise.reject(new Error("not called")),
    options,
  };
}

describe("cdrAboutSchema (ITS-REST 1.1.0 schemas/others/Options.yaml)", () => {
  it("reads solution, solution_version and restapi_specs_version and ignores other members", () => {
    expect(
      cdrAboutSchema.parse({
        solution: "openEHRSys",
        solution_version: "v1.0",
        vendor: "My-openEHR",
        restapi_specs_version: "1.1.0",
        conformance_profile: "STANDARD",
        endpoints: ["/ehr"],
      }),
    ).toEqual({ solution: "openEHRSys", solution_version: "v1.0", restapi_specs_version: "1.1.0" });
  });

  it("keeps a CDR that names no version", () => {
    expect(cdrAboutSchema.parse({ solution: "openEHRSys" })).toEqual({ solution: "openEHRSys" });
  });

  it.each([
    ["no solution", { solution_version: "1" }],
    ["an empty solution", { solution: "  " }],
    ["a solution that is not a string", { solution: 7 }],
    ["a solution over 200 characters", { solution: "x".repeat(201) }],
    ["an empty solution_version", { solution: "x", solution_version: "" }],
    ["an array", []],
    ["null", null],
  ])("refuses %s", (_name, body) => {
    expect(cdrAboutSchema.safeParse(body).success).toBe(false);
  });
});

describe("cdrAboutOf", () => {
  it("maps the answer to the names the page shows", () => {
    expect(
      cdrAboutOf(json({ solution: " Stub CDR ", restapi_specs_version: "1.1.0" }), CONFIGURED),
    ).toEqual({
      solution: "Stub CDR",
      solutionVersion: null,
      itsRestVersion: "1.1.0",
    });
  });

  it.each([
    [{ solution_version: "1" }, "solution is missing"],
    [{ solution: 7 }, "solution is not a string"],
    [{ solution: "" }, "solution is empty"],
    [{ solution: "x", solution_version: "y".repeat(201) }, "solution_version is longer than 200"],
  ])("names the member that failed in %j and never its value", (body, named) => {
    let thrown: unknown;
    try {
      cdrAboutOf(json(body), CONFIGURED);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CdrError);
    const error = thrown as CdrError;
    expect(error.kind).toBe("malformed-response");
    expect(error.message).toContain("OPTIONS /");
    expect(error.message).toContain(named);
    expect(error.message).not.toContain("yyyy");
  });

  it.each([
    ["U+202E", "solution", { solution: "Configured\u202ERDC" }],
    ["U+2066", "solution", { solution: "Stub\u2066 CDR" }],
    ["U+200F", "solution_version", { solution: "Stub CDR", solution_version: "1\u200F" }],
    ["a C0 control", "solution", { solution: "Stub\u001b[31m CDR" }],
    ["a leading C0 control", "solution", { solution: "\nStub CDR" }],
    ["a C1 control", "solution", { solution: "Stub\u0085CDR" }],
    ["DEL", "restapi_specs_version", { solution: "x", restapi_specs_version: "1.1.0\u007f" }],
  ])(
    "refuses %s in %s as malformed-response, naming the member and not its value",
    (_what, member, body) => {
      let thrown: unknown;
      try {
        cdrAboutOf(json(body), CONFIGURED);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CdrError);
      const error = thrown as CdrError;
      expect(error.kind).toBe("malformed-response");
      expect(error.message).toContain(
        `${member} carries a control or bidirectional formatting character`,
      );
      expect(error.message).not.toContain("Stub");
      expect(error.message).not.toContain("Configured");
      expect(readCdrAboutProblemOf(error)).toBe("malformed-response");
    },
  );

  it("refuses a body that is not an object", () => {
    expect(() => cdrAboutOf(json("FerroEHR"), CONFIGURED)).toThrow(
      "The configured CDR answered OPTIONS / with JSON that is not the ITS-REST Options object.",
    );
  });

  it("names a CDR the developer named by its host, never as the configured CDR", () => {
    expect(() => cdrAboutOf(json("FerroEHR"), "the CDR at cdr.example.test")).toThrow(
      "The CDR at cdr.example.test answered OPTIONS / with JSON that is not the ITS-REST Options object.",
    );
  });

  it("refuses 204 No Content, where ITS-REST defines the Options object", () => {
    expect(() => cdrAboutOf({ kind: "no-content" }, CONFIGURED)).toThrow(/204 No Content/);
  });
});

describe("readCdrAbout", () => {
  it("answers the CDR's name and version", async () => {
    const result = await readCdrAbout(
      client(() => Promise.resolve(json({ solution: "Stub CDR", solution_version: "1.0.0" }))),
    );
    expect(result).toEqual({
      ok: true,
      about: { solution: "Stub CDR", solutionVersion: "1.0.0", itsRestVersion: null },
    });
  });

  it("answers the problem when the CDR does not answer, never a guess", async () => {
    const result = await readCdrAbout(
      client(() =>
        Promise.reject(new CdrError("unreachable", "The configured CDR cannot be reached.")),
      ),
    );
    expect(result).toEqual({
      ok: false,
      problem: { kind: "unreachable", message: "The configured CDR cannot be reached." },
    });
  });

  it("answers the problem when the answer does not parse", async () => {
    const result = await readCdrAbout(client(() => Promise.resolve(json({}))));
    expect(result).toMatchObject({ ok: false, problem: { kind: "malformed-response" } });
  });

  it("lets an error that is not a CDR failure through", async () => {
    await expect(
      readCdrAbout(client(() => Promise.reject(new TypeError("a defect")))),
    ).rejects.toThrow(TypeError);
  });
});
