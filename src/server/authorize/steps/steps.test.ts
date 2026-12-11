// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  locationQuery,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../../tests/fixtures/authorize";
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../../tests/fixtures/authorize-harness";
import { EHR_1, EHR_2, EPISODE_1, ehrLaunchInput } from "../../../../tests/fixtures/launch-options";
import type { StepView } from "../../../components/authorize-steps/view";
import { fixedClock } from "../../clock";
import { unlistedPatientSub } from "../../demo/people";
import type { Feature } from "../../discovery/features";
import { decodeAuthorizationCode } from "../code";
import { OPTIONS_ONLY_DIRECTORY, type StepDirectory } from "./directory";
import { toStepsResponse } from "./response";
import { type StepsContext, type StepsResult, serveStepsGet, serveStepsPost } from "./steps";
import { CSRF_COOKIE, STEP_TOKEN_LIFETIME_SECONDS } from "./token";

let h: AuthorizeHarness;
let challenge: string;

beforeAll(async () => {
  h = await createAuthorizeHarness();
  challenge = await s256(VERIFIER);
});

/** A standalone launch that shows every step: two practitioners, two EHRs. */
const stepsInput = (extra: Record<string, unknown> = {}) => ({
  ...directStandaloneInput(),
  ehrIds: [EHR_1, EHR_2],
  practitionerIds: ["practitioner-01", "practitioner-02"],
  skipLogin: false,
  skipConsent: false,
  ...extra,
});

const EPISODES = new Set<Feature>(["episode-context"]);

function context(at = T0, features: ReadonlySet<Feature> = new Set(), directory?: StepDirectory) {
  return { ...h.context(at, features), directory: directory ?? OPTIONS_ONLY_DIRECTORY };
}

/** A browser of one: it keeps the cookies the steps set and sends them back. */
class Browser {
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

  async get(): Promise<StepsResult> {
    return this.keep(
      await serveStepsGet(new Request(this.url, { headers: this.header() }), this.path(), this.ctx),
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

function params(iss: string, extra: Record<string, string> = {}): Record<string, string> {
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

async function browser(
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

function view(result: StepsResult): StepView {
  if (result.outcome.kind !== "step") {
    throw new Error(`expected a step page, got ${JSON.stringify(result.outcome)}`);
  }
  return result.outcome.view;
}

function status(result: StepsResult): number | undefined {
  return result.outcome.kind === "step" ? result.outcome.status : undefined;
}

async function codeOf(result: StepsResult) {
  const response = toStepsResponse(result, "POST");
  expect(response.status).toBe(303);
  const query = locationQuery(response);
  expect(query.get("state")).toBe("st-1");
  const decoded = await decodeAuthorizationCode(h.sealing, query.get("code") ?? "", fixedClock(T0));
  if (!decoded.ok) throw new Error("the code does not open");
  return decoded.value;
}

describe("GET {iss}/auth/steps", () => {
  it("shows sign-in first, lists every step left and sets the CSRF cookie", async () => {
    const b = await browser(stepsInput());
    const result = await b.get();
    const page = view(result);
    expect(page.step).toBe("sign-in");
    expect(page.remaining).toEqual(["sign-in", "consent", "ehr-picker"]);
    expect(page.done).toEqual([]);
    expect(page).toMatchObject({
      choices: [
        { value: "practitioner-01", label: "practitioner-01" },
        { value: "practitioner-02", label: "practitioner-02" },
      ],
    });
    expect(result.cookies[0]).toMatch(
      new RegExp(`^${CSRF_COOKIE}=[\\w-]{43}; Path=/; Secure; HttpOnly; SameSite=Lax$`),
    );
  });

  it("keeps a well-formed CSRF cookie the browser sends", async () => {
    const b = await browser(stepsInput());
    await b.get();
    const again = await b.get();
    expect(again.cookies).toEqual([]);
  });

  it("goes back to authorize when the request needs no step", async () => {
    const b = await browser(directStandaloneInput());
    expect((await b.get()).outcome).toMatchObject({ kind: "resume" });
  });

  it("goes back to authorize with prompt=none, which never shows a page (OIDC Core §3.1.2.1)", async () => {
    const b = await browser(stepsInput(), { prompt: "none" });
    const result = await b.get();
    expect(result.outcome).toMatchObject({ kind: "resume" });
    if (result.outcome.kind !== "resume") return;
    expect(result.outcome.location).toContain("/auth/authorize?");
  });

  it("refuses an untrusted client with a page, as authorize does (RFC 6749 §4.1.2.1)", async () => {
    const b = await browser(stepsInput(), { client_id: "other-app" });
    expect((await b.get()).outcome).toMatchObject({
      kind: "authorize",
      outcome: { kind: "page", reason: "client_id" },
    });
  });

  it("renders a page with the sandbox notice and a CSP without script", async () => {
    const b = await browser(stepsInput());
    const response = toStepsResponse(await b.get(), "GET");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const html = await response.text();
    expect(html).toContain("A simulation in a test sandbox");
    expect(html).toContain("signed with sandbox keys");
    expect(html).toContain("<title>Sign in (simulated)");
    expect(html).not.toContain("<script");
  });
});

describe("POST {iss}/auth/steps: the journey", () => {
  it("signs in, asks consent, picks an EHR and issues the code with that context", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());

    const afterSignIn = await b.post({
      step_token: signIn.token,
      user: "practitioner-02",
      password: "x",
    });
    expect(afterSignIn.cookies.some((c) => c.startsWith("__Host-launcher-session="))).toBe(true);
    expect(afterSignIn.cookies.join()).toMatch(/Secure; HttpOnly; SameSite=Lax/);
    const consent = view(afterSignIn);
    expect(consent).toMatchObject({ step: "consent", user: "practitioner-02", done: ["sign-in"] });

    const picker = view(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(picker).toMatchObject({ step: "ehr-picker", done: ["sign-in", "consent"] });

    const grant = await codeOf(await b.post({ step_token: picker.token, ehrId: EHR_2 }));
    expect(grant).toMatchObject({ sub: "practitioner-02", ehrId: EHR_2, auth_time: T0 });
    expect(grant.scope).toBe("launch/patient openid patient/composition-*.rs");
  });

  it("describes the granted and withheld scopes on the consent page", async () => {
    const b = await browser(stepsInput(), {
      scope: "launch/patient patient/composition-*.rs patient/Observation.rs",
    });
    const signIn = view(await b.get());
    const consent = view(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
    expect(consent).toMatchObject({
      step: "consent",
      withheld: [{ scope: "patient/Observation.rs" }],
    });
    if (consent.step !== "consent") return;
    expect(consent.granted.map((g) => g.scope)).toEqual([
      "launch/patient",
      "patient/composition-*.rs",
    ]);
  });

  it("answers Deny with access_denied and state at the redirect URI (RFC 6749 §4.1.2.1)", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const consent = view(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
    const response = toStepsResponse(
      await b.post({ step_token: consent.token, decision: "deny" }),
      "POST",
    );
    expect(response.status).toBe(303);
    const query = locationQuery(response);
    expect(query.get("error")).toBe("access_denied");
    expect(query.get("state")).toBe("st-1");
    expect(query.get("code")).toBeNull();
  });

  it("records the consent in the session, so the next request needs no page", async () => {
    const b = await browser(stepsInput({ ehrIds: [EHR_1] }));
    const signIn = view(await b.get());
    const consent = view(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
    await codeOf(await b.post({ step_token: consent.token, decision: "approve" }));
    expect((await b.get()).outcome).toMatchObject({ kind: "resume" });
  });

  it("skips sign-in when the options skip it and keeps no session for the consent", async () => {
    const b = await browser(
      stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"], ehrIds: [EHR_1] }),
    );
    const consent = view(await b.get());
    expect(consent).toMatchObject({ step: "consent", remaining: ["consent"] });
    const result = await b.post({ step_token: consent.token, decision: "approve" });
    expect(result.cookies.some((c) => c.startsWith("__Host-launcher-session="))).toBe(false);
    expect(await codeOf(result)).toMatchObject({ sub: "practitioner-01", ehrId: EHR_1 });
  });

  it("skips consent when the options skip it", async () => {
    const b = await browser(stepsInput({ skipConsent: true, ehrIds: [EHR_1] }));
    const signIn = view(await b.get());
    expect(signIn.remaining).toEqual(["sign-in"]);
    await codeOf(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
  });

  it("meets prompt=login with the sign-in of this request and does not ask again", async () => {
    const b = await browser(stepsInput({ ehrIds: [EHR_1] }), { prompt: "login" });
    const signIn = view(await b.get());
    const consent = view(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
    await codeOf(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(view(await b.get()).remaining).toEqual(["sign-in"]);
  });

  it("signs a patient in as their own EHR and needs no EHR picker; an unlisted EHR gets a derived sub", async () => {
    const b = await browser(stepsInput({ userType: "patient", practitionerIds: [] }));
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({ step: "sign-in", userType: "patient" });
    const consent = view(await b.post({ step_token: signIn.token, user: EHR_2 }));
    expect(consent.remaining).toEqual(["consent"]);
    expect(
      await codeOf(await b.post({ step_token: consent.token, decision: "approve" })),
    ).toMatchObject({
      sub: unlistedPatientSub(EHR_2),
      ehrId: EHR_2,
    });
  });

  it("offers a typed id when the options name no user", async () => {
    const b = await browser(stepsInput({ practitionerIds: [], ehrIds: [EHR_1] }));
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({ choices: [] });
    const consent = view(await b.post({ step_token: signIn.token, user: "dr-typed" }));
    expect(consent).toMatchObject({ user: "dr-typed" });
  });
});

describe("POST {iss}/auth/steps: the episode picker (SMART on openEHR, Episode Context)", () => {
  /** One practitioner and one EHR, sign-in and consent skipped: only the episode is left. */
  const episodeOnly = () =>
    stepsInput({
      ehrIds: [EHR_1],
      practitionerIds: ["practitioner-01"],
      skipLogin: true,
      skipConsent: true,
    });
  const EPISODE_SCOPE = "launch/patient launch/episode patient/composition-*.rs";

  it("is not needed when the launch value carries the episode", async () => {
    const iss = `${AUTH_ORIGIN}/sim/${await h.simCode(directStandaloneInput())}`;
    const input = ehrLaunchInput();
    const client = {
      ...Object(input["client"]),
      scope: "launch launch/episode patient/composition-*.crud",
    };
    const launch = await h.launchValue({ ...input, client, skipConsent: true });
    const query = new URLSearchParams(
      params(iss, { launch, scope: "launch launch/episode patient/composition-*.rs" }),
    );
    const b = new Browser(`${iss}/auth/steps?${query.toString()}`, context(T0, EPISODES));
    expect((await b.get()).outcome).toMatchObject({ kind: "resume" });
  });

  it("picks an episode typed for the EHR in context", async () => {
    const b = await browser(episodeOnly(), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const picker = view(await b.get());
    expect(picker).toMatchObject({ step: "episode-picker", ehrId: EHR_1, choices: [] });
    expect(status(await b.post({ step_token: picker.token, episodeId: "" }))).toBe(400);
    const grant = await codeOf(await b.post({ step_token: picker.token, episodeId: EPISODE_1 }));
    expect(grant).toMatchObject({ ehrId: EHR_1, episodeId: EPISODE_1 });
  });

  it("is skipped, and consent names launch/episode as withheld, when no EHR is in context", async () => {
    const b = await browser(
      stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"] }),
      { scope: "openid launch/episode user/composition-*.rs" },
      context(T0, EPISODES),
    );
    const consent = view(await b.get());
    expect(consent).toMatchObject({ step: "consent", remaining: ["consent"] });
    if (consent.step !== "consent") return;
    expect(consent.withheld).toEqual([
      { scope: "launch/episode", reason: expect.stringContaining("no EHR in context") },
    ]);
    expect(consent.granted.map((g) => g.scope)).toEqual(["openid", "user/composition-*.rs"]);
    const grant = await codeOf(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(grant.scope).toBe("openid user/composition-*.rs");
    expect(grant.episodeId).toBeUndefined();
  });

  it("continues without an episode", async () => {
    const b = await browser(episodeOnly(), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const picker = view(await b.get());
    const grant = await codeOf(await b.post({ step_token: picker.token, decision: "none" }));
    expect(grant.ehrId).toBe(EHR_1);
    expect(grant.episodeId).toBeUndefined();
  });
});

describe("POST {iss}/auth/steps: refusals change nothing", () => {
  it("refuses a user the options do not name, keeps the entry and sets no session", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post({ step_token: signIn.token, user: "practitioner-09" });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      step: "sign-in",
      problem: { entered: "practitioner-09" },
    });
    expect(result.cookies).toEqual([]);
  });

  it("refuses an EHR the options do not name; the form never widens the grant", async () => {
    const b = await browser(
      stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"], skipConsent: true }),
    );
    const picker = view(await b.get());
    expect(picker.step).toBe("ehr-picker");
    const other = "7c3c2bae-3e73-4ac2-b6b0-400e5253869b";
    const result = await b.post({ step_token: picker.token, ehrId: other });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({ problem: { entered: other } });
  });

  it("ignores a scope or client sent in the form: what is granted comes from the request", async () => {
    const b = await browser(stepsInput({ ehrIds: [EHR_1], skipConsent: true }));
    const signIn = view(await b.get());
    const grant = await codeOf(
      await b.post({
        step_token: signIn.token,
        user: "practitioner-01",
        scope: "user/composition-*.cruds",
        client_id: "evil",
      }),
    );
    expect(grant.scope).toBe("launch/patient openid patient/composition-*.rs");
    expect(grant.client_id).toBe("my-app");
  });

  it("answers Allow or Deny only", async () => {
    const b = await browser(stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"] }));
    const consent = view(await b.get());
    const result = await b.post({ step_token: consent.token, decision: "maybe" });
    expect(status(result)).toBe(400);
    expect(view(result).notice).toBe("Choose Allow or Deny.");
  });

  it("refuses a post without a step token with 403 and shows the step again", async () => {
    const b = await browser(stepsInput());
    await b.get();
    const result = await b.post({ user: "practitioner-01" });
    expect(status(result)).toBe(403);
    expect(view(result).notice).toContain("expired or did not come from this page");
    expect(result.cookies).toEqual([]);
  });

  it("refuses a step token bound to another CSRF cookie", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    b.jar.set(CSRF_COOKIE, "A".repeat(43));
    expect(status(await b.post({ step_token: signIn.token, user: "practitioner-01" }))).toBe(403);
  });

  it("refuses a step token issued for another request", async () => {
    const one = await browser(stepsInput());
    const token = view(await one.get()).token;
    const other = await browser(stepsInput(), { state: "st-2" });
    other.jar.set(CSRF_COOKIE, one.jar.get(CSRF_COOKIE) ?? "");
    expect(status(await other.post({ step_token: token, user: "practitioner-01" }))).toBe(403);
  });

  it("refuses an expired step token", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const late = new Browser(b.url, context(T0 + STEP_TOKEN_LIFETIME_SECONDS + 1));
    for (const [k, v] of b.jar) late.jar.set(k, v);
    expect(status(await late.post({ step_token: signIn.token, user: "practitioner-01" }))).toBe(
      403,
    );
  });

  it("refuses a form from another site (Fetch Metadata)", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post(
      { step_token: signIn.token, user: "practitioner-01" },
      { "sec-fetch-site": "cross-site" },
    );
    expect(result.outcome).toMatchObject({ kind: "refused" });
    expect(toStepsResponse(result, "POST").status).toBe(403);
  });

  it("refuses a form whose Origin is another origin", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post(
      { step_token: signIn.token, user: "practitioner-01" },
      { origin: "https://evil.example.org" },
    );
    expect(result.outcome).toMatchObject({ kind: "refused" });
  });

  it("answers a resubmitted step with 409 and the step the launch needs now", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    await b.post({ step_token: signIn.token, user: "practitioner-01" });
    const again = await b.post({ step_token: signIn.token, user: "practitioner-01" });
    expect(status(again)).toBe(409);
    expect(view(again).step).toBe("consent");
  });

  it("goes back to authorize when a post without a valid token finds nothing to do", async () => {
    const b = await browser(directStandaloneInput());
    expect((await b.post({ step_token: "x" })).outcome).toMatchObject({ kind: "resume" });
  });

  it("refuses a form of another media type with 415, as authorize does", async () => {
    const b = await browser(stepsInput());
    await b.get();
    const request = new Request(b.url, {
      method: "POST",
      headers: { "content-type": "text/plain", "sec-fetch-site": "same-origin" },
      body: "user=x",
    });
    const result = await serveStepsPost(
      request,
      { kind: "sim", code: b.url.split("/")[4] ?? "" },
      b.ctx,
    );
    expect(result.outcome).toMatchObject({ kind: "authorize", outcome: { status: 415 } });
  });

  it("maps a resume after a POST to 303 See Other (RFC 9700 §4.12)", async () => {
    const b = await browser(directStandaloneInput());
    const response = toStepsResponse(await b.post({ step_token: "x" }), "POST");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("/auth/authorize?");
  });
});

describe("the step directory seam", () => {
  const directory: StepDirectory = {
    practitioners: async () => [
      { value: "practitioner-01", label: "Dr Ada Example" },
      { value: "practitioner-03", label: "Dr Not Named" },
    ],
    ehrs: async () => [{ value: EHR_2, label: "Synthetic Patient Two" }],
    episodes: async () => [{ value: EPISODE_1, label: "Episode one" }],
  };

  it("labels the users the options name from the directory, in the options' order", async () => {
    const b = await browser(stepsInput(), {}, context(T0, new Set(), directory));
    expect(view(await b.get())).toMatchObject({
      choices: [
        { value: "practitioner-01", label: "Dr Ada Example" },
        { value: "practitioner-02", label: "practitioner-02" },
      ],
    });
  });

  it("offers every directory entry when the options name none", async () => {
    const b = await browser(
      stepsInput({ userType: "patient", practitionerIds: [], ehrIds: [] }),
      {},
      context(T0, new Set(), directory),
    );
    expect(view(await b.get())).toMatchObject({
      choices: [{ value: EHR_2, label: "Synthetic Patient Two" }],
    });
  });

  it("lists the episodes of the EHR in context", async () => {
    const b = await browser(
      stepsInput({
        ehrIds: [EHR_1],
        practitionerIds: ["practitioner-01"],
        skipLogin: true,
        skipConsent: true,
      }),
      { scope: "launch/patient launch/episode patient/composition-*.rs" },
      context(T0, EPISODES, directory),
    );
    expect(view(await b.get())).toMatchObject({
      step: "episode-picker",
      choices: [{ value: EPISODE_1, label: "Episode one" }],
    });
  });

  it("renders a directory label as text, never as HTML", async () => {
    const hostile: StepDirectory = {
      ...directory,
      practitioners: async () => [
        { value: "practitioner-01", label: "<img src=x onerror=alert(1)>" },
      ],
    };
    const b = await browser(stepsInput(), {}, context(T0, new Set(), hostile));
    const html = await toStepsResponse(await b.get(), "GET").text();
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
