// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { markNoindex } from "./robots-tag";

function answer(headers: Record<string, string> = {}) {
  return { response: new Response("ok", { headers }) };
}

describe("markNoindex", () => {
  it("sets X-Robots-Tag: noindex on an answer outside the indexed pages", async () => {
    const result = await markNoindex("/auth/token", () => answer());
    expect(result.response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("keeps the answer's other headers", async () => {
    const result = await markNoindex("/ehr", () =>
      answer({ "Content-Security-Policy": "frame-ancestors 'none'" }),
    );
    expect(result.response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(result.response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("leaves the home page without the header", async () => {
    const result = await markNoindex("/", () => answer());
    expect(result.response.headers.has("x-robots-tag")).toBe(false);
  });

  it("passes on what the next middleware throws", async () => {
    const thrown = new Response(null, { status: 302 });
    await expect(markNoindex("/auth/authorize", () => Promise.reject(thrown))).rejects.toBe(thrown);
  });
});
