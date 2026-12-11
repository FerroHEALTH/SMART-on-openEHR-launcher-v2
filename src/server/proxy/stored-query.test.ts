// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { STUB_HELD_QUERY, type StubAnswer } from "../../../tests/fixtures/stub-cdr";
import { holdPatientAql } from "./patient-aql";
import { readStoredQuery } from "./stored-query";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const read = (version: string | undefined, answer?: StubAnswer) => {
  if (answer !== undefined) harness.stub.answerNext("/definition/query/", answer);
  return readStoredQuery({ cdr: harness.context().cdr }, STUB_HELD_QUERY, version);
};
const json = (body: unknown): StubAnswer => ({ status: 200, body: JSON.stringify(body) });
const entry = (overrides: Record<string, unknown> = {}) => ({
  name: STUB_HELD_QUERY,
  type: "AQL",
  version: "1.0.0",
  saved: "2026-12-11T00:00:00Z",
  q: "SELECT e FROM EHR e",
  ...overrides,
});

// NOTE: ITS-REST 1.1.0 `parameters/path/version.yaml` and `query_execute_stored_query.yaml`.
describe("reading the stored query a run executes (A7)", () => {
  it("reads an exact version", async () => {
    expect(await read("1.9.0")).toMatchObject({ ok: true, value: { version: "1.9.0" } });
  });

  it("resolves a major prefix to the highest matching version, by SEMVER", async () => {
    expect(await read("1")).toMatchObject({ ok: true, value: { version: "1.10.0" } });
  });

  it("takes the highest SEMVER version of exactly that name without a version", async () => {
    expect(await read(undefined)).toMatchObject({ ok: true, value: { version: "2.0.0" } });
  });

  it("is not-found for a query the CDR does not hold", async () => {
    const result = await readStoredQuery({ cdr: harness.context().cdr }, "org.none::x", "1");
    expect(result).toMatchObject({ ok: false, error: { kind: "not-found" } });
    const list = await readStoredQuery({ cdr: harness.context().cdr }, "org.none::x", undefined);
    expect(list).toMatchObject({ ok: false, error: { kind: "not-found" } });
  });

  it("is not-found when the list holds only other names", async () => {
    expect(await read(undefined, json([entry({ name: `${STUB_HELD_QUERY}2` })]))).toMatchObject({
      ok: false,
      error: { kind: "not-found" },
    });
  });

  it.each([
    ["another name", entry({ name: "org.example::other" })],
    ["a version that is not SEMVER", entry({ version: "1.0" })],
    ["a type other than AQL", entry({ type: "SQL" })],
    ["no q", { name: STUB_HELD_QUERY, type: "AQL", version: "1.0.0" }],
    ["a version outside the prefix", entry({ version: "3.0.0" })],
  ])("answers 502 for a definition with %s", async (_name, body) => {
    expect(await read("1", json(body))).toMatchObject({
      ok: false,
      error: { kind: "bad-gateway" },
    });
  });

  it.each([
    ["a list that is not an array", json({})],
    ["a list entry that is not SEMVER", json([entry({ version: "x" })])],
    ["a 500", { status: 500 }],
  ])("answers 502 for %s", async (_name, answer) => {
    expect(await read(undefined, answer)).toMatchObject({
      ok: false,
      error: { kind: "bad-gateway" },
    });
  });
});

describe("the hold reads the body as UTF-8 only (RFC 8259 section 8.1)", () => {
  it("refuses a POST body that is not UTF-8 with 400", async () => {
    const result = await holdPatientAql(
      {
        method: "POST",
        search: "",
        headers: new Headers({ "content-type": "application/json" }),
        body: new Uint8Array([0x7b, 0xff, 0x7d]),
      },
      { kind: "ad-hoc" },
      {
        ehrId: "e",
        scope: "patient/aql-*.s",
        userScope: "user/aql-*.s",
        label: "an ad hoc AQL query",
        readStored: () => Promise.reject(new Error("not called")),
      },
    );
    expect(result).toMatchObject({ ok: false, error: { kind: "invalid_request" } });
  });

  it.each([
    ["GET", new Headers(), new Uint8Array([0x7b, 0x7d])],
    ["HEAD", new Headers({ "transfer-encoding": "chunked" }), undefined],
  ])(
    "refuses a %s call with a body with 400, before anything else is read",
    async (method, headers, body) => {
      const result = await holdPatientAql(
        { method, search: "?q=x", headers, body },
        { kind: "ad-hoc" },
        {
          ehrId: "e",
          scope: "patient/aql-*.s",
          userScope: "user/aql-*.s",
          label: "an ad hoc AQL query",
          readStored: () => Promise.reject(new Error("not called")),
        },
      );
      expect(result).toMatchObject({ ok: false, error: { kind: "invalid_request" } });
    },
  );
});
