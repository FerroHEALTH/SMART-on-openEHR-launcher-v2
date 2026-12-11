// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  postRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../tests/fixtures/authorize-harness";
import { backendLaunchInput, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { importSealingKey } from "../keys/sealing-key";
import { LAUNCH_VALUE_LIFETIME_SECONDS } from "../launch/codec";
import type { AuthorizePath } from "./authorize";
import type { PageReason } from "./outcome";
import { MAX_FORM_BODY_OCTETS } from "./parameters";

let h: AuthorizeHarness;
let challenge: string;
let simCode: string;

beforeAll(async () => {
  h = await createAuthorizeHarness();
  challenge = await s256(VERIFIER);
  simCode = await h.simCode(directStandaloneInput());
});

const simUrl = () => `${AUTH_ORIGIN}/sim/${simCode}/auth/authorize`;
const sim = () => ({ kind: "sim", code: simCode }) as const;
const plainUrl = `${AUTH_ORIGIN}/auth/authorize`;

function params(extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient patient/composition-*.rs",
    state: "st-1",
    aud: `${AUTH_ORIGIN}/sim/${simCode}`,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
}

async function expectPage(response: Response, status: number, text: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const html = await response.text();
  expect(html).toContain(text);
  expect(html).toContain('<html lang="en">');
  return html;
}

async function expectReason(request: Request, reason: PageReason, path: AuthorizePath = sim()) {
  const outcome = await h.outcome(request, path);
  expect(outcome).toMatchObject({ kind: "page", reason });
}

describe("the issuer (never redirected)", () => {
  it("answers 404 for a /sim/{code} segment that is not a compact JWE", async () => {
    const response = await h.run(getRequest(plainUrl, params()), { kind: "sim", code: "nope" });
    await expectPage(response, 404, "no issuer at this URL");
  });

  it("answers 404 for a code sealed with another key (RFC 8725 §3.11)", async () => {
    const other = { current: await importSealingKey(testSealText(), "other") };
    const code = await seal(
      other,
      { typ: "sim+jwe", claims: { opt: directStandaloneInput() }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    const response = await h.run(getRequest(plainUrl, params()), { kind: "sim", code });
    await expectPage(response, 404, "no issuer at this URL");
  });

  it("answers 400 for a code that opens with options the launcher refuses", async () => {
    const code = await seal(
      h.sealing,
      { typ: "sim+jwe", claims: { opt: {} }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    await expectReason(getRequest(plainUrl, params()), "options", { kind: "sim", code });
  });

  it("answers 400 for a code that opens without launch options, as discovery serves it", async () => {
    const code = await seal(
      h.sealing,
      { typ: "sim+jwe", claims: {}, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    await expectReason(getRequest(plainUrl, params()), "options", { kind: "sim", code });
  });

  it("answers 400 under the options of a backend service (SMART App Launch 2.2, Backend Services)", async () => {
    const code = await h.simCode(backendLaunchInput());
    await expectReason(
      getRequest(plainUrl, params({ client_id: "bulk-exporter" })),
      "backend-service",
      {
        kind: "sim",
        code,
      },
    );
  });
});

describe("the request body (never redirected)", () => {
  it("answers 415 for a POST that is not form-encoded (OIDC Core 1.0 §3.1.2.1)", async () => {
    const request = new Request(simUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params()),
    });
    await expectPage(await h.run(request, sim()), 415, "application/x-www-form-urlencoded");
  });

  it("answers 413 for a form body over the limit", async () => {
    const request = postRequest(simUrl(), params({ nonce: "n".repeat(MAX_FORM_BODY_OCTETS) }));
    await expectPage(await h.run(request, sim()), 413, "over the limit");
  });
});

describe("client_id (RFC 6749 §4.1.2.1: never redirected)", () => {
  it("refuses a missing client_id", async () => {
    const { client_id: _dropped, ...rest } = params();
    await expectPage(await h.run(getRequest(simUrl(), rest), sim()), 400, "client_id is required");
  });

  it("refuses a client_id outside VSCHAR (RFC 6749 Appendix A.1)", async () => {
    await expectReason(getRequest(simUrl(), params({ client_id: "my-äpp" })), "client_id");
  });

  it("refuses a client_id sent twice (RFC 6749 §3.1)", async () => {
    const query = `${new URLSearchParams(params()).toString()}&client_id=other`;
    await expectReason(new Request(`${simUrl()}?${query}`), "client_id");
  });

  it("refuses a client_id that is not the registered client", async () => {
    const response = await h.run(getRequest(simUrl(), params({ client_id: "other-app" })), sim());
    await expectPage(response, 400, "not the client registered");
  });
});

describe("redirect_uri (RFC 6749 §3.1.2.4; RFC 9700 §4.1.3: never redirected)", () => {
  it("refuses a missing redirect_uri of a registered client", async () => {
    const { redirect_uri: _dropped, ...rest } = params();
    await expectReason(getRequest(simUrl(), rest), "redirect_uri");
  });

  it.each([
    ["a trailing slash", `${REDIRECT_URI}/`],
    ["another case", REDIRECT_URI.toUpperCase()],
    ["an added query", `${REDIRECT_URI}?x=1`],
    ["another host", "https://evil.example.org/callback"],
  ])("refuses a redirect_uri with %s: exact string matching (RFC 9700 §2.1)", async (_, uri) => {
    const response = await h.run(getRequest(simUrl(), params({ redirect_uri: uri })), sim());
    await expectPage(response, 400, "character for character");
  });

  it("refuses a redirect_uri sent twice (RFC 6749 §3.1)", async () => {
    const query = `${new URLSearchParams(params()).toString()}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
    await expectReason(new Request(`${simUrl()}?${query}`), "redirect_uri");
  });

  it("refuses an open client's redirect_uri with a fragment (RFC 6749 §3.1.2)", async () => {
    const request = getRequest(plainUrl, params({ redirect_uri: `${REDIRECT_URI}#f` }));
    await expectReason(request, "redirect_uri", { kind: "plain" });
  });

  it.each([
    ["http on a public host", "http://app.example.test/callback"],
    ["a custom scheme", "com.example.app:/callback"],
    ["javascript", "javascript:alert(1)"],
    ["data", "data:text/html,x"],
  ])("refuses an open client's redirect_uri with %s (owner decision on #16)", async (_, uri) => {
    const response = await h.run(
      getRequest(plainUrl, params({ redirect_uri: uri, aud: AUTH_ORIGIN })),
      { kind: "plain" },
    );
    await expectPage(response, 400, "must be https, or http on a loopback host");
  });

  it.each([
    "https://app.example.test/callback",
    "http://localhost:8080/callback",
    "http://127.0.0.1/callback",
    "http://[::1]:3000/callback",
  ])("binds an open client's redirect_uri %s and goes on", async (uri) => {
    const request = getRequest(plainUrl, params({ redirect_uri: uri, aud: AUTH_ORIGIN }));
    expect(await h.outcome(request, { kind: "plain" })).toMatchObject({ kind: "interaction" });
  });

  it("refuses launch options that give an open client a confidential credential", async () => {
    const code = await seal(
      h.sealing,
      {
        typ: "sim+jwe",
        claims: {
          opt: {
            ...directStandaloneInput(),
            client: {
              mode: "open",
              auth: { type: "confidential-symmetric", secret: TEST_CLIENT_SECRET },
            },
          },
        },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    const response = await h.run(getRequest(plainUrl, params()), { kind: "sim", code });
    const html = await expectPage(response, 400, "auth");
    expect(html).not.toContain(TEST_CLIENT_SECRET);
  });

  it("refuses an open client without a redirect_uri", async () => {
    const { redirect_uri: _dropped, ...rest } = params();
    await expectReason(getRequest(plainUrl, rest), "redirect_uri", { kind: "plain" });
  });
});

describe("launch (never redirected: it carries the registration)", () => {
  it("refuses a launch value that is not base64url JSON", async () => {
    const response = await h.run(getRequest(plainUrl, params({ launch: "a+b=" })), {
      kind: "plain",
    });
    await expectPage(response, 400, "launch is refused");
  });

  it(`refuses a launch value at its expiry, ${LAUNCH_VALUE_LIFETIME_SECONDS} s after issue`, async () => {
    const launch = await h.launchValue(directEhrInput());
    const request = getRequest(plainUrl, params({ launch }));
    const late = await h.outcome(request, { kind: "plain" }, T0 + LAUNCH_VALUE_LIFETIME_SECONDS);
    expect(late).toMatchObject({ kind: "page", reason: "launch" });
  });

  it("refuses a launch value sent twice (RFC 6749 §3.1)", async () => {
    const launch = await h.launchValue(directEhrInput());
    const query = `${new URLSearchParams(params({ launch })).toString()}&launch=${launch}`;
    await expectReason(new Request(`${plainUrl}?${query}`), "launch", { kind: "plain" });
  });

  it("renders an echoed member name as text, never as HTML", async () => {
    const launch = base64url.encode(JSON.stringify({ "<img src=x>": 1 }));
    const response = await h.run(getRequest(plainUrl, params({ launch })), { kind: "plain" });
    const html = await expectPage(response, 400, "&lt;img src=x&gt;");
    expect(html).not.toContain("<img");
  });

  it("does not show the registered client secret on the page", async () => {
    const launch = await h.launchValue(directEhrInput());
    const response = await h.run(
      getRequest(plainUrl, params({ launch, redirect_uri: "https://evil.example.org/cb" })),
      { kind: "plain" },
    );
    expect(await response.text()).not.toContain(TEST_CLIENT_SECRET);
  });
});
