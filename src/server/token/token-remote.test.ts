// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  getRequest,
  locationQuery,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import { backendLaunchInput } from "../../../tests/fixtures/launch-options";
import { checkedCdr, remoteContext, remoteUrl } from "../../../tests/fixtures/remote-cdr";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { importSealingKey } from "../keys/sealing-key";
import type { RemoteContext } from "../remote-cdr/context";
import { CREDENTIAL_COOKIE, openCredential } from "../remote-cdr/credential";
import { DESCRIPTOR_LIFETIME_SECONDS } from "../remote-cdr/descriptor";

const CDR = remoteUrl("https://cdr.example.test/openehr/rest/v1");
const BASIC = { kind: "basic", username: "demo", password: "pa55-word" } as const;

let h: TokenHarness;
let remote: RemoteContext;
let challenge: string;
let code: string;
let issuer: string;
let cookie: string;
let credentialKeys: SealingKeys;
let descriptor: string;

async function sidOf(sealed: string | undefined): Promise<string> {
  const opened = await openCredential(credentialKeys, sealed ?? "", fixedClock(T0));
  if (!opened.ok || opened.value.sid === undefined) throw new Error("expected a session id");
  return opened.value.sid;
}

beforeAll(async () => {
  h = await createTokenHarness();
  credentialKeys = { current: await importSealingKey(testSealText(), "remote") };
  remote = remoteContext(credentialKeys, fixedClock(T0));
  const checked = await checkedCdr(
    { sealing: h.sealing, credential: credentialKeys },
    CDR,
    BASIC,
    fixedClock(T0),
  );
  cookie = `${CREDENTIAL_COOKIE}=${checked.sealedCredential ?? ""}`;
  descriptor = checked.descriptor;
  code = await h.simCode({
    ...directStandaloneInput(),
    cdr: {
      kind: "remote",
      auth: "basic",
      descriptor,
      sid: await sidOf(checked.sealedCredential),
    },
  });
  issuer = `${AUTH_ORIGIN}/sim/${code}`;
  challenge = await s256(VERIFIER);
});

function authorizeRequest(headers: Record<string, string> = { cookie }) {
  return getRequest(
    `${issuer}/auth/authorize`,
    {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient patient/composition-*.rs offline_access",
      state: "st-1",
      aud: issuer,
      code_challenge: challenge,
      code_challenge_method: "S256",
    },
    headers,
  );
}

async function authorizeWith(
  r: RemoteContext | undefined,
  headers?: Record<string, string>,
  sim = code,
) {
  h.setRemote(r);
  issuer = `${AUTH_ORIGIN}/sim/${sim}`;
  try {
    return await h.run(authorizeRequest(headers), { kind: "sim", code: sim });
  } finally {
    issuer = `${AUTH_ORIGIN}/sim/${code}`;
  }
}

async function exchange(r: RemoteContext | undefined, at = T0) {
  h.setRemote(remote);
  const authCode = await h.codeFor(authorizeRequest(), { kind: "sim", code });
  h.setRemote(r);
  return h.postToken(
    { kind: "sim", code },
    {
      grant_type: "authorization_code",
      code: authCode,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
    },
    at,
  );
}

describe("authorize under a remote CDR (docs/architecture.md 3.12, SSRF R1)", () => {
  it("issues a code when the browser holds the credential the check sealed", async () => {
    const response = await authorizeWith(remote);
    expect(locationQuery(response).get("code")).not.toBeNull();
  });

  it("refuses the launch with invalid_request while REMOTE_CDR_MODE is off (RFC 6749 §4.1.2.1)", async () => {
    const query = locationQuery(await authorizeWith(undefined));
    expect(query.get("error")).toBe("invalid_request");
    expect(query.get("error_description")).toContain("REMOTE_CDR_MODE is off");
    expect(query.get("state")).toBe("st-1");
  });

  it("refuses the launch when this browser holds no credential cookie", async () => {
    const query = locationQuery(await authorizeWith(remote, {}));
    expect(query.get("error")).toBe("invalid_request");
    expect(query.get("error_description")).toContain("check the CDR in the launch form");
  });

  it("refuses a code encoded without this browser's cookie, and issues no code (B1)", async () => {
    // An attacker copies the descriptor and encodes their own options, with no session or theirs.
    const attacker = await checkedCdr(
      { sealing: h.sealing, credential: credentialKeys },
      CDR,
      BASIC,
      fixedClock(T0),
    );
    const theirs = await sidOf(attacker.sealedCredential);
    for (const sid of [undefined, theirs]) {
      const forged = await h.simCode({
        ...directStandaloneInput(),
        skipLogin: true,
        skipConsent: true,
        cdr: { kind: "remote", auth: "basic", descriptor, ...(sid === undefined ? {} : { sid }) },
      });
      const response = await authorizeWith(remote, { cookie }, forged);
      const query = locationQuery(response);
      expect(query.get("error")).toBe("invalid_request");
      expect(query.get("code")).toBeNull();
      expect(query.get("error_description")).toContain(
        "the CDR credential of this browser is not the one the launch was encoded with",
      );
    }
  });

  it("refuses the launch with a credential the check did not pass", async () => {
    const query = locationQuery(
      await authorizeWith(remote, { cookie: `${CREDENTIAL_COOKIE}=not-a-sealed-credential` }),
    );
    expect(query.get("error")).toBe("invalid_request");
  });

  it("refuses the launch once the check is 24 hours old (R5)", async () => {
    h.setRemote(remote);
    const late = T0 + DESCRIPTOR_LIFETIME_SECONDS;
    const response = await h.run(authorizeRequest(), { kind: "sim", code }, late);
    const query = locationQuery(response);
    expect(query.get("error")).toBe("invalid_request");
    expect(query.get("error_description")).toContain("over 24 hours old");
  });
});

describe("the token endpoint under a remote CDR", () => {
  it("copies the sealed credential into the access token, and never the plain credential", async () => {
    const response = await exchange(remote);
    expect(response.status).toBe(200);
    const body: { access_token: string; refresh_token: string } = await response.json();
    const claims = decodeJwt(body.access_token);
    expect(typeof claims["cdr"]).toBe("string");
    expect(JSON.stringify(body)).not.toContain(BASIC.password);
    expect(JSON.stringify(claims)).not.toContain(BASIC.username);
  });

  it("re-seals the credential for the token family, never the cookie's bytes (S1)", async () => {
    const body: { access_token: string } = await (await exchange(remote)).json();
    const claim = decodeJwt(body.access_token)["cdr"];
    if (typeof claim !== "string") throw new Error("expected a cdr claim");
    expect(claim).not.toBe(cookie.slice(cookie.indexOf("=") + 1));
    const asCookie = await authorizeWith(remote, { cookie: `${CREDENTIAL_COOKIE}=${claim}` });
    const query = locationQuery(asCookie);
    expect(query.get("error")).toBe("invalid_request");
    expect(query.get("error_description")).toContain("the sealed CDR credential is refused");
  });

  it("carries the sealed credential through a refresh", async () => {
    const first: { refresh_token: string } = await (await exchange(remote)).json();
    const refreshed = await h.postToken(
      { kind: "sim", code },
      { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: "my-app" },
    );
    expect(refreshed.status).toBe(200);
    const body: { access_token: string } = await refreshed.json();
    expect(typeof decodeJwt(body.access_token)["cdr"]).toBe("string");
  });

  it("refuses the code with invalid_grant while REMOTE_CDR_MODE is off (RFC 6749 §5.2)", async () => {
    const response = await exchange(undefined);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_grant",
      error_description: expect.stringContaining("REMOTE_CDR_MODE is off"),
    });
  });

  it("refuses the code when the remote key changed since the check", async () => {
    const rotated = remoteContext(
      { current: await importSealingKey(testSealText(), "other") },
      fixedClock(T0),
    );
    const response = await exchange(rotated);
    expect(await response.json()).toMatchObject({ error: "invalid_grant" });
  });
});

describe("a backend service under a remote CDR", () => {
  it("refuses a remote CDR with a login in the backend options", async () => {
    await expect(
      h.simCode({
        ...backendLaunchInput(),
        cdr: { kind: "remote", auth: "basic", descriptor: "a..b.c.d" },
      }),
    ).rejects.toThrow(/cdr/);
  });
});
