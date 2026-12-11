// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useSuspenseQuery } from "@tanstack/react-query";
import { buildInfoQueryOptions } from "@/server/build-info/queries";
import { SiteFooterContent } from "./site-footer-content";

/** Says where to report a problem and which build is running, on every page of the app. */
export function SiteFooter() {
  const { data: info } = useSuspenseQuery(buildInfoQueryOptions());
  return <SiteFooterContent info={info} />;
}
