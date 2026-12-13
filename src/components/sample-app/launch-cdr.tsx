// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { type LaunchCdrInput, launchCdrText, tokenCdrChoiceSchema } from "@/lib/launch/launch-cdr";
import type { SampleSession } from "@/lib/sample-app/storage";
import { decodeToken } from "@/lib/sample-app/tokens";
import { launchCdrQueryOptions } from "@/server/launch/launch-queries";

function launchCdrInput(session: SampleSession): LaunchCdrInput {
  const token = decodeToken(session.accessToken);
  const claim = token.ok ? tokenCdrChoiceSchema.safeParse(token.value.claims["cdr_choice"]) : null;
  return claim?.success === true
    ? { iss: session.iss, cdrChoice: claim.data }
    : { iss: session.iss };
}

/**
 * Names the CDR the proxy forwards this launch's calls to: the configured CDR, or the CDR the
 * developer named, by its host (docs/architecture.md section 3.12).
 */
export function LaunchCdrName({ session }: Readonly<{ session: SampleSession }>) {
  const { data } = useQuery(launchCdrQueryOptions(launchCdrInput(session)));
  return <>{launchCdrText(data)}</>;
}
