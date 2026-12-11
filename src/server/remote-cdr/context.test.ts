// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  checkedCdr,
  remoteContext,
  remoteKeys,
  remoteUrl,
} from "../../../tests/fixtures/remote-cdr";
import { testSealText } from "../../../tests/fixtures/test-keys";
import { fixedClock } from "../clock";
import { importSealingKey } from "../keys/sealing-key";
import { credentialFor, remoteCdrConfig } from "./context";
import {
  CREDENTIAL_LIFETIME_SECONDS,
  cdrCredentialOf,
  checkIdMatches,
  openCredential,
  remoteCredentialSchema,
  sealCredential,
  sealTokenCredential,
} from "./credential";
import { DESCRIPTOR_LIFETIME_SECONDS, resolveCdrChoice } from "./descriptor";

const T0 = 1_800_000_000;
const clock = fixedClock(T0);
const URL_A = remoteUrl("https://cdr.example.test/openehr/rest/v1");
const BASIC = { kind: "basic", username: "demo", password: "pa55-word" } as const;
const ANY = { form: "cookie", sid: "any" } as const;

async function setup(credential: Parameters<typeof checkedCdr>[2] = BASIC) {
  const keys = await remoteKeys();
  const checked = await checkedCdr(keys, URL_A, credential, clock);
  const choice = { kind: "remote", auth: checked.auth, descriptor: checked.descriptor } as const;
  return { keys, checked, choice };
}

describe("resolveCdrChoice (docs/architecture.md 3.12, SSRF R1, R5)", () => {
  it("passes the configured CDR in every mode", async () => {
    const { keys } = await setup();
    for (const mode of ["off", "open", "session"] as const) {
      expect(await resolveCdrChoice({ kind: "configured" }, mode, keys.sealing, clock)).toEqual({
        ok: true,
        value: { kind: "configured" },
      });
    }
  });

  it("opens a descriptor the check sealed", async () => {
    const { keys, choice } = await setup();
    const target = await resolveCdrChoice(choice, "session", keys.sealing, clock);
    expect(target).toMatchObject({
      ok: true,
      value: { kind: "remote", descriptor: { url: URL_A, auth: "basic", version: "1.1.0" } },
    });
  });

  it("refuses every remote CDR while REMOTE_CDR_MODE is off (R1)", async () => {
    const { keys, choice } = await setup();
    const target = await resolveCdrChoice(choice, "off", keys.sealing, clock);
    expect(target).toMatchObject({ ok: false, error: { kind: "mode-off" } });
  });

  it("refuses a CDR with a login in open mode", async () => {
    const { keys, choice } = await setup();
    const target = await resolveCdrChoice(choice, "open", keys.sealing, clock);
    expect(target).toMatchObject({ ok: false, error: { kind: "mode-open" } });
  });

  it("serves a CDR without a login in open mode", async () => {
    const { keys, choice } = await setup({ kind: "none" });
    expect((await resolveCdrChoice(choice, "open", keys.sealing, clock)).ok).toBe(true);
  });

  it("refuses a descriptor at its 24-hour expiry (R5)", async () => {
    const { keys, choice } = await setup();
    const late = fixedClock(T0 + DESCRIPTOR_LIFETIME_SECONDS);
    expect(await resolveCdrChoice(choice, "session", keys.sealing, late)).toMatchObject({
      ok: false,
      error: { kind: "expired" },
    });
    const before = fixedClock(T0 + DESCRIPTOR_LIFETIME_SECONDS - 1);
    expect((await resolveCdrChoice(choice, "session", keys.sealing, before)).ok).toBe(true);
  });

  it("refuses a descriptor sealed with another key", async () => {
    const { choice } = await setup();
    const other = { current: await importSealingKey(testSealText(), "other") };
    expect(await resolveCdrChoice(choice, "session", other, clock)).toMatchObject({
      ok: false,
      error: { kind: "refused" },
    });
  });

  it("refuses an altered descriptor", async () => {
    const { keys, choice } = await setup();
    const parts = choice.descriptor.split(".");
    const tag = parts[4] ?? "";
    parts[4] = `${tag.startsWith("A") ? "B" : "A"}${tag.slice(1)}`;
    const altered = { ...choice, descriptor: parts.join(".") };
    expect(await resolveCdrChoice(altered, "session", keys.sealing, clock)).toMatchObject({
      ok: false,
      error: { kind: "refused" },
    });
  });

  it("refuses a descriptor whose login is not the one the options name", async () => {
    const { keys, choice } = await setup();
    for (const auth of ["none", "bearer"] as const) {
      expect(
        await resolveCdrChoice({ ...choice, auth }, "session", keys.sealing, clock),
      ).toMatchObject({ ok: false, error: { kind: "refused" } });
    }
  });
});

describe("credentialFor (R1, R3)", () => {
  async function opened() {
    const { keys, checked, choice } = await setup();
    const target = await resolveCdrChoice(choice, "session", keys.sealing, clock);
    if (!target.ok || target.value.kind !== "remote") throw new Error("expected a remote CDR");
    return { keys, checked, descriptor: target.value.descriptor };
  }

  it("opens the credential the check sealed", async () => {
    const { keys, checked, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock);
    expect(
      await credentialFor(descriptor, checked.sealedCredential, context, clock, ANY),
    ).toMatchObject({
      ok: true,
      value: { url: URL_A, credential: BASIC, fam: undefined },
    });
  });

  it("refuses a missing credential", async () => {
    const { keys, descriptor } = await opened();
    const result = await credentialFor(
      descriptor,
      undefined,
      remoteContext(keys.credential, clock),
      clock,
      ANY,
    );
    expect(result).toEqual({
      ok: false,
      error: "no CDR credential is sealed for the CDR of the launch",
    });
  });

  it("refuses a credential beside a CDR that takes none", async () => {
    const { keys, checked } = await opened();
    const none = await setup({ kind: "none" });
    const target = await resolveCdrChoice(none.choice, "session", none.keys.sealing, clock);
    if (!target.ok || target.value.kind !== "remote") throw new Error("expected a remote CDR");
    const result = await credentialFor(
      target.value.descriptor,
      checked.sealedCredential,
      remoteContext(keys.credential, clock),
      clock,
      ANY,
    );
    expect(result.ok).toBe(false);
  });

  it("refuses a credential outside session mode", async () => {
    const { keys, checked, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock, { mode: "open" });
    expect(
      (await credentialFor(descriptor, checked.sealedCredential, context, clock, ANY)).ok,
    ).toBe(false);
  });

  it("refuses an expired credential cookie (8 hours)", async () => {
    const { keys, checked, descriptor } = await opened();
    const late = fixedClock(T0 + CREDENTIAL_LIFETIME_SECONDS);
    const result = await credentialFor(
      descriptor,
      checked.sealedCredential,
      remoteContext(keys.credential, late),
      late,
      ANY,
    );
    expect(result).toEqual({
      ok: false,
      error: "the CDR credential has expired; check the CDR again in the launch form",
    });
  });

  it("refuses a credential sealed for another CDR", async () => {
    const { keys, descriptor } = await opened();
    const other = await sealCredential(
      keys.credential,
      remoteUrl("https://other.example.test/v1"),
      BASIC,
      clock,
    );
    const result = await credentialFor(
      descriptor,
      other.token,
      remoteContext(keys.credential, clock),
      clock,
      ANY,
    );
    expect(result.ok).toBe(false);
  });

  it("refuses a credential the check did not pass (another password, same CDR)", async () => {
    const { keys, descriptor } = await opened();
    const swapped = await sealCredential(
      keys.credential,
      URL_A,
      { ...BASIC, password: "another" },
      clock,
    );
    const result = await credentialFor(
      descriptor,
      swapped.token,
      remoteContext(keys.credential, clock),
      clock,
      ANY,
    );
    expect(result).toEqual({
      ok: false,
      error: "the CDR credential is not the one the compatibility check of the launch passed",
    });
  });

  it("refuses a credential sealed with the launcher's sealing key, not the remote key (R3)", async () => {
    const { keys, descriptor } = await opened();
    const wrongKey = await sealCredential(keys.sealing, URL_A, BASIC, clock);
    const result = await credentialFor(
      descriptor,
      wrongKey.token,
      remoteContext(keys.credential, clock),
      clock,
      ANY,
    );
    expect(result).toEqual({ ok: false, error: "the sealed CDR credential is refused" });
  });

  it("opens a credential sealed under the previous remote key", async () => {
    const { keys, checked, descriptor } = await opened();
    const rotated = {
      current: await importSealingKey(testSealText(), "next"),
      previous: keys.credential.current,
    };
    const result = await credentialFor(
      descriptor,
      checked.sealedCredential,
      remoteContext(rotated, clock),
      clock,
      ANY,
    );
    expect(result.ok).toBe(true);
  });
});

describe("credentialFor binds the cookie to a session and the claim to a family (B1, S1)", () => {
  async function opened() {
    const { keys, checked, choice } = await setup();
    const target = await resolveCdrChoice(choice, "session", keys.sealing, clock);
    if (!target.ok || target.value.kind !== "remote") throw new Error("expected a remote CDR");
    const cookie = checked.sealedCredential ?? "";
    const cookieOpened = await openCredential(keys.credential, cookie, clock);
    if (!cookieOpened.ok) throw new Error("expected the cookie to open");
    const { sid } = cookieOpened.value;
    return { keys, cookie, sid, descriptor: target.value.descriptor };
  }

  it("takes the cookie of the session the options code sealed", async () => {
    const { keys, cookie, sid, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock);
    const result = await credentialFor(descriptor, cookie, context, clock, { form: "cookie", sid });
    expect(result.ok).toBe(true);
  });

  it.each([
    ["another session", "A".repeat(22)],
    ["no session at all", undefined],
  ])("refuses the cookie when the options code names %s (B1)", async (_name, sid) => {
    const { keys, cookie, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock);
    const result = await credentialFor(descriptor, cookie, context, clock, { form: "cookie", sid });
    expect(result).toEqual({
      ok: false,
      error:
        "the CDR credential of this browser is not the one the launch was encoded with; encode the launch in the launch form of this browser",
    });
  });

  it("takes the token claim of its own family and refuses another family (S1)", async () => {
    const { keys, cookie, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock);
    const cookieOpened = await openCredential(keys.credential, cookie, clock);
    if (!cookieOpened.ok) throw new Error("expected the cookie to open");
    const claim = await sealTokenCredential(keys.credential, cookieOpened.value, "fam-1", clock);
    const own = await credentialFor(descriptor, claim, context, clock, {
      form: "token",
      fam: "fam-1",
    });
    expect(own).toMatchObject({ ok: true, value: { fam: "fam-1" } });
    for (const fam of ["fam-2", undefined]) {
      expect(
        await credentialFor(descriptor, claim, context, clock, { form: "token", fam }),
      ).toEqual({
        ok: false,
        error: "the CDR credential of the token belongs to another grant",
      });
    }
  });

  it("refuses the token claim presented as the cookie, and the cookie as the claim (S1)", async () => {
    const { keys, cookie, descriptor } = await opened();
    const context = remoteContext(keys.credential, clock);
    const cookieOpened = await openCredential(keys.credential, cookie, clock);
    if (!cookieOpened.ok) throw new Error("expected the cookie to open");
    const claim = await sealTokenCredential(keys.credential, cookieOpened.value, "fam-1", clock);
    expect(claim).not.toBe(cookie);
    expect(await credentialFor(descriptor, claim, context, clock, ANY)).toEqual({
      ok: false,
      error: "the sealed CDR credential is refused",
    });
    expect(
      await credentialFor(descriptor, cookie, context, clock, { form: "token", fam: "fam-1" }),
    ).toEqual({ ok: false, error: "the sealed CDR credential is refused" });
  });

  it("expires the token claim when the cookie it came from expires", async () => {
    const { keys, cookie, descriptor } = await opened();
    const cookieOpened = await openCredential(keys.credential, cookie, clock);
    if (!cookieOpened.ok) throw new Error("expected the cookie to open");
    const claim = await sealTokenCredential(keys.credential, cookieOpened.value, "fam-1", clock);
    const late = fixedClock(T0 + CREDENTIAL_LIFETIME_SECONDS);
    const result = await credentialFor(
      descriptor,
      claim,
      remoteContext(keys.credential, late),
      late,
      {
        form: "token",
        fam: "fam-1",
      },
    );
    expect(result.ok).toBe(false);
  });
});

describe("the credential and its check id", () => {
  it("names a random check id as fp, never derived from the secret (R8)", async () => {
    const { keys } = await setup();
    const first = await sealCredential(keys.credential, URL_A, BASIC, clock);
    const second = await sealCredential(keys.credential, URL_A, BASIC, clock);
    expect(first.fp).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(second.fp).not.toBe(first.fp);
    const opened = await openCredential(keys.credential, first.token, clock);
    expect(opened.ok && checkIdMatches(first.fp, opened.value.cid)).toBe(true);
    expect(checkIdMatches(second.fp, opened.ok ? opened.value.cid : undefined)).toBe(false);
    expect(checkIdMatches(first.fp, undefined)).toBe(false);
  });

  it("keeps the credential unreadable in its sealed form", async () => {
    const { keys } = await setup();
    const { token: sealed } = await sealCredential(keys.credential, URL_A, BASIC, clock);
    expect(Buffer.from(sealed.replaceAll(".", ""), "base64url").toString("latin1")).not.toContain(
      BASIC.password,
    );
    expect(await openCredential(keys.credential, sealed, clock)).toMatchObject({ ok: true });
  });

  it("builds the Basic and Bearer headers the CDR receives (RFC 7617 §2; RFC 6750 §2.1)", () => {
    expect(cdrCredentialOf(BASIC)?.header()).toBe(
      `Basic ${Buffer.from("demo:pa55-word").toString("base64")}`,
    );
    expect(cdrCredentialOf({ kind: "bearer", token: "abc.def-ghi" })?.header()).toBe(
      "Bearer abc.def-ghi",
    );
    expect(cdrCredentialOf({ kind: "none" })).toBeNull();
  });

  it.each([
    ["a user name with a colon (RFC 7617 §2)", { kind: "basic", username: "a:b", password: "p" }],
    ["an empty user name", { kind: "basic", username: "", password: "p" }],
    ["a control character in the password", { kind: "basic", username: "a", password: "p\nq" }],
    ["a bearer token outside token68 (RFC 6750 §2.1)", { kind: "bearer", token: "a b" }],
    ["an empty bearer token", { kind: "bearer", token: "" }],
    ["an unknown login kind", { kind: "digest", token: "x" }],
    ["an extra member", { kind: "none", password: "x" }],
  ])("refuses %s", (_name, input) => {
    expect(remoteCredentialSchema.safeParse(input).success).toBe(false);
  });
});

describe("remoteCdrConfig", () => {
  it("holds the developer's credential, the remote limits and the guarded agent", async () => {
    const { keys } = await setup();
    const context = remoteContext(keys.credential, clock);
    const config = remoteCdrConfig(
      { url: URL_A, version: "1.1.0", auth: "basic", fp: "x" },
      {
        url: URL_A,
        credential: BASIC,
        sid: undefined,
        cid: undefined,
        fam: undefined,
        exp: T0 + 60,
      },
      context,
      { maxRequestBytes: 10 },
    );
    expect(config).toMatchObject({
      baseUrl: URL_A,
      publicBaseUrl: null,
      label: "the CDR at cdr.example.test",
      maxRequestBytes: 10,
      maxResponseBytes: context.maxResponseBytes,
      agent: context.agent,
    });
    expect(config.credential?.header()).toMatch(/^Basic /);
    expect(JSON.stringify(config)).not.toContain(BASIC.password);
  });
});
