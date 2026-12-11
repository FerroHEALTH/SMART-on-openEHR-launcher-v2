// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware } from "@tanstack/react-start";
import { ehrFrameCsp } from "../../lib/ehr-frame/frame-url";

/**
 * Sets the frame page's `Content-Security-Policy` from the app URL in its query, so the page
 * frames only the app's origin and the launcher's own authorize steps.
 */
export const ehrFrameCspMiddleware = createMiddleware().server(async ({ request, next }) => {
  const result = await next();
  const app = new URL(request.url).searchParams.get("app");
  result.response.headers.set("Content-Security-Policy", ehrFrameCsp(app));
  return result;
});
