// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";
import { EHR_ACTIVE, EPISODE } from "../integration-support/demo";
import {
  accessToken,
  authenticate,
  type ClientKind,
  clientAssertion,
  clientId,
  launch,
  postToken,
} from "../integration-support/flow";
import { expectChallenge, jsonOf, proxyCall } from "../integration-support/proxy";

const PATIENT_SCOPE = "launch/patient openid offline_access patient/composition-*.rs";
const CLIENT_KINDS: readonly ClientKind[] = [
  "public",
  "confidential-symmetric",
  "confidential-asymmetric",
];

test.describe("the launch flow against the seeded CDR (SMART App Launch 2.2, App Launch)", () => {
  for (const kind of CLIENT_KINDS) {
    test(`a ${kind} client's standalone launch reads its EHR from the CDR (SMART App Launch 2.2, Client Authentication)`, async ({
      baseURL,
    }) => {
      const launched = await launch(baseURL ?? "", {
        launchType: "standalone",
        client: kind,
        scope: PATIENT_SCOPE,
        ehrId: EHR_ACTIVE,
      });
      expect(launched.token.status).toBe(200);
      expect(launched.token.body["token_type"]).toBe("Bearer");
      expect(launched.token.body["ehrId"]).toBe(EHR_ACTIVE);
      const ehr = await proxyCall(
        launched.proxyBase,
        accessToken(launched),
        "GET",
        `/ehr/${EHR_ACTIVE}`,
      );
      expect(ehr.status).toBe(200);
      expect(jsonOf(ehr)["ehr_id"]).toEqual({ _type: "HIER_OBJECT_ID", value: EHR_ACTIVE });
    });
  }

  for (const kind of CLIENT_KINDS) {
    test(`a ${kind} client's embedded launch gets the EHR and episode in context, and the CDR holds that episode (SMART on openEHR, Launch Context)`, async ({
      baseURL,
    }) => {
      const launched = await launch(baseURL ?? "", {
        launchType: "ehr",
        client: kind,
        scope: "launch openid patient/composition-*.rs",
        ehrId: EHR_ACTIVE,
        episodeId: EPISODE,
      });
      expect(launched.issuer).toBe(baseURL);
      expect(launched.token.status).toBe(200);
      expect(launched.token.body["ehrId"]).toBe(EHR_ACTIVE);
      expect(launched.token.body["episodeId"]).toBe(EPISODE);
      const folder = await proxyCall(
        launched.proxyBase,
        accessToken(launched),
        "GET",
        `/ehr/${EHR_ACTIVE}/directory?path=${encodeURIComponent(EPISODE)}`,
      );
      expect(folder.status).toBe(200);
      expect(jsonOf(folder)["name"]).toEqual({ _type: "DV_TEXT", value: "episode-1" });
    });
  }

  test("a refreshed access token reads the CDR, and a spent refresh token revokes its family (RFC 6749 §6, RFC 9700 §4.14.2)", async ({
    baseURL,
  }) => {
    const launched = await launch(baseURL ?? "", {
      launchType: "standalone",
      client: "confidential-symmetric",
      scope: PATIENT_SCOPE,
      ehrId: EHR_ACTIVE,
    });
    const refreshToken = String(launched.token.body["refresh_token"]);
    const auth = await authenticate("confidential-symmetric", launched.tokenUrl);
    const refresh = (token: string) =>
      postToken(
        launched.tokenUrl,
        { grant_type: "refresh_token", refresh_token: token },
        auth.headers,
      );

    const refreshed = await refresh(refreshToken);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body["ehrId"]).toBe(EHR_ACTIVE);
    const newToken = String(refreshed.body["access_token"]);
    const read = await proxyCall(launched.proxyBase, newToken, "GET", `/ehr/${EHR_ACTIVE}`);
    expect(read.status).toBe(200);

    const replayed = await refresh(refreshToken);
    expect(replayed.status).toBe(400);
    expect(replayed.body["error"]).toBe("invalid_grant");
    const revoked = await proxyCall(launched.proxyBase, newToken, "GET", `/ehr/${EHR_ACTIVE}`);
    expectChallenge(revoked, 401, "invalid_token", launched.proxyBase);
  });

  test("refuses a code_verifier that does not match the challenge (RFC 7636 §4.6)", async ({
    baseURL,
  }) => {
    const launched = await launch(
      baseURL ?? "",
      { launchType: "standalone", client: "public", scope: PATIENT_SCOPE, ehrId: EHR_ACTIVE },
      "another-verifier-0123456789-abcdefghijklmnopqrstu",
    );
    expect(launched.token.status).toBe(400);
    expect(launched.token.body["error"]).toBe("invalid_grant");
  });

  test("refuses a symmetric client with the wrong secret (RFC 6749 §5.2)", async ({ baseURL }) => {
    const launched = await launch(baseURL ?? "", {
      launchType: "standalone",
      client: "confidential-symmetric",
      scope: PATIENT_SCOPE,
      ehrId: EHR_ACTIVE,
    });
    const auth = await authenticate("confidential-symmetric", launched.tokenUrl, "not-the-secret");
    const answer = await postToken(
      launched.tokenUrl,
      { grant_type: "refresh_token", refresh_token: String(launched.token.body["refresh_token"]) },
      auth.headers,
    );
    expect(answer.status).toBe(401);
    expect(answer.body["error"]).toBe("invalid_client");
    expect(answer.wwwAuthenticate?.startsWith("Basic")).toBe(true);
  });

  test("refuses a client assertion for another audience (RFC 7523 §3)", async ({ baseURL }) => {
    const launched = await launch(baseURL ?? "", {
      launchType: "standalone",
      client: "confidential-asymmetric",
      scope: PATIENT_SCOPE,
      ehrId: EHR_ACTIVE,
    });
    const answer = await postToken(launched.tokenUrl, {
      grant_type: "refresh_token",
      refresh_token: String(launched.token.body["refresh_token"]),
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: await clientAssertion("https://elsewhere.example.test/token"),
    });
    // NOTE: RFC 6749 §5.2: 401 is required only after an Authorization header; this one is none.
    expect(answer.status).toBe(400);
    expect(answer.body["error"]).toBe("invalid_client");
  });

  test("refuses a public client that presents a client secret (RFC 6749 §5.2)", async ({
    baseURL,
  }) => {
    const launched = await launch(baseURL ?? "", {
      launchType: "standalone",
      client: "public",
      scope: PATIENT_SCOPE,
      ehrId: EHR_ACTIVE,
    });
    const answer = await postToken(
      launched.tokenUrl,
      {
        grant_type: "refresh_token",
        refresh_token: String(launched.token.body["refresh_token"]),
        client_id: clientId("public"),
      },
      { Authorization: `Basic ${Buffer.from(`${clientId("public")}:secret`).toString("base64")}` },
    );
    expect(answer.status).toBe(401);
    expect(answer.body["error"]).toBe("invalid_client");
  });
});
