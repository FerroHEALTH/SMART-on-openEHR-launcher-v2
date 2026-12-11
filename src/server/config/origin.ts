// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";

declare const originBrand: unique symbol;

/**
 * The launcher's external origin, the base of every issuer it hands out.
 *
 * Only {@link parseLauncherOrigin} makes one, so a value read from a request header never
 * stands in for it.
 */
export type LauncherOrigin = string & { readonly [originBrand]: "LauncherOrigin" };

/**
 * Why `LAUNCHER_ORIGIN` was refused.
 *
 * - `missing`: unset or empty.
 * - `not-a-url`: not an absolute URL.
 * - `scheme`: not `https`, and not `http` on a loopback host.
 * - `not-an-origin`: carries user info, a path, a query or a fragment, or is not written in the
 *   serialized form of its origin (lower-case host, no default port, no trailing slash).
 */
export type OriginProblem =
  | { readonly kind: "missing" }
  | { readonly kind: "not-a-url" }
  | { readonly kind: "scheme"; readonly scheme: string }
  | { readonly kind: "not-an-origin"; readonly expected: string };

/** The loopback host names, as the URL parser serializes them. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The environment variable of the origin. */
export const originEnvironmentSchema = z.object({
  LAUNCHER_ORIGIN: z.string().trim().optional(),
});

/**
 * Parses `LAUNCHER_ORIGIN` as the launcher's external origin.
 *
 * The value must be exactly the serialized origin, so every issuer built from it compares byte
 * for byte with the URL an app fetched discovery from (OpenID Connect Discovery 1.0 §4.3).
 */
export function parseLauncherOrigin(
  env: Readonly<Record<string, string | undefined>>,
): Result<LauncherOrigin, OriginProblem> {
  const value = originEnvironmentSchema.parse(env).LAUNCHER_ORIGIN;
  if (value === undefined || value === "") {
    return err({ kind: "missing" });
  }
  if (!URL.canParse(value)) {
    return err({ kind: "not-a-url" });
  }
  const url = new URL(value);
  // NOTE: OpenID Connect Discovery 1.0 §3 requires an https issuer; http on a loopback host is
  // our own design, so the launcher runs on a developer's machine.
  const httpOnLoopback = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !httpOnLoopback) {
    return err({ kind: "scheme", scheme: url.protocol.slice(0, -1) });
  }
  if (value !== url.origin) {
    return err({ kind: "not-an-origin", expected: url.origin });
  }
  return ok(value as LauncherOrigin);
}

/** Describes an {@link OriginProblem} for the startup error, naming the variable. */
export function describeOriginProblem(problem: OriginProblem): string {
  switch (problem.kind) {
    case "missing":
      return "LAUNCHER_ORIGIN is required: it names the launcher's external origin, such as https://launch.example.org";
    case "not-a-url":
      return "LAUNCHER_ORIGIN is not an absolute URL";
    case "scheme":
      return `LAUNCHER_ORIGIN uses ${problem.scheme}; it must use https, or http on localhost`;
    case "not-an-origin":
      return `LAUNCHER_ORIGIN must be an origin with no path, query, fragment or trailing slash, such as ${problem.expected}`;
  }
}
