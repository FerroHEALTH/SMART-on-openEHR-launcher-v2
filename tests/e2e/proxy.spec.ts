// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { connect } from "node:net";
import type { APIRequestContext } from "@playwright/test";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { expect, test } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import {
  basicAuthorization,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_COMPOSITION,
  STUB_EHR,
} from "../fixtures/stub-cdr";

const CREDENTIAL_FORMS = [
  basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD).slice("Basic ".length),
  STUB_CDR_PASSWORD,
];

async function simIssuer(baseURL: string): Promise<string> {
  const options = parseLaunchOptions(directStandaloneInput());
  if (!options.ok) throw new Error(options.error.description);
  const code = await encodeOptionsCode(
    await e2eSealingKeys(),
    options.value,
    fixedClock(Math.floor(Date.now() / 1000)),
  );
  if (!code.ok) throw new Error(code.error.description);
  return `${baseURL}/sim/${code.value}`;
}

/** Runs the standalone flow and returns the proxy base and an access token for `scope`. */
async function launch(request: APIRequestContext, baseURL: string, scope: string) {
  const issuer = await simIssuer(baseURL);
  const discovery = await (await request.get(`${issuer}/.well-known/smart-configuration`)).json();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope,
    state: "e2e-proxy",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
  });
  const authorize = await request.get(`${issuer}/auth/authorize?${query.toString()}`, {
    maxRedirects: 0,
  });
  const code = new URL(authorize.headers()["location"] ?? "").searchParams.get("code") ?? "";
  const tokens = await (
    await request.post(`${issuer}/auth/token`, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "my-app",
      },
    })
  ).json();
  const base: string = discovery.services["org.openehr.rest"].baseUrl;
  return { base, token: String(tokens.access_token), ehrId: String(tokens.ehrId) };
}

function expectNoCredential(text: string) {
  for (const form of CREDENTIAL_FORMS) expect(text).not.toContain(form);
}

test.describe("the openEHR proxy (SMART on openEHR, Service Discovery; RFC 6750)", () => {
  test("forwards an ITS-REST read the token's scopes cover, for the EHR in context", async ({
    request,
    baseURL,
  }) => {
    const { base, token, ehrId } = await launch(
      request,
      baseURL ?? "",
      "launch/patient patient/composition-*.rs",
    );
    expect(base.endsWith("/openehr/rest/v1")).toBe(true);
    expect(ehrId).toBe(STUB_EHR.active);
    const headers = { Authorization: `Bearer ${token}` };
    const directory = await request.get(`${base}/ehr/${ehrId}/directory`, { headers });
    expect(directory.status()).toBe(200);
    expect((await directory.json())._type).toBe("FOLDER");
    const composition = await request.get(
      `${base}/ehr/${ehrId}/composition/${encodeURIComponent(STUB_COMPOSITION.vitals)}`,
      { headers },
    );
    expect(composition.status()).toBe(200);
    expect(composition.headers()["access-control-allow-origin"]).toBe("*");
  });

  test("refuses no token with 401, another EHR with 403, and ad hoc AQL without aql-*", async ({
    request,
    baseURL,
  }) => {
    const { base, token, ehrId } = await launch(
      request,
      baseURL ?? "",
      "launch/patient patient/composition-*.rs",
    );
    const anonymous = await request.get(`${base}/ehr/${ehrId}`);
    expect(anonymous.status()).toBe(401);
    expect(anonymous.headers()["www-authenticate"]).toBe(`Bearer realm="${base}"`);

    const headers = { Authorization: `Bearer ${token}` };
    const other = await request.get(`${base}/ehr/${STUB_EHR.notModifiable}/directory`, { headers });
    expect(other.status()).toBe(403);
    expect(other.headers()["www-authenticate"]).toContain('error="insufficient_scope"');

    const aql = await request.get(`${base}/query/aql?q=SELECT%201`, { headers });
    expect(aql.status()).toBe(403);

    const altered = await request.get(`${base}/ehr/${ehrId}`, {
      headers: { Authorization: `Bearer ${token.slice(0, -4)}AAAA` },
    });
    expect(altered.status()).toBe(401);
    expect(altered.headers()["www-authenticate"]).toContain('error="invalid_token"');
  });

  test("never relays the CDR credential, even when the CDR echoes it", async ({
    request,
    baseURL,
  }) => {
    const { base, token } = await launch(
      request,
      baseURL ?? "",
      "launch/patient user/composition-*.rs",
    );
    const response = await request.get(`${base}/ehr/${STUB_EHR.echo}/ehr_status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(200);
    expectNoCredential(JSON.stringify(response.headers()));
    expectNoCredential(await response.text());
  });

  test("forwards nothing for an absolute-form target or an encoded dot segment", async ({
    baseURL,
  }) => {
    const { hostname, port } = new URL(baseURL ?? "");
    const raw = (target: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = connect(Number(port), hostname, () => {
          socket.write(
            `GET ${target} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nConnection: close\r\n\r\n`,
          );
        });
        let text = "";
        socket.on("data", (chunk) => {
          text += chunk.toString("utf8");
        });
        socket.on("end", () => resolve(text));
        socket.on("error", reject);
      });
    for (const target of [
      "http://elsewhere.example.test/openehr/rest/v1/ehr/x",
      "/openehr/rest/v1/ehr/%2e%2e/%2e%2e/%2e%2e/%2e%2e/rest/openehr/v1/ehr",
      "/openehr/rest/v1/ehr/..%2F..%2F..%2Fadmin",
    ]) {
      const answer = await raw(target);
      const status = Number(answer.split(" ")[1]);
      expect([400, 401, 403, 404], `${target} answered ${status}`).toContain(status);
      expect(answer).not.toContain('"_type"');
      expectNoCredential(answer);
    }
  });
});
