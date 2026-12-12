// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "../e2e-support/hydration";
import { test } from "../e2e-support/own-cdr";

const UNKNOWN = "/_serverFn/not-a-server-function";

test("answers a same-origin call to an unknown server function id with a plain 404 and no unexpected-error log line (RFC 9110 §15.5.5)", async ({
  baseURL,
  request,
  launcherLog,
}) => {
  const response = await request.post(UNKNOWN, {
    headers: { Origin: baseURL ?? "", "Sec-Fetch-Site": "same-origin" },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
  expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["allow"]).toBeUndefined();
  expect(await response.text()).toBe(
    "Not Found: the launcher has no server function with this id.\n",
  );

  // The launcher writes its log to stderr in order, so once the line of a later CSRF refusal is
  // there, any line the unknown id caused is there too.
  const refused = await request.post(UNKNOWN, {
    headers: { Origin: "https://app.example.test", "Sec-Fetch-Site": "cross-site" },
    maxRedirects: 0,
  });
  expect(refused.status()).toBe(403);
  await expect.poll(() => launcherLog.read()).toContain("serverfn.csrf-refused");
  expect(launcherLog.read()).not.toContain("server.unexpected-error");
});
