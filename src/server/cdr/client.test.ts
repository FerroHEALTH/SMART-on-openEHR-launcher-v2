// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
  type CdrClient,
  type CdrClientConfig,
  CdrError,
  createCdrClient,
  type Fetch,
} from "./client";
import { CdrCredential } from "./config";

const PASSWORD = "s3cret-cdr-password";
const HEADER = `Basic ${Buffer.from(`launcher:${PASSWORD}`).toString("base64")}`;
const BASE = "https://cdr.example.org/rest/openehr/v1";
const config: CdrClientConfig = {
  baseUrl: BASE,
  credential: new CdrCredential(HEADER, "CDR_PASSWORD_FILE"),
  requestTimeoutMs: 50,
};

const answer = (status: number, body?: string) =>
  vi.fn<Fetch>(async () => new Response(body, { status }));

async function failure(client: CdrClient): Promise<CdrError> {
  const error = await client.get(["ehr", "e1"]).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(CdrError);
  const cdrError = error as CdrError;
  // The credential never reaches an error a caller could show or log.
  for (const text of [cdrError.message, JSON.stringify(cdrError), String(cdrError.cause)]) {
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(HEADER);
    expect(text).not.toContain(BASE);
  }
  return cdrError;
}

describe("createCdrClient", () => {
  it("reads JSON with GET, the Basic credential and Accept: application/json", async () => {
    const fetchFn = answer(200, '{"ehr_id":{"value":"e1"}}');
    const result = await createCdrClient(config, fetchFn).get(["ehr", "e1"]);
    expect(result).toEqual({ kind: "json", body: { ehr_id: { value: "e1" } } });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/ehr/e1`);
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("manual");
    expect(init?.headers).toEqual({ Accept: "application/json", Authorization: HEADER });
  });

  it("sends no Authorization header for CDR_AUTH=none", async () => {
    const fetchFn = answer(200, "{}");
    await createCdrClient({ ...config, credential: null }, fetchFn).get(["ehr"]);
    expect(fetchFn.mock.calls[0]?.[1].headers).toEqual({ Accept: "application/json" });
  });

  it("percent-encodes each path segment, so a value cannot add a segment or a query", async () => {
    const fetchFn = answer(200, "{}");
    await createCdrClient(config, fetchFn).get(["ehr", "../admin?x=1"]);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${BASE}/ehr/..%2Fadmin%3Fx%3D1`);
  });

  it("runs AQL as a population query with POST /query/aql (ITS-REST Query API)", async () => {
    const fetchFn = answer(200, '{"rows":[]}');
    await createCdrClient(config, fetchFn).queryAql("SELECT e/ehr_id/value FROM EHR e", 5);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/query/aql`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      q: "SELECT e/ehr_id/value FROM EHR e",
      fetch: 5,
    });
    expect(init?.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("answers no-content for 204", async () => {
    expect(await createCdrClient(config, answer(204)).get(["ehr"])).toEqual({ kind: "no-content" });
  });

  it.each([401, 403])("names a refused credential for %i", async (status) => {
    const error = await failure(createCdrClient(config, answer(status, "{}")));
    expect(error.kind).toBe("refused-credential");
    expect(error.status).toBe(status);
    expect(error.message).toBe(
      `The configured CDR refused the launcher's login with ${status} on GET /ehr/e1. Check CDR_USERNAME and CDR_PASSWORD_FILE, and the user's grants on the CDR.`,
    );
  });

  it("names CDR_PASSWORD when the password came from the variable itself", async () => {
    const credential = new CdrCredential(HEADER, "CDR_PASSWORD");
    const error = await failure(createCdrClient({ ...config, credential }, answer(401, "{}")));
    expect(error.message).toContain("Check CDR_USERNAME and CDR_PASSWORD, and");
    expect(error.message).not.toContain("CDR_PASSWORD_FILE");
  });

  it("says the CDR asks for a login when the launcher sent none (CDR_AUTH=none)", async () => {
    const error = await failure(
      createCdrClient({ ...config, credential: null }, answer(401, "{}")),
    );
    expect(error).toMatchObject({ kind: "refused-credential", status: 401 });
    expect(error.message).toContain("The configured CDR asks for a login");
    expect(error.message).toContain(
      "Set CDR_AUTH=basic with CDR_USERNAME, and CDR_PASSWORD or CDR_PASSWORD_FILE.",
    );
    // The message holds in the image too, which has no pnpm and no .env.
    expect(error.message).not.toContain("pnpm");
    expect(error.message).not.toContain(HEADER);
  });

  it("names a 404", async () => {
    const error = await failure(createCdrClient(config, answer(404, "{}")));
    expect(error).toMatchObject({ kind: "not-found", status: 404 });
    expect(error.message).toBe("The configured CDR answered 404 Not Found to GET /ehr/e1.");
  });

  it.each([500, 302])("names the unexpected status %i", async (status) => {
    const error = await failure(createCdrClient(config, answer(status)));
    expect(error.kind).toBe("unexpected-status");
    expect(error.message).toContain(`answered ${status} to GET /ehr/e1`);
  });

  it("names a body that is not JSON", async () => {
    const error = await failure(createCdrClient(config, answer(200, "<html>")));
    expect(error.kind).toBe("malformed-response");
    expect(error.toProblem()).toEqual({
      kind: "malformed-response",
      message: "The configured CDR answered GET /ehr/e1 with a body that is not JSON.",
    });
  });

  it("names a CDR that cannot be reached", async () => {
    const fetchFn = vi.fn<Fetch>(async () => {
      throw new TypeError(`fetch failed for ${BASE} with ${HEADER}`);
    });
    const error = await createCdrClient(config, fetchFn)
      .get(["ehr", "e1"])
      .catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({ kind: "unreachable" });
    expect((error as CdrError).message).not.toContain(PASSWORD);
    expect((error as CdrError).message).toContain("Check that the CDR is running");
  });

  it("names a CDR that does not answer within the timeout", async () => {
    const fetchFn = vi.fn<Fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const error = await failure(createCdrClient(config, fetchFn));
    expect(error.kind).toBe("timeout");
    expect(error.message).toContain("within 0.05 s");
  });

  it("names a body that times out while it is read", async () => {
    const fetchFn = vi.fn<Fetch>(async () => {
      const response = new Response("{}", { status: 200 });
      vi.spyOn(response, "text").mockRejectedValue(new DOMException("late", "TimeoutError"));
      return response;
    });
    const error = await failure(createCdrClient(config, fetchFn));
    expect(error.kind).toBe("timeout");
  });

  it("names a connection that breaks while the body is read", async () => {
    const fetchFn = vi.fn<Fetch>(async () => {
      const response = new Response("{}", { status: 200 });
      vi.spyOn(response, "text").mockRejectedValue(new TypeError("terminated"));
      return response;
    });
    const error = await failure(createCdrClient(config, fetchFn));
    expect(error.kind).toBe("unreachable");
  });
});
