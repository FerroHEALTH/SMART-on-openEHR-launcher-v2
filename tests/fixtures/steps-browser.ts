// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, expect } from "vitest";
import type { StepView } from "../../src/components/authorize-steps/view";
import { decodeAuthorizationCode } from "../../src/server/authorize/code";
import type { StepDirectory } from "../../src/server/authorize/steps/directory";
import { toStepsResponse } from "../../src/server/authorize/steps/response";
import {
  type StepsContext,
  type StepsResult,
  serveStepsGet,
  serveStepsPost,
} from "../../src/server/authorize/steps/steps";
import { fixedClock } from "../../src/server/clock";
import type { Feature } from "../../src/server/discovery/features";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  locationQuery,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "./authorize";
import { type AuthorizeHarness, createAuthorizeHarness } from "./authorize-harness";
import { EHR_1 } from "./launch-options";
import { stubStepDirectory } from "./step-directory";
import { STUB_EHR } from "./stub-cdr";

// A browser of one and the request builders for the step tests of the authorize flow.

/** The keys and context of the step tests, set up in `beforeAll`. */
export let h: AuthorizeHarness;
let challenge: string;

beforeAll(async () => {
  h = await createAuthorizeHarness();
  challenge = await s256(VERIFIER);
});

/** A second EHR the stub CDR holds: not modifiable, with no directory. */
export const OTHER = STUB_EHR.notModifiable;

/** A standalone launch that shows every step: two practitioners, two EHRs. */
export const stepsInput = (extra: Record<string, unknown> = {}) => ({
  ...directStandaloneInput(),
  ehrIds: [EHR_1, OTHER],
  practitionerIds: ["practitioner-01", "practitioner-02"],
  skipLogin: false,
  skipConsent: false,
  ...extra,
});

/** The features that turn the episode picker on. */
export const EPISODES: ReadonlySet<Feature> = new Set<Feature>(["episode-context"]);

/** The steps context at `at`, over the stub CDR unless a directory is given. */
export function context(
  at = T0,
  features: ReadonlySet<Feature> = new Set(),
  directory?: StepDirectory,
) {
  return { ...h.context(at, features), directory: directory ?? stubStepDirectory(fixedClock(at)) };
}

/** A browser of one: it keeps the cookies the steps set and sends them back. */
export class Browser {
  readonly jar = new Map<string, string>();
  readonly url: string;
  readonly ctx: StepsContext;
  constructor(url: string, ctx: StepsContext) {
    this.url = url;
    this.ctx = ctx;
  }

  private header(): Record<string, string> {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    return cookie === "" ? {} : { cookie };
  }

  private keep(result: StepsResult): StepsResult {
    for (const set of result.cookies) {
      const pair = set.split(";")[0] ?? "";
      const at = pair.indexOf("=");
      this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return result;
  }

  async get(extra: Record<string, string> = {}): Promise<StepsResult> {
    const url = new URL(this.url);
    for (const [k, v] of Object.entries(extra)) url.searchParams.append(k, v);
    return this.keep(
      await serveStepsGet(new Request(url, { headers: this.header() }), this.path(), this.ctx),
    );
  }

  async post(
    form: Record<string, string>,
    headers: Record<string, string> = { "sec-fetch-site": "same-origin" },
  ): Promise<StepsResult> {
    const request = new Request(this.url, {
      method: "POST",
      headers: {
        ...this.header(),
        ...headers,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
    });
    return this.keep(await serveStepsPost(request, this.path(), this.ctx));
  }

  private path() {
    const code = new URL(this.url).pathname.split("/")[2] ?? "";
    return { kind: "sim" as const, code };
  }
}

/** The authorize parameters of the step tests, for the issuer `iss`. */
export function params(iss: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid patient/composition-*.rs",
    state: "st-1",
    aud: iss,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
}

/** A browser at the steps URL of a `/sim/{code}` issuer for the given launch options. */
export async function browser(
  input: Record<string, unknown>,
  extra: Record<string, string> = {},
  ctx: StepsContext = context(),
): Promise<Browser> {
  const iss = `${AUTH_ORIGIN}/sim/${await h.simCode(input)}`;
  return new Browser(
    `${iss}/auth/steps?${new URLSearchParams(params(iss, extra)).toString()}`,
    ctx,
  );
}

/** Returns the page a result shows, failing the test when it shows none. */
export function view(result: StepsResult): StepView {
  if (result.outcome.kind !== "step") {
    throw new Error(`expected a step page, got ${JSON.stringify(result.outcome)}`);
  }
  return result.outcome.view;
}

/** Returns the status of a step page, or `undefined` for another answer. */
export function status(result: StepsResult): number | undefined {
  return result.outcome.kind === "step" ? result.outcome.status : undefined;
}

/** Returns the code a result redirects to the app with, opened, after checking the redirect. */
export async function codeOf(result: StepsResult) {
  const response = toStepsResponse(result, "POST");
  expect(response.status).toBe(303);
  const query = locationQuery(response);
  expect(query.get("state")).toBe("st-1");
  const decoded = await decodeAuthorizationCode(h.sealing, query.get("code") ?? "", fixedClock(T0));
  if (!decoded.ok) throw new Error("the code does not open");
  return decoded.value;
}
