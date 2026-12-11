// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1 } from "../fixtures/launch-options";
import { STUB_EHR } from "../fixtures/stub-cdr";
import { e2eSealingKeys } from "./keys";

/** Launch options with every step shown, two practitioners and two EHRs. */
export function everyStep(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...directStandaloneInput(),
    ehrIds: [EHR_1, STUB_EHR.notModifiable],
    practitionerIds: ["practitioner-01", "practitioner-02"],
    skipLogin: false,
    skipConsent: false,
    ...extra,
  };
}

/** Returns the issuer of a standalone launch with these launch options, sealed with the run's keys. */
export async function simIssuer(baseURL: string, input: Record<string, unknown>): Promise<string> {
  const parsed = parseLaunchOptions(input);
  if (!parsed.ok) throw new Error(parsed.error.description);
  const now = fixedClock(Math.floor(Date.now() / 1000));
  const code = await encodeOptionsCode(await e2eSealingKeys(), parsed.value, now);
  if (!code.ok) throw new Error(code.error.description);
  return `${baseURL}/sim/${code.value}`;
}

/** Returns an authorization request of the registered test client to `issuer` (RFC 6749 §4.1.1). */
export async function authorizeUrl(
  issuer: string,
  extra: Record<string, string> = {},
): Promise<string> {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid patient/composition-*.rs",
    state: "e2e-state",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
    ...extra,
  });
  return `${issuer}/auth/authorize?${query.toString()}`;
}
