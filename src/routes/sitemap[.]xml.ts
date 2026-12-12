// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { getLauncherOrigin } from "@/server/config/runtime";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";
import { crawlFileResponse, sitemapXml } from "@/server/site/crawl";

// NOTE: no specification governs this: our own design (#224), after the sitemaps.org protocol
// 0.9; the file is built from LAUNCHER_ORIGIN, and the request carries no input to validate.
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: () => crawlFileResponse(sitemapXml(getLauncherOrigin()), "application/xml"),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
