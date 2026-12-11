// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { alterPart } from "../../../../tests/fixtures/alter";
import { T0 } from "../../../../tests/fixtures/authorize";
import { EHR_1, EPISODE_1 } from "../../../../tests/fixtures/launch-options";
import { testSealText } from "../../../../tests/fixtures/test-keys";
import { ehrIdSchema, episodeIdSchema } from "../../../lib/launch/ids";
import { fixedClock } from "../../clock";
import { seal } from "../../jose/seal";
import type { SealingKeys } from "../../keys/key-ring";
import { importSealingKey } from "../../keys/sealing-key";
import {
  CSRF_COOKIE,
  csrfCookie,
  openStepState,
  requestDigest,
  STEP_TOKEN_LIFETIME_SECONDS,
  type StepState,
  sealStepState,
} from "./token";

let sealing: SealingKeys;
beforeAll(async () => {
  sealing = { current: await importSealingKey(testSealText(), "test") };
});

const CSRF = "c".repeat(43);

const state = (progress: StepState["progress"] = {}): StepState => ({
  req: "r".repeat(43),
  csrf: CSRF,
  step: "ehr-picker",
  done: ["sign-in", "consent"],
  progress,
});

describe("the step token (decision D1, typ step+jwe)", () => {
  it("round-trips the step, the steps done and every settled value", async () => {
    const full = state({
      signedIn: "practitioner-01",
      consentedBy: "practitioner-01",
      ehrId: ehrIdSchema.parse(EHR_1),
      episode: { episodeId: episodeIdSchema.parse(EPISODE_1) },
    });
    const token = await sealStepState(sealing, full, fixedClock(T0));
    expect(await openStepState(sealing, token, fixedClock(T0))).toEqual(full);
  });

  it("keeps 'no episode' apart from an episode not chosen yet", async () => {
    const token = await sealStepState(sealing, state({ episode: {} }), fixedClock(T0));
    expect((await openStepState(sealing, token, fixedClock(T0)))?.progress).toEqual({
      episode: {},
    });
  });

  it("is refused once expired (RFC 7519 §4.1.4)", async () => {
    const token = await sealStepState(sealing, state(), fixedClock(T0));
    const late = fixedClock(T0 + STEP_TOKEN_LIFETIME_SECONDS + 1);
    expect(await openStepState(sealing, token, late)).toBeUndefined();
  });

  it("refuses an artefact of another typ (RFC 8725 §3.11)", async () => {
    const token = await seal(
      sealing,
      { typ: "session+jwe", claims: { ...state() }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    expect(await openStepState(sealing, token, fixedClock(T0))).toBeUndefined();
  });

  it("refuses claims that fail the schema", async () => {
    const token = await seal(
      sealing,
      { typ: "step+jwe", claims: { step: "sign-in" }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    expect(await openStepState(sealing, token, fixedClock(T0))).toBeUndefined();
  });

  it("refuses an altered token", async () => {
    const token = await sealStepState(sealing, state(), fixedClock(T0));
    const altered = alterPart(token, 4);
    expect(await openStepState(sealing, altered, fixedClock(T0))).toBeUndefined();
  });
});

describe("requestDigest", () => {
  it("does not depend on the order or on parameters the launcher does not read", async () => {
    const a = await requestDigest(new URLSearchParams("client_id=a&state=s&foo=1"));
    const b = await requestDigest(new URLSearchParams("state=s&client_id=a"));
    expect(a).toBe(b);
    expect(a).toMatch(/^[\w-]{43}$/);
  });

  it("changes with any value the launcher reads", async () => {
    const a = await requestDigest(new URLSearchParams("client_id=a&state=s"));
    const b = await requestDigest(new URLSearchParams("client_id=a&state=t"));
    expect(a).not.toBe(b);
  });
});

describe("csrfCookie", () => {
  it("keeps a well-formed cookie and sets none", () => {
    const request = new Request("https://x.test", {
      headers: { cookie: `${CSRF_COOKIE}=${CSRF}` },
    });
    expect(csrfCookie(request)).toEqual({ value: CSRF });
  });

  it("replaces a malformed cookie with a new random one", () => {
    const request = new Request("https://x.test", { headers: { cookie: `${CSRF_COOKIE}=short` } });
    const cookie = csrfCookie(request);
    expect(cookie.value).toMatch(/^[\w-]{43}$/);
    expect(cookie.setCookie).toBe(
      `${CSRF_COOKIE}=${cookie.value}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
  });
});
