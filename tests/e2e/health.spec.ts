// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";

test.describe("the health endpoint", () => {
  test("answers 200 with a body no cache keeps", async ({ request }) => {
    const response = await request.get("/healthz");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.text()).toBe("ok\n");
  });
});
