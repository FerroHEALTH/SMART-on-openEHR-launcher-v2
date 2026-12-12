// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The README's two conformance badges, shields.io endpoint badges
// (https://shields.io/badges/endpoint-badge) computed from the expected-results files the
// conformance lanes hold the launcher to. scripts/conformance/write-badges.ts writes them under
// conformance/badges/, and tests/unit/conformance-badges.test.ts fails when a committed badge
// differs from what the files compute. No specification governs the badges: our own design,
// after FerroHEALTH/FerroSMART's scripts/checks/conformance.sh, relicensed Apache-2.0 by its owner.

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The counts of one lane, each defined in docs/conformance.md. */
export interface LaneCounts {
  /** Every OpenID Foundation module, or every Inferno test (groups are not counted). */
  readonly total: number;
  /** The rows whose only possible result is PASSED (OpenID Foundation) or `pass` (Inferno). */
  readonly passed: number;
  /** The rows whose kind is `deviation`. */
  readonly deviations: number;
  /** The rows the tool skipped (SKIPPED, `skip`) or omitted (`omit`). */
  readonly skipped: number;
  /** The OpenID Foundation modules the suite holds for a person to review. */
  readonly review: number;
  /** The rows a launcher bug explains (kind `#N`). */
  readonly bugs: number;
}

/** A shields.io endpoint badge. */
export interface Badge {
  readonly schemaVersion: 1;
  readonly label: string;
  readonly message: string;
  readonly color: "brightgreen" | "yellow" | "red";
}

/** The badges, by the file name each has under conformance/badges/. */
export const BADGE_FILES = {
  oidf: "openid-connect-op.json",
  inferno: "inferno-smart-2-2.json",
} as const;

/** The rows of a tab-separated expected-results file, without its comments and blank lines. */
function tsvRows(text: string): string[][] {
  return text
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split("\t"));
}

/** Counts oidf/expected.tsv: plan, module, result (`A|B` when it races), kind, reason. */
export function countOidf(expectedTsv: string): LaneCounts {
  const rows = tsvRows(expectedTsv);
  const results = (row: string[]) => (row[2] ?? "").split("|");
  return {
    total: rows.length,
    passed: rows.filter((row) => results(row).every((result) => result === "PASSED")).length,
    deviations: rows.filter((row) => row[3] === "deviation").length,
    skipped: rows.filter((row) => results(row).includes("SKIPPED")).length,
    review: rows.filter((row) => results(row).includes("REVIEW")).length,
    bugs: rows.filter((row) => /^#\d+$/.test(row[3] ?? "")).length,
  };
}

interface InfernoResult {
  readonly test_id?: string;
  readonly result: string;
}

/** Counts the tests of inferno/smart_stu2_2_expected.json, with the kinds of inferno/exceptions.tsv. */
export function countInferno(expectedJson: string, exceptionsTsv: string): LaneCounts {
  const tests = (JSON.parse(expectedJson) as InfernoResult[]).filter((entry) => entry.test_id);
  const kinds = tsvRows(exceptionsTsv).map((row) => row[1] ?? "");
  return {
    total: tests.length,
    passed: tests.filter((test) => test.result === "pass").length,
    deviations: kinds.filter((kind) => kind === "deviation").length,
    skipped: tests.filter((test) => test.result === "skip" || test.result === "omit").length,
    review: 0,
    bugs: kinds.filter((kind) => /^#\d+$/.test(kind)).length,
  };
}

/** The badge of a lane: `passed/total passed, K deviations`, coloured by the share that passes. */
export function badge(label: string, counts: LaneCounts): Badge {
  const noun = counts.deviations === 1 ? "deviation" : "deviations";
  let color: Badge["color"] = "yellow";
  if (counts.passed === counts.total) color = "brightgreen";
  else if (counts.passed === 0) color = "red";
  return {
    schemaVersion: 1,
    label,
    message: `${counts.passed}/${counts.total} passed, ${counts.deviations} ${noun}`,
    color,
  };
}

/** Reads the expected-results files under the repository root and computes both lanes. */
export function laneCounts(root: string): { oidf: LaneCounts; inferno: LaneCounts } {
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  return {
    oidf: countOidf(read("oidf/expected.tsv")),
    inferno: countInferno(
      read("inferno/smart_stu2_2_expected.json"),
      read("inferno/exceptions.tsv"),
    ),
  };
}

/** The content of each badge file, keyed by its file name under conformance/badges/. */
export function renderBadges(root: string): Record<string, string> {
  const counts = laneCounts(root);
  const json = (value: Badge) => `${JSON.stringify(value, null, 2)}\n`;
  return {
    [BADGE_FILES.oidf]: json(badge("OpenID Connect OP", counts.oidf)),
    [BADGE_FILES.inferno]: json(badge("Inferno SMART 2.2", counts.inferno)),
  };
}
