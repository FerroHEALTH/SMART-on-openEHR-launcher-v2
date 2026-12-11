// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import type { LauncherOrigin } from "../config/origin";

declare const issuerBrand: unique symbol;

/**
 * An issuer the launcher hands out as `iss`: its origin, or its origin with a `/sim/{code}`
 * segment.
 *
 * Only {@link plainIssuer} and {@link simIssuer} make one, so every endpoint and the
 * `org.openehr.rest` base hang under an issuer the launcher built.
 */
export type Issuer = string & { readonly [issuerBrand]: "Issuer" };

/** The most octets a launch options code may hold (`/sim/{code}`); our own size budget. */
export const SIM_CODE_MAX_OCTETS = 3072;

/**
 * The shape of a `/sim/{code}` segment: a compact JWE with `alg` `dir`, whose encrypted key is
 * empty (RFC 7516 §7.1), within the size budget.
 *
 * Every character is unreserved (RFC 3986 §2.3), so the issuer built from the segment is the
 * URL the app fetched, byte for byte.
 */
export const simCodeSchema = z
  .string()
  .max(SIM_CODE_MAX_OCTETS, `the launch options code exceeds ${SIM_CODE_MAX_OCTETS} octets`)
  .regex(
    /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    "the launch options code is not a compact JWE",
  );

/** The issuer of the default launch: the launcher's origin. */
export function plainIssuer(origin: LauncherOrigin): Issuer {
  return origin as string as Issuer;
}

/** The issuer of a launch with chosen options: `{origin}/sim/{code}`. */
export function simIssuer(origin: LauncherOrigin, code: string): Issuer {
  return `${origin}/sim/${simCodeSchema.parse(code)}` as Issuer;
}

/** The base of the launcher's openEHR ITS-REST proxy under an issuer (`org.openehr.rest`). */
export function openehrRestBase(issuer: Issuer): string {
  return `${issuer}/openehr/rest/v1`;
}

/** The path of the UserInfo endpoint under an issuer. */
export const USERINFO_PATH = "/auth/userinfo";

/**
 * The UserInfo endpoint of an issuer (OpenID Connect Core 1.0 §5.3), the second audience of an
 * access token that carries `openid`.
 */
export function userinfoEndpoint(issuer: Issuer): string {
  return `${issuer}${USERINFO_PATH}`;
}
