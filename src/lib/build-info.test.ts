// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  commitUrl,
  describeBuildInfoProblem,
  parseBuildInfo,
  releaseUrl,
  shortSha,
} from "./build-info";

const SHA1 = "64374254a1b2c3d4e5f60718293a4b5c6d7e8f90";
const SHA256 = "a".repeat(64);

describe("parseBuildInfo", () => {
  it("reads a release version and a known commit", () => {
    expect(parseBuildInfo({ version: "0.2.0", revision: SHA1 })).toEqual({
      ok: true,
      value: {
        version: { kind: "release", version: "0.2.0" },
        revision: { kind: "known", sha: SHA1 },
      },
    });
  });

  it.each([
    ["v1.4.2", "1.4.2"],
    ["1.0.0-rc.1", "1.0.0-rc.1"],
    [" 2.10.3 ", "2.10.3"],
  ])("reads the release version %s as %s (SemVer 2.0.0 §2, §9)", (input, version) => {
    const parsed = parseBuildInfo({ version: input, revision: SHA256 });
    expect(parsed.ok && parsed.value.version).toEqual({ kind: "release", version });
  });

  it.each(["dev", "ci", "main", "0.0.0", "", undefined])(
    "reads the version %s as a development build",
    (version) => {
      const parsed = parseBuildInfo({ version, revision: SHA1 });
      expect(parsed.ok && parsed.value.version).toEqual({ kind: "development" });
    },
  );

  it.each(["unknown", "", "  ", undefined])("reads the revision %s as unknown", (revision) => {
    const parsed = parseBuildInfo({ version: "dev", revision });
    expect(parsed.ok && parsed.value.revision).toEqual({ kind: "unknown" });
  });

  it("accepts a SHA-256 object id", () => {
    const parsed = parseBuildInfo({ version: "dev", revision: SHA256 });
    expect(parsed.ok && parsed.value.revision).toEqual({ kind: "known", sha: SHA256 });
  });

  it.each(["1.2", "01.2.3", "1.2.3+build.5", "-dev", "two words"])(
    "refuses the version %s",
    (version) => {
      expect(parseBuildInfo({ version, revision: SHA1 })).toEqual({
        ok: false,
        error: { kind: "version", value: version },
      });
    },
  );

  it.each(["6437425", SHA1.toUpperCase(), `${SHA1}0`, "HEAD"])(
    "refuses the revision %s, never guessing a commit",
    (revision) => {
      expect(parseBuildInfo({ version: "dev", revision })).toEqual({
        ok: false,
        error: { kind: "revision", value: revision },
      });
    },
  );
});

describe("describeBuildInfoProblem", () => {
  it("names LAUNCHER_VERSION for a refused version", () => {
    expect(describeBuildInfoProblem({ kind: "version", value: "1.2" })).toContain(
      'LAUNCHER_VERSION "1.2"',
    );
  });

  it("names LAUNCHER_REVISION for a refused revision", () => {
    expect(describeBuildInfoProblem({ kind: "revision", value: "HEAD" })).toContain(
      'LAUNCHER_REVISION "HEAD"',
    );
  });
});

describe("the build links", () => {
  it("links a release to the release page of its v tag", () => {
    expect(releaseUrl("0.2.0")).toBe(
      "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/releases/tag/v0.2.0",
    );
  });

  it("links a commit to its page with the full SHA", () => {
    expect(commitUrl(SHA1)).toBe(
      `https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2/commit/${SHA1}`,
    );
  });

  it("shortens a SHA to 8 hex digits", () => {
    expect(shortSha(SHA1)).toBe("64374254");
  });
});
