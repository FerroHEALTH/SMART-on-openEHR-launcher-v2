// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { matchEndpoint } from "./endpoints";

const ON = { adl2Templates: true, storedQueries: true };
const split = (path: string) => path.split("/").filter((s) => s !== "");

describe("matchEndpoint (ITS-REST 1.1.0 paths)", () => {
  it("maps OPTIONS / to the system endpoint and any other method there to 405", () => {
    expect(matchEndpoint("OPTIONS", [], ON)).toEqual({
      kind: "endpoint",
      endpoint: { kind: "system-options" },
    });
    expect(matchEndpoint("GET", [], ON)).toEqual({ kind: "method", allowed: [] });
  });

  it("prefers /query/aql over /query/{qualified_query_name}", () => {
    expect(matchEndpoint("GET", split("query/aql"), ON)).toEqual({
      kind: "endpoint",
      endpoint: { kind: "adhoc-aql" },
    });
  });

  it("maps HEAD as GET", () => {
    expect(matchEndpoint("HEAD", split("ehr/e1"), ON)).toEqual({
      kind: "endpoint",
      endpoint: { kind: "ehr-record", ehrId: "e1" },
    });
  });

  it("reads the version uid for a pre-flight of a versioned composition version", () => {
    expect(
      matchEndpoint("GET", split("ehr/e1/versioned_composition/v1/version/v1::s::2"), ON),
    ).toEqual({
      kind: "endpoint",
      endpoint: {
        kind: "composition",
        ehrId: "e1",
        permission: "r",
        preflightUid: "v1::s::2",
        carriesComposition: false,
        versionOf: "v1",
      },
    });
  });

  it("names the methods of the resource for one it lacks", () => {
    expect(matchEndpoint("DELETE", split("ehr/e1/composition"), ON)).toEqual({
      kind: "method",
      allowed: ["POST"],
    });
    expect(matchEndpoint("TRACE", split("ehr"), ON)).toEqual({
      kind: "method",
      allowed: ["GET", "POST"],
    });
  });

  it("refuses all of the Demographic and Admin APIs, and names their methods for another", () => {
    expect(matchEndpoint("GET", split("demographic/agent/a1"), ON)).toMatchObject({
      endpoint: { kind: "refused" },
    });
    expect(matchEndpoint("TRACE", split("admin/x"), ON)).toEqual({
      kind: "method",
      allowed: ["GET", "POST", "PUT", "DELETE"],
    });
  });

  it.each([["fhir/Patient"], ["ehr/e1/unknown"], ["definition/template/adl3"], ["query"]])(
    "answers %s as not-found",
    (path) => {
      expect(matchEndpoint("GET", split(path), ON)).toEqual({ kind: "not-found" });
    },
  );

  it("leaves out ADL 2 and stored queries when switched off", () => {
    const off = { adl2Templates: false, storedQueries: false };
    expect(matchEndpoint("GET", split("definition/template/adl2"), off).kind).toBe("not-found");
    expect(matchEndpoint("GET", split("definition/query/x"), off).kind).toBe("not-found");
    expect(matchEndpoint("GET", split("query/x"), off).kind).toBe("not-found");
  });
});
