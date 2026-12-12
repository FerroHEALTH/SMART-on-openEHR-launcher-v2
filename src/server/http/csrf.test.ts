// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { fixedClock } from "../clock";
import { createLogger } from "../log/logger";
import { createLauncherCsrfMiddleware, csrfRefusalOf, csrfRefusalReason } from "./csrf";
import { logCsrfRefusal } from "./csrf-log";

const LAUNCHER = "https://launch.example.test";
const FOREIGN = "https://attacker.example.org";
const FN_URL = `${LAUNCHER}/_serverFn/some-function-id`;
const PASSED = new Response("handled");

type ServerStep = (context: {
  readonly request: Request;
  readonly pathname: string;
  readonly context: Record<string, never>;
  readonly handlerType: "serverFn" | "router";
  readonly next: () => unknown;
}) => unknown;

function isServerStep(value: unknown): value is ServerStep {
  return typeof value === "function";
}

/** Runs the CSRF middleware once and reports its answer, whether the handler ran and its log lines. */
async function run(
  headers: Record<string, string>,
  options: { readonly method?: string; readonly handlerType?: "serverFn" | "router" } = {},
): Promise<{ readonly answer: unknown; readonly handled: boolean; readonly lines: string[] }> {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line), fixedClock(1_800_000_000));
  const middleware = createLauncherCsrfMiddleware(
    () => LAUNCHER,
    (request) => logCsrfRefusal(request, logger),
  );
  const server: unknown = Reflect.get(Reflect.get(middleware, "options"), "server");
  if (!isServerStep(server)) throw new Error("the CSRF middleware has no server step");
  const next = vi.fn(() => PASSED);
  const request = new Request(FN_URL, { method: options.method ?? "GET", headers });
  const answer = await server({
    request,
    pathname: new URL(FN_URL).pathname,
    context: {},
    handlerType: options.handlerType ?? "serverFn",
    next,
  });
  return { answer, handled: next.mock.calls.length > 0, lines };
}

async function expectRefused(
  headers: Record<string, string>,
  reason: string,
  method = "GET",
): Promise<void> {
  const { answer, handled, lines } = await run(headers, { method });
  expect(handled).toBe(false);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('"event":"serverfn.csrf-refused"');
  expect(answer).toBeInstanceOf(Response);
  if (!(answer instanceof Response)) return;
  expect(answer.status).toBe(403);
  expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await answer.text()).toBe(
    `Forbidden: a server function answers the launcher's own pages only, and ${reason}.\n`,
  );
}

async function expectPassed(headers: Record<string, string>, method = "GET"): Promise<void> {
  const { answer, handled, lines } = await run(headers, { method });
  expect(handled).toBe(true);
  expect(answer).toBe(PASSED);
  expect(lines).toEqual([]);
}

// NOTE: OWASP ASVS 5.0 3.5.1 and 3.5.3; W3C Fetch Metadata Request Headers, Sec-Fetch-Site.
describe("the CSRF middleware in front of every server function", () => {
  it.each(["GET", "POST"])("lets a %s with Sec-Fetch-Site: same-origin through", async (method) => {
    await expectPassed({ "Sec-Fetch-Site": "same-origin", Origin: LAUNCHER }, method);
  });

  it.each(["GET", "POST"])("refuses a cross-site %s with 403", async (method) => {
    await expectRefused(
      { "Sec-Fetch-Site": "cross-site", Origin: FOREIGN },
      "Sec-Fetch-Site is cross-site, not same-origin",
      method,
    );
  });

  it.each(["GET", "POST"])("refuses a same-site %s with 403", async (method) => {
    await expectRefused(
      { "Sec-Fetch-Site": "same-site" },
      "Sec-Fetch-Site is same-site, not same-origin",
      method,
    );
  });

  it("refuses Sec-Fetch-Site: none, a navigation typed into the address bar", async () => {
    await expectRefused({ "Sec-Fetch-Site": "none" }, "Sec-Fetch-Site is none, not same-origin");
  });

  it("decides on Sec-Fetch-Site before Origin, so a same-origin Origin does not rescue a cross-site call", async () => {
    await expectRefused(
      { "Sec-Fetch-Site": "cross-site", Origin: LAUNCHER },
      "Sec-Fetch-Site is cross-site, not same-origin",
      "POST",
    );
  });

  it("refuses an unrecognized Sec-Fetch-Site without repeating it", async () => {
    await expectRefused(
      { "Sec-Fetch-Site": "<script>" },
      "Sec-Fetch-Site is an unrecognized value, not same-origin",
    );
  });

  it("lets a POST with the launcher's Origin and no Sec-Fetch-Site through", async () => {
    await expectPassed({ Origin: LAUNCHER }, "POST");
  });

  it("refuses a POST with a foreign Origin and no Sec-Fetch-Site", async () => {
    await expectRefused({ Origin: FOREIGN }, "its Origin is not the launcher's origin", "POST");
  });

  it("refuses an Origin of null", async () => {
    await expectRefused({ Origin: "null" }, "its Origin is not the launcher's origin", "POST");
  });

  it("compares Origin with the configured origin, never the request URL's", async () => {
    await expectRefused(
      { Origin: "http://launch.example.test" },
      "its Origin is not the launcher's origin",
      "POST",
    );
  });

  it("lets a GET whose Referer is a launcher page through when neither other header is sent", async () => {
    await expectPassed({ Referer: `${LAUNCHER}/?launch_type=ehr` });
  });

  it("refuses a GET whose Referer is a foreign page", async () => {
    await expectRefused(
      { Referer: `${FOREIGN}/page` },
      "its Referer is not a page of the launcher",
    );
  });

  it.each([
    ["a host that only starts with the launcher's host", `${LAUNCHER}.attacker.example.org/page`],
    ["userinfo naming the launcher's host", "https://launch.example.test@attacker.example.org/"],
    ["a value that does not parse as a URL", "launch.example.test/not a url"],
    ["a port other than the launcher's", `${LAUNCHER}:8443/`],
    ["the launcher's host over http", "http://launch.example.test/"],
  ])("refuses a GET whose Referer is %s, comparing whole origins", async (_name, referer) => {
    await expectRefused({ Referer: referer }, "its Referer is not a page of the launcher");
  });

  it("refuses a call with none of Sec-Fetch-Site, Origin and Referer", async () => {
    await expectRefused(
      {},
      "it carries none of Sec-Fetch-Site, Origin and Referer, so its origin cannot be checked",
      "POST",
    );
  });

  it("leaves a page or server route request to its own checks", async () => {
    const { answer, handled } = await run(
      { "Sec-Fetch-Site": "cross-site", Origin: FOREIGN },
      { method: "POST", handlerType: "router" },
    );
    expect(handled).toBe(true);
    expect(answer).toBe(PASSED);
  });
});

describe("csrfRefusalReason", () => {
  it("names a foreign Referer when only a Referer is sent", () => {
    const request = new Request(FN_URL, { headers: { Referer: `${FOREIGN}/` } });
    expect(csrfRefusalReason(request)).toBe("its Referer is not a page of the launcher");
  });
});

// NOTE: ASVS 5.0 16.3.3: a refused call is logged, by its deciding header only.
describe("the serverfn.csrf-refused log line", () => {
  const SECRET_COOKIE = "__Host-launcher-csrf=cookie-value-never-logged";

  it.each([
    [{ "Sec-Fetch-Site": "cross-site", Origin: FOREIGN }, "sec-fetch-site", "cross-site"],
    [{ "Sec-Fetch-Site": "<script>", Referer: `${FOREIGN}/` }, "sec-fetch-site", undefined],
    [{ Origin: FOREIGN, Referer: `${FOREIGN}/page?q=1` }, "origin", undefined],
    [{ Referer: `${FOREIGN}/page?q=1` }, "referer", undefined],
    [{}, "none", undefined],
  ])("writes one line for %j, deciding by %s", async (headers, decidedBy, fetchSite) => {
    const { lines } = await run({ ...headers, Cookie: SECRET_COOKIE }, { method: "POST" });
    expect(lines).toHaveLength(1);
    const [line = ""] = lines;
    const parsed: unknown = JSON.parse(line);
    expect(parsed).toEqual({
      time: 1_800_000_000,
      level: "info",
      msg: "a server function call came from outside the launcher's own pages; the server answered 403",
      event: "serverfn.csrf-refused",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      decidedBy,
      ...(fetchSite === undefined ? {} : { fetchSite }),
      status: 403,
    });
    for (const value of [FOREIGN, "attacker", "<script>", "page?q=1", "cookie-value", "__Host"]) {
      expect(line).not.toContain(value);
    }
  });

  it("writes nothing for a call it lets through", async () => {
    const { lines } = await run({ "Sec-Fetch-Site": "same-origin", Cookie: SECRET_COOKIE });
    expect(lines).toEqual([]);
  });
});

describe("csrfRefusalOf", () => {
  it.each(["same-origin", "same-site", "cross-site", "none"] as const)(
    "keeps the defined Sec-Fetch-Site value %s",
    (site) => {
      const request = new Request(FN_URL, { headers: { "Sec-Fetch-Site": site } });
      expect(csrfRefusalOf(request)).toEqual({ decidedBy: "sec-fetch-site", fetchSite: site });
    },
  );
});
