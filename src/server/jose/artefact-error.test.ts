// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { errors } from "jose";
import { describe, expect, it } from "vitest";
import { ArtefactError, toArtefactError } from "./artefact-error";

describe("toArtefactError", () => {
  it("passes an ArtefactError through unchanged", () => {
    const error = new ArtefactError("unknown-key", "x");
    expect(toArtefactError(error, "the token")).toBe(error);
  });

  it("maps any other jose error to malformed, with it as the cause", () => {
    const cause = new errors.JWKInvalid("bad key");
    const mapped = toArtefactError(cause, "the token");
    expect(mapped.kind).toBe("malformed");
    expect(mapped.cause).toBe(cause);
  });

  it("rethrows an error that is not a jose error, so a defect is never read as a bad token", () => {
    const defect = new TypeError("not jose");
    expect(() => toArtefactError(defect, "the token")).toThrow(defect);
  });
});
