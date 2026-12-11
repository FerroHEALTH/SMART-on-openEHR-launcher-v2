// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { consentGroup, describeScope, describeWithheld, joinList } from "@/lib/scopes/describe";
import type { WithheldReason } from "@/lib/scopes/grant";
import { token } from "./helpers";

const say = (scope: string, audience: "practitioner" | "patient" = "practitioner") =>
  describeScope(token(scope), audience);

describe("joinList", () => {
  it.each([
    [[], ""],
    [["read"], "read"],
    [["read", "search"], "read and search"],
    [["create", "read", "update"], "create, read and update"],
  ])("joins %j as %s", (items, text) => {
    expect(joinList(items)).toBe(text);
  });
});

describe("describeScope: resource scopes (SMART on openEHR, Resource Scopes)", () => {
  it("names the letters as verbs, the family and the patient compartment", () => {
    expect(say("patient/composition-*.rs")).toEqual({
      scope: "patient/composition-*.rs",
      summary: "Read and search compositions of any template in the EHR of the patient in context.",
      details: ["The wildcard * matches every template: this is broad access."],
      broad: true,
    });
  });

  it("speaks to a patient about their own EHR", () => {
    expect(say("patient/composition-*.r", "patient").summary).toBe(
      "Read compositions of any template in your own EHR.",
    );
  });

  it("names the user compartment for a practitioner and a patient", () => {
    expect(say("user/composition-*.c").summary).toContain("that you, the practitioner, may access");
    expect(say("user/composition-*.c", "patient").summary).toContain(
      "that you, the patient, may access",
    );
  });

  it("names every letter in cruds order", () => {
    expect(say("user/composition-*.cruds").summary).toMatch(
      /^Create, read, update, delete and search compositions/,
    );
  });

  it("decodes a percent-encoded template id (S1) and is not broad", () => {
    const text = say("patient/composition-Vital%20Signs.v1.r");
    expect(text.summary).toBe(
      "Read compositions of the template “Vital Signs.v1” in the EHR of the patient in context.",
    );
    expect(text.broad).toBe(false);
    expect(text.details).toEqual([]);
  });

  it("names a namespaced id exactly", () => {
    expect(say("user/template-org.openehr::bp.v1.r").summary).toBe(
      "Read the template “org.openehr::bp.v1” that you, the practitioner, may access.",
    );
  });

  it("explains *::name: one name in any namespace (S3)", () => {
    const text = say("user/template-*::bp.v1.r");
    expect(text.summary).toContain("the template named “bp.v1” in any namespace");
    expect(text.broad).toBe(true);
    expect(text.details).toEqual([
      "A * in the id matches any value in that part of the id (namespace::name).",
    ]);
  });

  it("explains namespace::*: any id in one namespace (S3)", () => {
    expect(say("user/template-org.openehr::*.r").summary).toContain(
      "any template in the namespace “org.openehr”",
    );
  });

  it("explains *::*: any namespaced id (S3)", () => {
    expect(say("user/template-*::*.r").summary).toContain(
      "any template whose id has a namespace (namespace::name)",
    );
  });

  it("says aql-* covers stored and ad-hoc queries, and s is run", () => {
    const text = say("patient/aql-*.rs");
    expect(text.summary).toBe(
      "Read and run any stored query and any ad-hoc AQL query in the EHR of the patient in context.",
    );
    expect(text.details[0]).toContain("send its own AQL");
  });

  it("names one stored query", () => {
    expect(say("user/aql-org.openehr::bloodpressure.v1.s").summary).toBe(
      "Run the stored query “org.openehr::bloodpressure.v1” that you, the practitioner, may access.",
    );
  });

  it("calls c on a template an upload", () => {
    expect(say("user/template-*.c").summary).toMatch(/^Upload any template/);
  });

  it("names the system compartment", () => {
    expect(say("system/composition-*.r").summary).toContain("across the whole system");
  });
});

describe("describeScope: launch, identity and refresh scopes", () => {
  it.each([
    ["launch", "Receive the context of this EHR launch"],
    ["launch/patient", "Know which EHR is in context (ehrId)"],
    ["launch/episode", "Know which episode is in context (episodeId)"],
    ["openid", "Know who you are"],
    ["profile", "Read your name"],
    ["offline_access", "Keep access after you close the app"],
    ["online_access", "Keep access while you stay signed in"],
  ])("describes %s", (scope, start) => {
    const text = say(scope);
    expect(text.summary.startsWith(start)).toBe(true);
    expect(text.broad).toBe(false);
  });

  it("tells a patient that launch/patient is their own EHR", () => {
    expect(say("launch/patient", "patient").summary).toBe("Know which EHR is yours (ehrId).");
  });

  it("gives refresh token lifetimes (decision D4)", () => {
    expect(say("offline_access").details[0]).toContain("30 days");
    expect(say("online_access").details[0]).toContain("8 hours");
  });

  it("says the launcher never grants an unsupported scope", () => {
    expect(say("patient/Observation.rs").summary).toContain("never grants");
  });
});

describe("describeWithheld", () => {
  const reasons: readonly WithheldReason[] = [
    "fhir-resource",
    "fhir-launch-context",
    "unknown-launch-context",
    "launch-context-role",
    "fhir-user",
    "extension",
    "unknown",
    "episode-context-not-offered",
    "episode-without-ehr-context",
    "episode-declined-by-options",
    "profile-not-offered",
    "online-access-needs-ehr-launch",
    "online-access-with-offline-access",
    "not-registered",
  ];

  it.each(reasons)("gives a reason for %s", (reason) => {
    expect(describeWithheld(reason).length).toBeGreaterThan(10);
  });

  it("says an episode needs an EHR in context", () => {
    expect(describeWithheld("episode-without-ehr-context")).toContain("no EHR in context");
  });

  it("says the launch options chose no episode", () => {
    expect(describeWithheld("episode-declined-by-options")).toContain("No episode");
  });

  it("names the registration when a scope is not registered", () => {
    expect(describeWithheld("not-registered")).toContain("client registration");
  });
});

describe("consentGroup", () => {
  it.each([
    ["patient/composition-*.rs", "read"],
    ["user/aql-*.s", "read"],
    ["patient/composition-*.crud", "write"],
    ["user/template-*.c", "write"],
    ["launch/patient", "context"],
    ["openid", "context"],
    ["offline_access", "context"],
  ])("puts %s under %s", (scope, group) => {
    expect(consentGroup(token(scope))).toBe(group);
  });
});
