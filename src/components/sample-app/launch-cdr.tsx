// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { launchCdrText } from "@/lib/launch/launch-cdr";
import type { SampleSession } from "@/lib/sample-app/storage";
import { launchCdrQueryOptions } from "@/server/launch/launch-queries";

/**
 * Names the CDR the proxy forwards this launch's calls to: the configured CDR, or the CDR the
 * developer named, by its host (docs/architecture.md section 3.12). The server verifies the access
 * token as the proxy does; the browser decodes nothing for it.
 */
export function LaunchCdrName({ session }: Readonly<{ session: SampleSession }>) {
  const { data } = useQuery(
    launchCdrQueryOptions({ iss: session.iss, accessToken: session.accessToken }),
  );
  return <>{launchCdrText(data)}</>;
}
