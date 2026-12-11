// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { T0 } from "../../../../tests/fixtures/authorize";
import { EHR_1, EHR_2, EPISODE_1 } from "../../../../tests/fixtures/launch-options";
import { stubStepDirectory } from "../../../../tests/fixtures/step-directory";
import {
  browser,
  codeOf,
  context,
  EPISODES,
  OTHER,
  status,
  stepsInput,
  view,
} from "../../../../tests/fixtures/steps-browser";
import { MARKUP_FOLDER, STUB_EHR } from "../../../../tests/fixtures/stub-cdr";
import type { StepView } from "../../../components/authorize-steps/view";
import { fixedClock } from "../../clock";
import { toStepsResponse } from "./response";
import { CSRF_COOKIE } from "./token";

/** Sign-in and consent skipped: the EHR picker is the only step, over the given EHRs. */
const pickerOnly = (ehrIds: readonly string[]) =>
  stepsInput({
    ehrIds,
    practitionerIds: ["practitioner-01"],
    skipLogin: true,
    skipConsent: true,
  });

const EPISODE_SCOPE = "launch/patient launch/episode patient/composition-*.rs";

function ehrPicker(page: StepView) {
  if (page.step !== "ehr-picker") throw new Error(`expected the EHR picker, got ${page.step}`);
  return page;
}

function episodePicker(page: StepView) {
  if (page.step !== "episode-picker")
    throw new Error(`expected the episode picker, got ${page.step}`);
  return page;
}

describe("the EHR picker reads the CDR (SMART on openEHR, Context Selection)", () => {
  it("lists the EHRs the options name, each with its state on the CDR", async () => {
    const b = await browser(pickerOnly([EHR_1, EHR_2]));
    const page = ehrPicker(view(await b.get()));
    expect(page.named).toBe(true);
    if (!page.list.ok) throw new Error(page.list.problem.message);
    expect(page.list.ehrs.map((ehr) => [ehr.ehrId, ehr.state.kind])).toEqual([
      [EHR_1, "present"],
      [EHR_2, "missing"],
    ]);
  });

  it("lists the whole picker list when the options name no EHR", async () => {
    const b = await browser(pickerOnly([]));
    const page = ehrPicker(view(await b.get()));
    expect(page.named).toBe(false);
    if (!page.list.ok) throw new Error(page.list.problem.message);
    expect(page.list.ehrs.map((ehr) => ehr.ehrId)).toContain(STUB_EHR.discovered);
  });

  it("shows a CDR failure as the list's problem, never as an empty list", async () => {
    const directory = stubStepDirectory(fixedClock(T0), {
      arm: (stub) => stub.failNext("/ehr"),
    });
    const b = await browser(pickerOnly([EHR_1, OTHER]), {}, context(T0, new Set(), directory));
    const page = ehrPicker(view(await b.get()));
    expect(page.list).toMatchObject({ ok: false, problem: { kind: "unexpected-status" } });
  });

  it("refuses an EHR the options name but the CDR does not hold, naming the id", async () => {
    const b = await browser(pickerOnly([EHR_1, EHR_2]));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, ehrId: EHR_2 });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      problem: { entered: EHR_2, message: expect.stringContaining(`no EHR with ehr_id ${EHR_2}`) },
    });
  });

  it("asks for a choice when the list form names none", async () => {
    const b = await browser(pickerOnly([EHR_1, OTHER]));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      problem: { message: "Choose an EHR from the list, or add one by its ehr_id." },
    });
  });

  it("takes an ehr_id typed by hand once the CDR holds it", async () => {
    const b = await browser(pickerOnly([]));
    const page = view(await b.get());
    const grant = await codeOf(
      await b.post({ step_token: page.token, typedEhrId: STUB_EHR.typedOnly }),
    );
    expect(grant.ehrId).toBe(STUB_EHR.typedOnly);
  });

  it("shows a refused typed ehr_id at the typed field, keeping what was typed", async () => {
    const b = await browser(pickerOnly([]));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, typedEhrId: "not-a-uuid" });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      problem: { entered: "not-a-uuid", typed: true, message: expect.stringContaining("UUID") },
    });
  });

  it("refuses a typed ehr_id the CDR does not hold", async () => {
    const b = await browser(pickerOnly([]));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, typedEhrId: EHR_2 });
    expect(status(result)).toBe(400);
  });
});

describe("GET with the page's own step token: search, filter, sort and page", () => {
  /** Signs in and consents, so the EHR picker carries progress a fresh GET would lose. */
  async function atPicker() {
    const b = await browser(stepsInput({ ehrIds: [] }));
    const signIn = view(await b.get());
    const consent = view(await b.post({ step_token: signIn.token, user: "practitioner-01" }));
    const picker = view(await b.post({ step_token: consent.token, decision: "approve" }));
    return { b, picker: ehrPicker(picker) };
  }

  it("keeps the steps done and applies the browse parameters", async () => {
    const { b, picker } = await atPicker();
    const page = ehrPicker(
      view(
        await b.get({
          step_token: picker.token,
          ehr_query: "teun",
          ehr_sort: "-age",
          ehr_status: "not-modifiable",
        }),
      ),
    );
    expect(page.done).toEqual(["sign-in", "consent"]);
    expect(page.browse).toMatchObject({
      filters: { query: "teun", status: "not-modifiable" },
      sort: { key: "age", direction: "descending" },
    });
    expect(page.notice).toBeUndefined();
  });

  it("links to itself with the authorize parameters and a fresh step token", async () => {
    const { picker } = await atPicker();
    const fields = new Map(picker.self.fields);
    expect(fields.get("client_id")).toBe("my-app");
    expect(fields.get("step_token")).toBe(picker.token);
    expect(picker.self.path).toMatch(/\/auth\/steps$/);
  });

  it("settles nothing: a later post with the new token still needs the EHR", async () => {
    const { b, picker } = await atPicker();
    const again = ehrPicker(view(await b.get({ step_token: picker.token })));
    const grant = await codeOf(await b.post({ step_token: again.token, ehrId: EHR_1 }));
    expect(grant).toMatchObject({ sub: "practitioner-01", ehrId: EHR_1 });
  });

  it("names a browse parameter the picker does not offer and shows every EHR", async () => {
    const { b, picker } = await atPicker();
    const page = ehrPicker(view(await b.get({ step_token: picker.token, ehr_sex: "x" })));
    expect(page.browseProblem).toBe("ehr_sex");
    expect(page.browse.filters.sex).toBe("any");
  });

  it("ignores a step token bound to another CSRF cookie and starts again with a notice", async () => {
    const { b, picker } = await atPicker();
    b.jar.set(CSRF_COOKIE, "A".repeat(43));
    const page = view(await b.get({ step_token: picker.token }));
    // The session keeps the sign-in and the consent; the token's own progress is dropped.
    expect(page.step).toBe("ehr-picker");
    expect(page.done).toEqual([]);
    expect(page.notice).toContain("expired or did not come from this page");
  });

  it("never hands a browse parameter or the token to the authorize checks", async () => {
    const { b, picker } = await atPicker();
    const page = view(await b.get({ step_token: picker.token, ehr_page: "2" }));
    expect(page.action).not.toContain("step_token");
    expect(page.action).not.toContain("ehr_page");
  });
});

describe("the episode picker checks the EHR's directory (SMART on openEHR, Episode Context)", () => {
  const episodeOnly = (ehrId: string) =>
    stepsInput({
      ehrIds: [ehrId],
      practitionerIds: ["practitioner-01"],
      skipLogin: true,
      skipConsent: true,
    });

  it("lists the episodes of the EHR in context, labelled from the fixture", async () => {
    const b = await browser(episodeOnly(EHR_1), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = episodePicker(view(await b.get()));
    expect(page.ehr).toEqual({ value: EHR_1, label: "Lotte Brandsma", detail: "patient-01" });
    if (page.list?.ok !== true) throw new Error("the episodes were not read");
    expect(page.list.episodes.map((e) => [e.episodeId, e.label])).toEqual([
      [EPISODE_1, "Cardiology outpatient episode"],
      ["episodes/episode-2", null],
    ]);
  });

  it("picks a listed episode", async () => {
    const b = await browser(episodeOnly(EHR_1), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = view(await b.get());
    const grant = await codeOf(
      await b.post({ step_token: page.token, episode: "path:episodes/episode-2" }),
    );
    expect(grant).toMatchObject({ ehrId: EHR_1, episodeId: "episodes/episode-2" });
  });

  it("refuses a path that is no folder of the EHR's directory", async () => {
    const b = await browser(episodeOnly(EHR_1), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, episodeId: "episodes/episode-9" });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      problem: {
        typed: true,
        message: expect.stringContaining("has no folder at the path episodes/episode-9"),
      },
    });
  });

  it("refuses a forged list value the same way", async () => {
    const b = await browser(episodeOnly(EHR_1), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, episode: "path:episodes/forged" });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({ problem: { entered: "episodes/forged" } });
  });

  it("asks for a choice when the list form names none", async () => {
    const b = await browser(episodeOnly(EHR_1), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = view(await b.get());
    const result = await b.post({ step_token: page.token, episode: "episodes/episode-1" });
    expect(status(result)).toBe(400);
    expect(view(result)).toMatchObject({
      problem: { message: "Choose an episode, or No episode." },
    });
  });

  it("takes any path for an EHR without a directory, as an opaque id", async () => {
    const b = await browser(episodeOnly(OTHER), { scope: EPISODE_SCOPE }, context(T0, EPISODES));
    const page = view(await b.get());
    const grant = await codeOf(await b.post({ step_token: page.token, episodeId: "visit-7" }));
    expect(grant).toMatchObject({ ehrId: OTHER, episodeId: "visit-7" });
  });

  it("renders a folder name with markup as text, never as HTML", async () => {
    const b = await browser(
      episodeOnly(STUB_EHR.markup),
      { scope: EPISODE_SCOPE },
      context(T0, EPISODES),
    );
    const html = await toStepsResponse(await b.get(), "GET").text();
    expect(html).not.toContain(MARKUP_FOLDER);
    expect(html).toContain("&lt;img src=x");
    expect(html).not.toContain("<script");
  });
});

describe("the sign-in and consent pages label people from the fixture", () => {
  it("renders a fixture name with markup as text, never as HTML", async () => {
    const b = await browser(
      stepsInput({ userType: "patient", practitionerIds: [], ehrIds: [STUB_EHR.markup] }),
    );
    const html = await toStepsResponse(await b.get(), "GET").text();
    expect(html).toContain("&lt;b&gt;Markup&lt;/b&gt;");
    expect(html).not.toContain("<b>Markup</b>");
    expect(html).not.toContain("<script>document.title");
  });

  it("offers every fixture patient when the options name none", async () => {
    const b = await browser(stepsInput({ userType: "patient", practitionerIds: [], ehrIds: [] }));
    const page = view(await b.get());
    if (page.step !== "sign-in") throw new Error("expected the sign-in page");
    expect(page.choices.map((c) => c.label)).toContain("Lotte Brandsma");
  });

  it("names the EHR in context on the consent page when the options name one", async () => {
    const b = await browser(
      stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"], ehrIds: [EHR_1] }),
    );
    expect(view(await b.get())).toMatchObject({
      step: "consent",
      user: { value: "practitioner-01", label: "Maren Okafor" },
      ehr: { value: EHR_1, label: "Lotte Brandsma" },
    });
  });

  it("groups the granted scopes by what they allow", async () => {
    const b = await browser(
      stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"], ehrIds: [EHR_1] }),
    );
    const page = view(await b.get());
    if (page.step !== "consent") throw new Error("expected the consent page");
    expect(page.granted.map((g) => [g.scope, g.group])).toEqual([
      ["launch/patient", "context"],
      ["openid", "context"],
      ["patient/composition-*.rs", "read"],
    ]);
  });
});
