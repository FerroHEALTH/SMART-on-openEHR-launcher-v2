// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { redactText, relayTransform, rewriteCdrUrl, rewriteResultHref } from "./rewrite";

const CDR = "http://cdr.example.test:8080/rest/openehr/v1";
const PUBLIC = "https://sandbox.example.org/ferroehr/rest/openehr/v1";
const PROXY = "https://launch.example.test/openehr/rest/v1";
const REWRITE = { cdrBases: [CDR, PUBLIC], proxyBase: PROXY };
const REQUEST = new URL(`${CDR}/ehr/e1/composition`);

describe("rewriteCdrUrl", () => {
  it.each([
    ["an absolute URL under CDR_BASE_URL", `${CDR}/ehr/e1`, `${PROXY}/ehr/e1`],
    ["an absolute URL under CDR_PUBLIC_BASE_URL", `${PUBLIC}/ehr/e1`, `${PROXY}/ehr/e1`],
    ["a path-absolute reference", "/rest/openehr/v1/ehr/e1", `${PROXY}/ehr/e1`],
    ["the base with a query", `${CDR}?q=1`, `${PROXY}?q=1`],
    ["the base itself", CDR, PROXY],
  ])("rewrites %s", (_, value, expected) => {
    expect(rewriteCdrUrl(value, REQUEST, REWRITE)).toBe(expected);
  });

  it.each([
    ["another host", "https://elsewhere.example.test/rest/openehr/v1/ehr/e1"],
    ["a prefix that does not end at a segment", `${CDR}x/ehr`],
    ["a path outside the base", "/admin"],
  ])("leaves out %s", (_, value) => {
    expect(rewriteCdrUrl(value, REQUEST, REWRITE)).toBeUndefined();
  });
});

describe("rewriteResultHref", () => {
  it("rewrites meta._href and drops one outside the bases", () => {
    const inside = { meta: { _href: `${CDR}/query/aql?q=x` } };
    rewriteResultHref(inside, REQUEST, REWRITE);
    expect(inside.meta._href).toBe(`${PROXY}/query/aql?q=x`);
    const outside: { meta: Record<string, unknown> } = {
      meta: { _href: "https://x.example.test" },
    };
    rewriteResultHref(outside, REQUEST, REWRITE);
    expect(outside.meta).toEqual({});
  });

  it.each([[null], ["text"], [{}], [{ meta: null }], [{ meta: {} }], [{ meta: { _href: 1 } }]])(
    "leaves %j alone",
    (body) => {
      const before = JSON.stringify(body);
      rewriteResultHref(body, REQUEST, REWRITE);
      expect(JSON.stringify(body)).toBe(before);
    },
  );
});

async function relay(chunks: string[], secrets: string[], max = 1024): Promise<string> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(source.pipeThrough(relayTransform(secrets, max))).text();
}

describe("relayTransform", () => {
  it("removes a secret split across chunks", async () => {
    expect(await relay(["abc sec", "ret def"], ["secret"])).toBe("abc [redacted] def");
  });

  it("passes a body with no secret unchanged", async () => {
    expect(await relay(["one ", "two"], ["secret"])).toBe("one two");
  });

  it("errors past the byte limit", async () => {
    await expect(relay(["0123456789", "0123456789"], [], 15)).rejects.toThrow();
  });

  it("redacts text", () => {
    expect(redactText("a secret b secret", ["secret"])).toBe("a [redacted] b [redacted]");
  });
});
