// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { LOOPBACK_HOSTS } from "../loopback";
import { err, ok, type Result } from "../result";

/**
 * The `client_id` the sample app sends. It is an open client of the launcher, so a launch whose
 * options register a client of their own needs the developer's app instead.
 */
export const SAMPLE_APP_CLIENT_ID = "sample-app";

/** The paths of the sample app's pages on the launcher. */
export const SAMPLE_APP_PATHS = {
  launch: "/sample-app/launch",
  callback: "/sample-app/callback",
  app: "/sample-app",
} as const;

/** How the app was started: with a `launch` value from the EHR, or on its own. */
export type SampleLaunchKind = "ehr" | "standalone";

/**
 * Returns the scopes the sample app asks for.
 *
 * It asks for an episode and a refresh token too, so it can show both. Its AQL scope is
 * `user/aql-*.rs`, so the stored query and the AQL a developer types run as written. Under
 * `patient/aql-*.rs` the proxy runs only a query it can show reads the EHR in context: the
 * stored query call, `GET /query/{name}?ehr_id=`, binds no AQL parameter with `ehr_id` (ITS-REST
 * 1.1.0 `docs/query/Request.md`, "About the ehr_id parameter"), so a stored query over
 * `$ehr_id`, like any population query, would be refused with 403.
 */
export function sampleAppScope(kind: SampleLaunchKind): string {
  // NOTE: SMART App Launch 2.2, "Scopes for requesting context data": `launch` in an EHR launch,
  // `launch/patient` to ask for an EHR in a standalone launch.
  const context = kind === "ehr" ? "launch" : "launch/patient";
  // NOTE: SMART on openEHR, "Experimental: Episode Context": `launch/episode`; SMART App
  // Launch 2.2, "Scopes for requesting a refresh token": `offline_access` in either launch.
  return `${context} launch/episode openid profile offline_access patient/composition-*.r user/aql-*.rs`;
}

/** Returns the sample app's redirect URI on the launcher at `origin`. */
export function sampleAppRedirectUri(origin: string): string {
  return `${origin}${SAMPLE_APP_PATHS.callback}`;
}

/** Returns the sample app's launch URL on the launcher at `origin`. */
export function sampleAppLaunchUrl(origin: string): string {
  return `${origin}${SAMPLE_APP_PATHS.launch}`;
}

/** Whether a URL is `http` on a loopback host, the one place the sample app allows plain HTTP. */
export function isLoopbackHttp(url: URL): boolean {
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Checks an issuer the sample app is asked to launch against and returns it without a trailing
 * slash.
 *
 * The sample app launches only against the launcher that serves it, so a link cannot send a
 * developer's browser to another authorization server. No specification governs this: our own
 * design.
 */
export function checkIssuer(value: string, origin: string): Result<string, string> {
  const text = value.trim();
  if (text === "") return err("Enter the issuer URL (iss) the launcher shows for your launch");
  if (!URL.canParse(text)) {
    return err(`The issuer ${text} is not an absolute URL: copy the iss the launcher shows`);
  }
  const url = new URL(text);
  if (url.protocol !== "https:" && !isLoopbackHttp(url)) {
    return err("The issuer must be an https URL, or http on localhost, 127.0.0.1 or [::1]");
  }
  if (url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    return err("The issuer must have no query, fragment or user name: copy the iss as shown");
  }
  if (url.origin !== origin) {
    return err(
      `The sample app launches only against this launcher: the issuer must start with ${origin}`,
    );
  }
  return ok(text.replace(/\/+$/, ""));
}

/** Builds the schema of the sample app's issuer form, for the launcher at `origin`. */
export function issuerFormSchema(origin: string) {
  return z.object({
    iss: z.string().superRefine((value, ctx) => {
      const checked = checkIssuer(value, origin);
      if (!checked.ok) ctx.addIssue({ code: "custom", message: checked.error });
    }),
  });
}
