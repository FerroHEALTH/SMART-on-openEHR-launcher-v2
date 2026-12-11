// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { type CdrAnswer, type CdrClient, CdrError } from "./client";
import { itsRestVersionSource } from "./version";

const client = (...answers: (CdrAnswer | Error)[]) => {
  const options = vi.fn(() => {
    const next = answers.shift() ?? new Error("no answer left");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const cdr: CdrClient = {
    get: () => Promise.reject(new Error("not called")),
    queryAql: () => Promise.reject(new Error("not called")),
    options,
  };
  return { cdr, options };
};
const json = (body: unknown): CdrAnswer => ({ kind: "json", body });
const HINT = "discovery leaves version out; set CDR_ITS_REST_VERSION to name the release";

describe("itsRestVersionSource", () => {
  it("names CDR_ITS_REST_VERSION and never asks the CDR", async () => {
    const { cdr, options } = client();
    const source = itsRestVersionSource({ itsRestVersion: "1.0.2" }, cdr);
    expect(await source()).toBe("1.0.2");
    expect(options).not.toHaveBeenCalled();
  });

  it("reads restapi_specs_version from OPTIONS / once (ITS-REST System API)", async () => {
    const { cdr, options } = client(json({ restapi_specs_version: "1.0.3" }));
    const source = itsRestVersionSource({}, cdr);
    expect(await Promise.all([source(), source()])).toEqual(["1.0.3", "1.0.3"]);
    expect(await source()).toBe("1.0.3");
    expect(options).toHaveBeenCalledTimes(1);
  });

  it("leaves the release unknown when the CDR cannot answer, and asks again next time", async () => {
    const warn = vi.fn();
    const { cdr, options } = client(
      new CdrError("unreachable", "the connection failed"),
      json({ restapi_specs_version: "1.1.0" }),
    );
    const source = itsRestVersionSource({}, cdr, warn);
    expect(await source()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(`cdr: OPTIONS / failed (unreachable); ${HINT}`);
    expect(await source()).toBe("1.1.0");
    expect(options).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no restapi_specs_version", json({ solution: "x" })],
    ["no content", { kind: "no-content" } as const],
  ])("leaves the release unknown for an answer with %s", async (_, answer) => {
    const warn = vi.fn();
    expect(await itsRestVersionSource({}, client(answer).cdr, warn)()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      `cdr: OPTIONS / answered without restapi_specs_version; ${HINT}`,
    );
  });

  it("leaves the release unknown when the CDR reports one the launcher does not support", async () => {
    const warn = vi.fn();
    const { cdr } = client(json({ restapi_specs_version: "2.0.0" }));
    expect(await itsRestVersionSource({}, cdr, warn)()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      `cdr: OPTIONS / reports a release outside 1.0.2, 1.0.3, 1.1.0; ${HINT}`,
    );
  });

  it("passes on an error that is no CdrError, and asks again next time", async () => {
    const { cdr, options } = client(new TypeError("bug"), json({ restapi_specs_version: "1.1.0" }));
    const source = itsRestVersionSource({}, cdr);
    await expect(source()).rejects.toThrow(TypeError);
    expect(await source()).toBe("1.1.0");
    expect(options).toHaveBeenCalledTimes(2);
  });
});
