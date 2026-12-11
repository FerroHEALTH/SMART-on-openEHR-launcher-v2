// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { LauncherOrigin } from "../config/origin";

/**
 * The path of the launcher's SMART Style document. The version is part of the path, because the
 * URL is the version key of the contents (SMART App Launch 2.2, "SMART App Styling": EHRs "SHALL
 * return a new URL value ... if the contents of this JSON is changed").
 */
export const SMART_STYLE_PATH = "/smart-style/v1.json";

/**
 * The launcher's SMART Style document, matching the launcher's own light theme (SMART App Launch
 * 2.2, "SMART App Styling"). Changing a value means a new {@link SMART_STYLE_PATH}.
 */
export const SMART_STYLE = {
  color_background: "#ffffff",
  color_error: "#c1121f",
  color_highlight: "#171717",
  color_modal_backdrop: "rgba(0, 0, 0, 0.5)",
  color_success: "#2b7a3d",
  color_text: "#0a0a0a",
  dim_border_radius: "10px",
  dim_font_size: "14px",
  dim_spacing_size: "16px",
  font_family_body: "'Geist Variable', system-ui, sans-serif",
  font_family_heading: "'Geist Variable', system-ui, sans-serif",
} as const;

/** Returns the `smart_style_url` the token response carries: the style document on the launcher. */
export function smartStyleUrl(origin: LauncherOrigin): string {
  return `${origin}${SMART_STYLE_PATH}`;
}

/** Answers a GET of the style document: JSON, readable from any origin, never changing. */
export function smartStyleResponse(): Response {
  // NOTE: no specification governs the caching: our own design; the URL is a version key, so the
  // document at it never changes, and an app on its own origin fetches it.
  return new Response(JSON.stringify(SMART_STYLE), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=86400, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
