// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  locationQuery,
  T0,
} from "../../../../tests/fixtures/authorize";
import { EHR_1, EHR_2, EPISODE_1, ehrLaunchInput } from "../../../../tests/fixtures/launch-options";
import { STEP_FIXTURE, stubStepDirectory } from "../../../../tests/fixtures/step-directory";
import {
  Browser,
  browser,
  codeOf,
  context,
  EPISODES,
  h,
  OTHER,
  params,
  status,
  stepsInput,
  view,
} from "../../../../tests/fixtures/steps-browser";
import { STUB_EHR } from "../../../../tests/fixtures/stub-cdr";
import { fixedClock } from "../../clock";
import { unlistedPatientSub } from "../../demo/people";
import { toStepsResponse } from "./response";
import { serveStepsPost } from "./steps";
import { CSRF_COOKIE, STEP_TOKEN_LIFETIME_SECONDS } from "./token";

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
        { value: "practitioner-01", label: "Maren Okafor", detail: "General practitioner" },
        { value: "practitioner-02", label: "Daan Leeuwerik", detail: "Specialist nurse" },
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
    expect(html).toContain(
      "Synthetic data, tokens signed with sandbox keys; never use it with real patient data or against a production system.",
    );
    expect(html).toContain("Step 1 of 3");
    expect(html).toContain("Simulated");
    // A simulated step stands in for an EHR's screen, so it carries no launcher footer (#184).
    expect(html).not.toContain("<footer");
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
    expect(consent).toMatchObject({
      step: "consent",
      user: { value: "practitioner-02", label: "Daan Leeuwerik" },
      done: ["sign-in"],
    });

    const picker = view(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(picker).toMatchObject({ step: "ehr-picker", done: ["sign-in", "consent"] });

    const grant = await codeOf(await b.post({ step_token: picker.token, ehrId: OTHER }));
    expect(grant).toMatchObject({ sub: "practitioner-02", ehrId: OTHER, auth_time: T0 });
    expect(grant.scope).toBe("launch/patient openid patient/composition-*.rs");
  });

  it("signs a deceased patient in and names them on the consent page as any other", async () => {
    const b = await browser(
      stepsInput({
        userType: "patient",
        practitionerIds: [],
        ehrIds: [STUB_EHR.deceasedInfant],
      }),
    );
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({
      step: "sign-in",
      choices: [{ value: STUB_EHR.deceasedInfant, label: "Sanne Kuipers" }],
    });
    const consent = view(await b.post({ step_token: signIn.token, user: STUB_EHR.deceasedInfant }));
    expect(consent).toMatchObject({
      step: "consent",
      user: { value: STUB_EHR.deceasedInfant, label: "Sanne Kuipers" },
      ehr: { value: STUB_EHR.deceasedInfant, label: "Sanne Kuipers" },
    });
    const grant = await codeOf(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(grant).toMatchObject({ sub: "patient-12", ehrId: STUB_EHR.deceasedInfant });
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

  it("signs a patient in as their own EHR, with the fixture's id as sub, and needs no EHR picker", async () => {
    const b = await browser(stepsInput({ userType: "patient", practitionerIds: [] }));
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({ step: "sign-in", userType: "patient" });
    const consent = view(await b.post({ step_token: signIn.token, user: OTHER }));
    expect(consent.remaining).toEqual(["consent"]);
    expect(consent).toMatchObject({
      user: { value: OTHER, label: "Teun Velsink" },
      ehr: { value: OTHER, label: "Teun Velsink" },
    });
    expect(
      await codeOf(await b.post({ step_token: consent.token, decision: "approve" })),
    ).toMatchObject({
      sub: "patient-08",
      ehrId: OTHER,
    });
  });

  it("signs a patient in as an EHR the fixture does not list, with a derived sub", async () => {
    const b = await browser(
      stepsInput({ userType: "patient", practitionerIds: [], ehrIds: [EHR_2] }),
    );
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({ choices: [{ value: EHR_2, label: EHR_2 }] });
    const consent = view(await b.post({ step_token: signIn.token, user: EHR_2 }));
    expect(
      await codeOf(await b.post({ step_token: consent.token, decision: "approve" })),
    ).toMatchObject({ sub: unlistedPatientSub(EHR_2), ehrId: EHR_2 });
  });

  it("offers a typed id when neither the options nor the fixture name a user", async () => {
    const directory = stubStepDirectory(fixedClock(T0), {
      fixture: { ...STEP_FIXTURE, practitioners: [] },
    });
    const b = await browser(
      stepsInput({ practitionerIds: [], ehrIds: [EHR_1] }),
      {},
      context(T0, new Set(), directory),
    );
    const signIn = view(await b.get());
    expect(signIn).toMatchObject({ choices: [] });
    const consent = view(await b.post({ step_token: signIn.token, user: "dr-typed" }));
    expect(consent).toMatchObject({ user: { value: "dr-typed", label: "dr-typed" } });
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
    expect(picker).toMatchObject({
      step: "episode-picker",
      ehr: { value: EHR_1, label: "Lotte Brandsma" },
    });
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

  it("is skipped, and consent names launch/episode as withheld, when the options choose No episode", async () => {
    const b = await browser(
      stepsInput({
        ehrIds: [EHR_1],
        skipLogin: true,
        practitionerIds: ["practitioner-01"],
        episodeMode: "none",
      }),
      { scope: EPISODE_SCOPE },
      context(T0, EPISODES),
    );
    const consent = view(await b.get());
    expect(consent).toMatchObject({ step: "consent", remaining: ["consent"] });
    if (consent.step !== "consent") return;
    expect(consent.withheld).toEqual([
      { scope: "launch/episode", reason: expect.stringContaining("choose No episode") },
    ]);
    const grant = await codeOf(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(grant.scope).not.toContain("launch/episode");
    expect(grant).toMatchObject({ ehrId: EHR_1 });
    expect(grant.episodeId).toBeUndefined();
  });

  it("shows the episode picker after consent when the options ask during the launch", async () => {
    const b = await browser(
      stepsInput({
        ehrIds: [EHR_1],
        skipLogin: true,
        practitionerIds: ["practitioner-01"],
        episodeMode: "ask",
      }),
      { scope: EPISODE_SCOPE },
      context(T0, EPISODES),
    );
    const consent = view(await b.get());
    expect(consent).toMatchObject({ step: "consent", remaining: ["consent", "episode-picker"] });
    if (consent.step !== "consent") return;
    expect(consent.withheld).toEqual([]);
    const picker = view(await b.post({ step_token: consent.token, decision: "approve" }));
    expect(picker).toMatchObject({ step: "episode-picker" });
  });

  it("continues without an episode", async () => {
    const b = await browser(episodeOnly(), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const picker = view(await b.get());
    const grant = await codeOf(await b.post({ step_token: picker.token, episode: "none" }));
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
    const other = STUB_EHR.discovered;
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

  it("refuses a form from the same site but another origin (Fetch Metadata §2.3)", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post(
      { step_token: signIn.token, user: "practitioner-01" },
      { "sec-fetch-site": "same-site" },
    );
    expect(result.outcome).toMatchObject({ kind: "refused" });
    expect(toStepsResponse(result, "POST").status).toBe(403);
  });

  it("refuses a form with Origin: null from another site", async () => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post(
      { step_token: signIn.token, user: "practitioner-01" },
      { "sec-fetch-site": "cross-site", origin: "null" },
    );
    expect(result.outcome).toMatchObject({ kind: "refused" });
  });

  it.each([
    [
      "Sec-Fetch-Site: none, a reload or the user's own action (Fetch Metadata §4.3)",
      {
        "sec-fetch-site": "none",
      },
    ],
    [
      "Origin: null, which the page's own no-referrer policy sends",
      {
        "sec-fetch-site": "same-origin",
        origin: "null",
      },
    ],
    ["Origin: null without Fetch Metadata", { origin: "null" }],
  ])("accepts a form with %s and a valid step token", async (_name, headers) => {
    const b = await browser(stepsInput());
    const signIn = view(await b.get());
    const result = await b.post({ step_token: signIn.token, user: "practitioner-01" }, headers);
    expect(status(result)).toBe(200);
    expect(view(result).step).toBe("consent");
  });

  it.each([
    ["Sec-Fetch-Site: none", { "sec-fetch-site": "none" }],
    ["Origin: null", { origin: "null" }],
  ])(
    "refuses a form with %s whose step token is bound to another CSRF cookie",
    async (_name, headers) => {
      const b = await browser(stepsInput());
      const signIn = view(await b.get());
      b.jar.set(CSRF_COOKIE, "A".repeat(43));
      const result = await b.post({ step_token: signIn.token, user: "practitioner-01" }, headers);
      expect(status(result)).toBe(403);
    },
  );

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
