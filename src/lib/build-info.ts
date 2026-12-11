// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "./result";

/** The launcher's source repository, which every build link points into. */
export const REPOSITORY_URL = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";

/**
 * Which build of the launcher is running.
 *
 * A `release` version names a published tag; any other build is `development`. A revision is
 * `unknown` when the build could not tell its commit, never a guess.
 */
export interface BuildInfo {
  readonly version:
    | { readonly kind: "release"; readonly version: string }
    | { readonly kind: "development" };
  readonly revision:
    | { readonly kind: "known"; readonly sha: string }
    | { readonly kind: "unknown" };
}

/** The raw values a build hands over, before {@link parseBuildInfo} checks them. */
export interface BuildInfoInput {
  readonly version: string | undefined;
  readonly revision: string | undefined;
}

/**
 * Why a version or revision was refused.
 *
 * - `version`: neither a release version (`1.2.3`, `v1.2.3`, `1.2.3-rc.1`) nor a build label
 *   such as `dev` or `ci`.
 * - `revision`: neither a full lower-case git object id (40 or 64 hex digits) nor `unknown`.
 */
export type BuildInfoProblem =
  | { readonly kind: "version"; readonly value: string }
  | { readonly kind: "revision"; readonly value: string };

// NOTE: SemVer 2.0.0 §2 and §9 (https://semver.org/spec/v2.0.0.html); build metadata is refused
// because a release tag never carries it.
const RELEASE_VERSION =
  /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/;
const BUILD_LABEL = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The version `package.json` carries before the first release cut; no tag names it. */
const UNRELEASED_VERSION = "0.0.0";

/**
 * Parses the version and revision a build reports.
 *
 * An empty or missing version is a development build and an empty, missing or `unknown`
 * revision is unknown; any other value that does not parse is refused.
 */
export function parseBuildInfo(input: BuildInfoInput): Result<BuildInfo, BuildInfoProblem> {
  const versionText = input.version?.trim() ?? "";
  const revisionText = input.revision?.trim() ?? "";

  let version: BuildInfo["version"];
  const release = RELEASE_VERSION.exec(versionText)?.[1];
  if (release !== undefined && release !== UNRELEASED_VERSION) {
    version = { kind: "release", version: release };
  } else if (
    versionText === "" ||
    release === UNRELEASED_VERSION ||
    BUILD_LABEL.test(versionText)
  ) {
    version = { kind: "development" };
  } else {
    return err({ kind: "version", value: versionText });
  }

  let revision: BuildInfo["revision"];
  if (revisionText === "" || revisionText === "unknown") {
    revision = { kind: "unknown" };
  } else if (GIT_OBJECT_ID.test(revisionText)) {
    revision = { kind: "known", sha: revisionText };
  } else {
    return err({ kind: "revision", value: revisionText });
  }

  return ok({ version, revision });
}

/** Describes a {@link BuildInfoProblem} for the startup error, naming the variable to fix. */
export function describeBuildInfoProblem(problem: BuildInfoProblem): string {
  switch (problem.kind) {
    case "version":
      return `LAUNCHER_VERSION \`${problem.value}\` is neither a release version such as 0.2.0 nor a build label such as dev`;
    case "revision":
      return `LAUNCHER_REVISION \`${problem.value}\` is neither a full git commit SHA nor unknown`;
  }
}

/** Returns the page of a commit on GitHub. */
export function commitUrl(sha: string): string {
  return `${REPOSITORY_URL}/commit/${sha}`;
}

/** Returns the release page of a version's tag on GitHub. */
export function releaseUrl(version: string): string {
  return `${REPOSITORY_URL}/releases/tag/v${version}`;
}

/** Returns the first 8 hex digits of a commit SHA, the form the footer shows. */
export function shortSha(sha: string): string {
  return sha.slice(0, 8);
}
