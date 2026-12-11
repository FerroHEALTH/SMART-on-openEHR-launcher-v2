// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import {
  checkedCdr,
  remoteContext,
  remoteKeys,
  remoteUrl,
} from "../../../tests/fixtures/remote-cdr";
import { type LaunchRequest, toLaunchRequest } from "../../lib/launch/form-request";
import { DEFAULT_LAUNCH_FORM_VALUES } from "../../lib/launch/form-values";
import { fixedClock } from "../clock";
import { type BindLaunchContext, bindLaunchToBrowser } from "./bind-launch";
import { CREDENTIAL_COOKIE, openCredential } from "./credential";

const clock = fixedClock(1_800_000_000);
const ORIGIN = "https://launch.example.org";
const URL_A = remoteUrl("https://cdr.example.test/openehr/rest/v1");
const BASIC = { kind: "basic", username: "demo", password: "pa55-word" } as const;
const FROM_FORM = { origin: ORIGIN, fetchSite: "same-origin" } as const;

let keys: Awaited<ReturnType<typeof remoteKeys>>;
let context: BindLaunchContext;
let descriptor: string;
let cookie: string;
let sid: string | undefined;

beforeAll(async () => {
  keys = await remoteKeys();
  context = {
    remote: remoteContext(keys.credential, clock),
    sealing: keys.sealing,
    clock,
    launcherOrigin: ORIGIN,
  };
  const checked = await checkedCdr(keys, URL_A, BASIC, clock);
  descriptor = checked.descriptor;
  cookie = checked.sealedCredential ?? "";
  const opened = await openCredential(keys.credential, cookie, clock);
  sid = opened.ok ? opened.value.sid : undefined;
});

function request(auth: "none" | "basic", cdrDescriptor = descriptor): LaunchRequest {
  const built = toLaunchRequest({
    ...DEFAULT_LAUNCH_FORM_VALUES,
    launchType: "standalone",
    clientMode: "registered",
    clientType: "public",
    clientId: "my-app",
    redirectUris: "https://app.example.org/callback",
    scope: "openid launch/patient patient/composition-*.rs",
    cdrAuth: auth,
    cdrDescriptor,
  });
  if (!built.ok) throw new Error(built.error.map((issue) => issue.message).join("; "));
  return built.value;
}

describe("bindLaunchToBrowser (docs/architecture.md 3.12, B1)", () => {
  it("seals the session of this browser's cookie into the options", async () => {
    const bound = await bindLaunchToBrowser(
      request("basic"),
      { ...FROM_FORM, cookieHeader: `${CREDENTIAL_COOKIE}=${cookie}` },
      context,
    );
    expect(sid).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(bound).toMatchObject({ ok: true, value: { options: { cdr: { kind: "remote", sid } } } });
  });

  it("passes the configured CDR through unchanged", async () => {
    const plain = request("none", "");
    const bound = await bindLaunchToBrowser(plain, { ...FROM_FORM, cookieHeader: null }, context);
    expect(bound).toEqual({ ok: true, value: plain });
  });

  it("binds no session for a CDR without a login", async () => {
    const bound = await bindLaunchToBrowser(
      request("none"),
      { ...FROM_FORM, cookieHeader: null },
      context,
    );
    expect(bound.ok && bound.value.options.cdr).not.toHaveProperty("sid");
  });

  it("refuses to encode a launch with a login without this browser's cookie", async () => {
    const bound = await bindLaunchToBrowser(
      request("basic"),
      { ...FROM_FORM, cookieHeader: null },
      context,
    );
    expect(bound).toMatchObject({ ok: false, error: { field: "cdrUrl" } });
    expect(bound.ok ? "" : bound.error.message).toContain("no CDR credential is sealed");
  });

  it.each([
    ["a foreign Origin", { origin: "https://evil.example.org", fetchSite: "cross-site" }],
    ["no Origin and no fetch metadata", { origin: undefined, fetchSite: undefined }],
  ])("refuses to encode a launch with a login from %s", async (_name, headers) => {
    const bound = await bindLaunchToBrowser(
      request("basic"),
      { ...headers, cookieHeader: `${CREDENTIAL_COOKIE}=${cookie}` },
      context,
    );
    expect(bound).toEqual({
      ok: false,
      error: {
        field: "cdrUrl",
        message: "A launch of a CDR with a login is encoded for the launch form's own page only",
      },
    });
  });

  it("refuses a descriptor the launcher did not seal", async () => {
    const bound = await bindLaunchToBrowser(
      request(
        "basic",
        `${descriptor.slice(0, -4)}${descriptor.endsWith("AAAA") ? "BBBB" : "AAAA"}`,
      ),
      { ...FROM_FORM, cookieHeader: `${CREDENTIAL_COOKIE}=${cookie}` },
      context,
    );
    expect(bound).toMatchObject({ ok: false, error: { field: "cdrUrl" } });
  });

  it("refuses a remote launch while REMOTE_CDR_MODE is off", async () => {
    const bound = await bindLaunchToBrowser(
      request("basic"),
      { ...FROM_FORM, cookieHeader: `${CREDENTIAL_COOKIE}=${cookie}` },
      { ...context, remote: undefined },
    );
    expect(bound.ok ? "" : bound.error.message).toContain("REMOTE_CDR_MODE is off");
  });
});
