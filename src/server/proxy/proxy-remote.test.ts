// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STUB_HOST } from "../../../tests/fixtures/https-stub";
import { ehrLaunchInput } from "../../../tests/fixtures/launch-options";
import { CDR_AUTHORIZATION, PROXY_ORIGIN, PROXY_T0 } from "../../../tests/fixtures/proxy-harness";
import { ip, remoteKeys, stubNetwork } from "../../../tests/fixtures/remote-cdr";
import {
  createRemoteProxyHarness,
  REMOTE_FAMILY,
  REMOTE_PASSWORD,
  REMOTE_USER,
  type RemoteProxyHarness,
} from "../../../tests/fixtures/remote-proxy-harness";
import { basicAuthorization, STUB_COMPOSITION, STUB_EHR } from "../../../tests/fixtures/stub-cdr";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { openCredential, sealCredential, sealTokenCredential } from "../remote-cdr/credential";
import { limitOriginOf } from "./cdr-target";

let h: RemoteProxyHarness;

beforeAll(async () => {
  h = await createRemoteProxyHarness();
});
afterAll(() => h.close());

const REMOTE_AUTHORIZATION = basicAuthorization(REMOTE_USER, REMOTE_PASSWORD);
const EHR = `/ehr/${STUB_EHR.active}`;
const OTHER = `/ehr/${STUB_EHR.notModifiable}`;
const UID = encodeURIComponent(STUB_COMPOSITION.vitals);
const ALL = "patient/composition-*.cruds patient/aql-*.rs";

const configuredHits = () => h.base.stub.received.length;
const remoteHits = () => h.remoteStub.received.length;

async function expectInvalidToken(response: Response, words: string) {
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  const body: { error_description?: string } = await response.json();
  expect(body.error_description).toContain(words);
}

describe("the proxy forwards a remote launch to the CDR it names (docs/architecture.md 3.12)", () => {
  it("forwards with the developer's credential to the remote CDR, and never to the configured one", async () => {
    const before = configuredHits();
    const response = await h.call("GET", EHR);
    expect(response.status).toBe(200);
    expect(configuredHits()).toBe(before);
    const last = h.remoteStub.received.at(-1);
    expect(last?.path).toBe(EHR);
    expect(last?.headers["authorization"]).toBe(REMOTE_AUTHORIZATION);
    expect(last?.headers["authorization"]).not.toBe(CDR_AUTHORIZATION);
  });

  it("relays under a sandbox CSP and never echoes the developer's credential", async () => {
    const response = await h.call("GET", EHR);
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    const text = `${JSON.stringify([...response.headers])}${await response.text()}`;
    expect(text).not.toContain(REMOTE_PASSWORD);
    expect(text).not.toContain(REMOTE_AUTHORIZATION.slice("Basic ".length));
    expect(text).not.toContain(h.sealedCredential);
  });

  it("rewrites a Location of the remote CDR to the proxy base, never the CDR host", async () => {
    const response = await h.call("POST", `${EHR}/composition`, {
      body: JSON.stringify({
        _type: "COMPOSITION",
        archetype_details: { template_id: { value: "Vital signs" } },
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(201);
    const location = response.headers.get("location") ?? "";
    expect(location.startsWith(`${h.issuer}/openehr/rest/v1/`)).toBe(true);
    expect(location).not.toContain(STUB_HOST);
  });
});

describe("the proxy refuses a remote launch it cannot serve (SSRF R1)", () => {
  it("answers 401 with no token and forwards nothing", async () => {
    const before = remoteHits();
    const response = await h.call("GET", EHR, { token: null });
    expect(response.status).toBe(401);
    expect(remoteHits()).toBe(before);
  });

  it("refuses every remote launch while REMOTE_CDR_MODE is off", async () => {
    const before = remoteHits();
    await expectInvalidToken(
      await h.call("GET", EHR, {}, { remote: undefined }),
      "REMOTE_CDR_MODE is off",
    );
    expect(remoteHits()).toBe(before);
  });

  it("refuses a token of the remote issuer without the sealed credential", async () => {
    const token = await h.token({ cdr: undefined });
    await expectInvalidToken(await h.call("GET", EHR, { token }), "no CDR credential");
  });

  it("refuses a token whose sealed credential the check did not pass", async () => {
    const keys = h.remote.credentialKeys;
    if (keys === undefined) throw new Error("expected a credential key");
    const guessed = await openCredential(
      keys,
      await sealCredential(
        keys,
        h.remoteBase,
        { kind: "basic", username: REMOTE_USER, password: "guess" },
        fixedClock(PROXY_T0),
      ).then((sealed) => sealed.token),
      fixedClock(PROXY_T0),
    );
    if (!guessed.ok) throw new Error(guessed.error);
    const other = await sealTokenCredential(
      keys,
      guessed.value,
      REMOTE_FAMILY,
      fixedClock(PROXY_T0),
    );
    const token = await h.token({ cdr: other });
    await expectInvalidToken(
      await h.call("GET", EHR, { token }),
      "not the one the compatibility check",
    );
  });

  it.each(["request-invalid-token", "request-expired-token"])(
    "answers the real refusal of a bad sealed credential over a simulated %s (#24)",
    async (choice) => {
      const before = remoteHits();
      const token = await h.token({ cdr: `${h.sealedCredential}x`, sim_error: choice });
      const response = await h.call("GET", EHR, { token });
      expect(response.status).toBe(401);
      const body: { error_description?: string } = await response.json();
      expect(body.error_description).toBe("the sealed CDR credential is refused");
      expect(body.error_description).not.toContain("simulated");
      expect(remoteHits()).toBe(before);
    },
  );

  it("answers a simulated error for a good remote token without spending a rate limit (#24)", async () => {
    const limited = await createRemoteProxyHarness({ requestsPerMinute: 1 });
    try {
      const simulated = await limited.token({ sim_error: "request-invalid-token" });
      const refused = await limited.call("GET", EHR, { token: simulated });
      expect(refused.status).toBe(401);
      expect(await refused.text()).toContain("simulated");
      expect(
        (await limited.call("GET", EHR, { token: await limited.token({ jti: "z" }) })).status,
      ).toBe(200);
      expect(limited.remoteStub.received).toHaveLength(1);
    } finally {
      await limited.close();
    }
  });

  it("forwards an EHR launch's token under the plain issuer to the CDR its signed claim names", async () => {
    const before = remoteHits();
    const token = await h.base.token({
      cdr: h.sealedCredential,
      fam: REMOTE_FAMILY,
      cdr_choice: { auth: "basic", descriptor: h.descriptor },
    });
    const response = await h.base.call("GET", EHR, { token }, { remote: h.remote });
    expect(response.status).toBe(200);
    expect(remoteHits()).toBe(before + 1);
  });

  it("refuses a token that names another CDR than its sim issuer's launch", async () => {
    const other = await createRemoteProxyHarness();
    try {
      const token = await h.token({ cdr_choice: { auth: "basic", descriptor: other.descriptor } });
      await expectInvalidToken(await h.call("GET", EHR, { token }), "names another CDR");
    } finally {
      await other.close();
    }
  });

  it("refuses a token naming a remote CDR under a sim issuer whose options name the configured CDR (R21)", async () => {
    const code = await seal(
      h.base.sealing,
      { typ: "sim+jwe", claims: { opt: ehrLaunchInput() }, lifetimeSeconds: 86_400 },
      fixedClock(PROXY_T0),
    );
    const issuer = `${PROXY_ORIGIN}/sim/${code}`;
    const token = await h.base.token({
      iss: issuer,
      aud: `${issuer}/openehr/rest/v1`,
      cdr: h.sealedCredential,
      fam: REMOTE_FAMILY,
      cdr_choice: { auth: "basic", descriptor: h.descriptor },
    });
    const before = remoteHits();
    const response = await h.base.call(
      "GET",
      EHR,
      { token, prefix: `/sim/${code}/openehr/rest/v1`, issuerPath: { kind: "sim", code } },
      { remote: h.remote },
    );
    await expectInvalidToken(response, "names another CDR");
    expect(remoteHits()).toBe(before);
  });

  it("refuses the cookie's bytes as the token claim (S1)", async () => {
    const before = remoteHits();
    const token = await h.token({ cdr: h.cookieCredential });
    await expectInvalidToken(await h.call("GET", EHR, { token }), "refused");
    expect(remoteHits()).toBe(before);
  });

  it.each([
    ["another family", { fam: "fam-of-another-grant" }],
    ["no family", { fam: undefined }],
  ])("refuses a credential claim in a token of %s (S1)", async (_name, claims) => {
    const token = await h.token(claims);
    await expectInvalidToken(await h.call("GET", EHR, { token }), "belongs to another grant");
  });

  it("refuses a sealed credential under another remote key", async () => {
    const other = await remoteKeys();
    const remote = { ...h.remote, credentialKeys: other.credential };
    await expectInvalidToken(await h.call("GET", EHR, {}, { remote }), "refused");
  });

  it("refuses a token of the configured CDR that carries a sealed credential", async () => {
    const token = await h.base.token({ cdr: h.sealedCredential });
    const response = await h.base.call("GET", EHR, { token }, { remote: h.remote });
    await expectInvalidToken(response, "configured CDR");
  });
});

describe("scope and EHR-in-context checks hold on a remote CDR unchanged (#22, #23)", () => {
  it("answers 403 insufficient_scope for a write the scopes do not cover", async () => {
    const before = remoteHits();
    const token = await h.token({ scope: "user/composition-*.r" });
    const response = await h.call("DELETE", `${EHR}/composition/${UID}`, { token });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(remoteHits()).toBe(before);
  });

  it("forwards a patient-scoped call within the EHR in context", async () => {
    const token = await h.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
    expect((await h.call("GET", `${EHR}/composition/${UID}`, { token })).status).toBe(200);
  });

  it("refuses a patient-scoped call outside the EHR in context", async () => {
    const before = remoteHits();
    const token = await h.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
    const response = await h.call("GET", `${OTHER}/composition/${UID}`, { token });
    expect(response.status).toBe(403);
    expect(remoteHits()).toBe(before);
  });

  it("holds a patient-scoped AQL to the EHR in context", async () => {
    const token = await h.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
    const response = await h.call("POST", "/query/aql", {
      token,
      body: JSON.stringify({
        q: `SELECT c FROM EHR e[ehr_id/value='${STUB_EHR.active}'] CONTAINS COMPOSITION c`,
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(200);
    expect(h.remoteStub.received.at(-1)?.body).toContain(STUB_EHR.active);
    const other = await h.call("POST", "/query/aql", {
      token,
      body: JSON.stringify({ q: "SELECT e/ehr_id/value FROM EHR e" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(other.status).toBe(403);
  });
});

describe("the remote network guards (SSRF R8, R15)", () => {
  it("answers 502 and never connects when the host resolves to a refused address", async () => {
    const guarded = await createRemoteProxyHarness({
      network: (cert) => ({ ...stubNetwork(cert), addressAllowed: () => false }),
    });
    try {
      const response = await guarded.call("GET", EHR);
      expect(response.status).toBe(502);
      const body: { detail: string } = await response.json();
      expect(body.detail).toContain("(SSRF R8)");
      expect(guarded.remoteStub.received).toHaveLength(0);
    } finally {
      await guarded.close();
    }
  });

  it("holds one client to its share of an origin, and admits another client's next call (B1)", async () => {
    const limited = await createRemoteProxyHarness({ requestsPerMinute: 10 });
    try {
      for (const jti of ["a", "b"]) {
        const token = await limited.token({ jti });
        expect((await limited.call("GET", EHR, { token })).status).toBe(200);
      }
      const minted = await limited.token({ jti: "c" });
      const refused = await limited.call("GET", EHR, { token: minted });
      expect(refused.status).toBe(429);
      expect(await refused.text()).toContain("over its share of calls per minute");
      const other = { remote: { ...limited.remote, client: ip("198.51.101.7") } };
      expect((await limited.call("GET", EHR, { token: minted }, other)).status).toBe(200);
      expect(limited.remoteStub.received).toHaveLength(3);
    } finally {
      await limited.close();
    }
  });

  it("keeps the per-origin cap across clients, which protects the CDR", async () => {
    const limited = await createRemoteProxyHarness({ requestsPerMinute: 5 });
    try {
      const token = await limited.token();
      for (let index = 0; index < 5; index += 1) {
        const client = { remote: { ...limited.remote, client: ip(`198.51.${100 + index}.7`) } };
        expect((await limited.call("GET", EHR, { token }, client)).status).toBe(200);
      }
      const sixth = { remote: { ...limited.remote, client: ip("198.51.110.7") } };
      const response = await limited.call("GET", EHR, { token }, sixth);
      expect(response.status).toBe(429);
      expect(await response.text()).toContain(`${STUB_HOST}:`);
    } finally {
      await limited.close();
    }
  });

  it("gives a client's share back when the origin refuses its call (admitCdr, R23)", async () => {
    const limited = await createRemoteProxyHarness({ requestsPerMinute: 5 });
    try {
      const token = await limited.token();
      for (let index = 0; index < 5; index += 1) {
        const client = { remote: { ...limited.remote, client: ip(`198.51.${100 + index}.7`) } };
        expect((await limited.call("GET", EHR, { token }, client)).status).toBe(200);
      }
      const victim = ip("2001:db8:1:1::1");
      const refused = await limited.call(
        "GET",
        EHR,
        { token },
        {
          remote: { ...limited.remote, client: victim },
        },
      );
      expect(refused.status).toBe(429);
      expect(await refused.text()).not.toContain("share");
      // Share 1 per client and 4 per /48: had the refused call been kept, the victim would be
      // refused now and its /48 would admit only 3 more /64s.
      const origin = limitOriginOf(limited.remoteBase);
      const shares = limited.remote.clientLimiter;
      expect(shares.take(victim, origin)).toEqual({ ok: true });
      expect(shares.take(victim, origin).ok).toBe(false);
      for (const other of ["2001:db8:1:2::1", "2001:db8:1:3::1", "2001:db8:1:4::1"]) {
        expect(shares.take(ip(other), origin)).toEqual({ ok: true });
      }
      expect(shares.take(ip("2001:db8:1:5::1"), origin).ok).toBe(false);
    } finally {
      await limited.close();
    }
  });

  it("answers 429 with Retry-After past the per-origin limit", async () => {
    const limited = await createRemoteProxyHarness({ requestsPerMinute: 1 });
    try {
      const token = await limited.token();
      expect((await limited.call("GET", EHR, { token })).status).toBe(200);
      const response = await limited.call("GET", EHR, { token });
      expect(response.status).toBe(429);
      expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(limited.remoteStub.received).toHaveLength(1);
    } finally {
      await limited.close();
    }
  });

  it("refuses a redirect of the remote CDR and names its origin (SSRF R11)", async () => {
    h.remoteStub.answerNext(EHR, {
      status: 302,
      headers: { location: "https://elsewhere.example.org/x" },
    });
    const response = await h.call("GET", EHR);
    expect(response.status).toBe(502);
    expect(((await response.json()) as { detail: string }).detail).toContain("(SSRF R11)");
  });
});
