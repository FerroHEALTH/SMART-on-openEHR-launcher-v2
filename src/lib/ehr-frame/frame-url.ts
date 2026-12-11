// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { isSafeAppUrl } from "../launch/form-request";

/** The path of the simulated EHR frame on the launcher. */
export const EHR_FRAME_PATH = "/ehr";

/**
 * Returns the URL of the simulated EHR frame that loads an app's launch URL, as the launch form
 * opens it.
 *
 * @param origin - The launcher's origin.
 * @param appLaunchUrl - The app's launch URL with `iss` and `launch`.
 */
export function ehrFrameUrl(origin: string, appLaunchUrl: string): string {
  const url = new URL(EHR_FRAME_PATH, origin);
  url.searchParams.set("app", appLaunchUrl);
  return url.toString();
}

/**
 * Returns the `Content-Security-Policy` of the frame page for the app URL in its query.
 *
 * `frame-src` admits the app's origin and the launcher's own, which serves the authorize steps
 * the app navigates its frame to; anything else, or a URL that is not https or loopback http,
 * frames nothing. `frame-ancestors 'none'` keeps the frame page itself out of other frames.
 */
export function ehrFrameCsp(app: string | null): string {
  const frameSrc = app !== null && isSafeAppUrl(app) ? `'self' ${new URL(app).origin}` : "'none'";
  // NOTE: CSP Level 3 §6.1.4 (frame-src) and §6.4.2 (frame-ancestors); no specification governs
  // the choice of origins: our own design (#27).
  return `frame-src ${frameSrc}; frame-ancestors 'none'`;
}
