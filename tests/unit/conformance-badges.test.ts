// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BADGE_FILES,
  badge,
  countInferno,
  countOidf,
  laneCounts,
  renderBadges,
} from "../../scripts/conformance/badges.ts";

const read = (path: string) => readFileSync(path, "utf8");
const counts = laneCounts(".");
const pages = {
  guide: read("docs/conformance.md"),
  site: read("website/src/content/docs/project/conformance.md"),
};

/** The ids the expected files mark as a deviation, for each lane. */
function deviationIds(): string[] {
  const rows = (text: string) =>
    text
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => line.split("\t"));
  return [
    ...rows(read("oidf/expected.tsv"))
      .filter((row) => row[3] === "deviation")
      .map((row) => row[1] ?? ""),
    ...rows(read("inferno/exceptions.tsv"))
      .filter((row) => row[1] === "deviation")
      .map((row) => (row[0] ?? "").split("-").at(-1) ?? ""),
  ];
}

describe("the conformance badges", () => {
  it("match the expected-results files (run node scripts/conformance/write-badges.ts)", () => {
    for (const [file, content] of Object.entries(renderBadges("."))) {
      expect(read(`conformance/badges/${file}`), file).toBe(content);
    }
  });

  it("are the README's badges, under the self-test caption", () => {
    const readme = read("README.md");
    expect(readme).toContain("Self-tested; not a certification");
    for (const file of Object.values(BADGE_FILES)) {
      expect(readme).toContain(
        encodeURIComponent(
          `https://raw.githubusercontent.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/main/conformance/badges/${file}`,
        ),
      );
    }
  });

  it("count a racing module as passed only when every result it can end in is PASSED", () => {
    const tsv =
      "# comment\np\ta\tPASSED\t-\t\np\tb\tPASSED|WARNING\tdeviation\tr\np\tc\tSKIPPED\t-\tr\n";
    expect(countOidf(tsv)).toEqual({
      total: 3,
      passed: 1,
      deviations: 1,
      skipped: 1,
      review: 0,
      bugs: 0,
    });
  });

  it("count Inferno tests and not their groups", () => {
    const json = JSON.stringify([
      { test_id: "a", result: "pass" },
      { test_id: "b", result: "fail" },
      { test_id: "c", result: "omit" },
      { test_group_id: "g", result: "fail" },
    ]);
    expect(countInferno(json, "# comment\nb\tdeviation\tr\nc\tomitted\tr\n")).toMatchObject({
      total: 3,
      passed: 1,
      deviations: 1,
      skipped: 1,
    });
  });

  it("colour a badge by the share that passes and say deviation once for one", () => {
    const base = { total: 2, deviations: 1, skipped: 0, review: 0, bugs: 0 };
    expect(badge("x", { ...base, passed: 2 })).toMatchObject({
      color: "brightgreen",
      message: "2/2 passed, 1 deviation",
    });
    expect(badge("x", { ...base, passed: 1 }).color).toBe("yellow");
    expect(badge("x", { ...base, passed: 0 }).color).toBe("red");
  });
});

describe("the conformance pages", () => {
  it.each(Object.entries(pages))("state the counts the badges show (%s)", (_name, text) => {
    const flat = text.replaceAll(/\s+/g, " ");
    const { oidf, inferno } = counts;
    expect(flat).toContain(`${oidf.passed} of ${oidf.total} modules pass`);
    expect(flat).toContain(`${oidf.deviations} are deviations`);
    expect(flat).toContain(`${inferno.passed} of ${inferno.total} tests pass`);
    expect(flat).toContain(`${inferno.deviations} are deviations`);
  });

  it("explain every deviation on the site page", () => {
    for (const id of deviationIds()) expect(pages.site, id).toContain(`\`${id}\``);
  });

  it.each(Object.entries(pages))("claim no certification (%s)", (_name, text) => {
    expect(text).not.toMatch(/\b(certified|compliant|conformant)\b/i);
  });
});
