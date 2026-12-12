// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { SAMPLE_APP_CLIENT_ID, sampleAppRedirectUri } from "../sample-app/config";
import { splitList } from "./form-request";
import type { LaunchFormValues } from "./form-values";

/**
 * Where a registered client differs from the client the sample app presents.
 *
 * - `client-id`: the client id is not `sample-app`.
 * - `redirect-uri`: no registered redirect URI is the sample app's callback.
 * - `client-type`: the client is confidential; the sample app holds no secret and no key.
 */
export type SampleAppMisfit = "client-id" | "redirect-uri" | "client-type";

/**
 * Returns where the client in `values` differs from the client the sample app presents on the
 * launcher at `origin`; an empty list means the sample app can launch with these options.
 *
 * An open client takes any `client_id` and an https or loopback `redirect_uri`, so it always
 * fits. A registered client must match the sample app's `client_id` and `redirect_uri` exactly
 * (RFC 6749 §3.1.2.4, RFC 9700 §4.1.3) and be public, as the sample app is (SMART App Launch 2.2,
 * "Client Authentication").
 */
export function sampleAppMisfits(values: LaunchFormValues, origin: string): SampleAppMisfit[] {
  if (values.launchType === "backend-service" || values.clientMode === "open") return [];
  const misfits: SampleAppMisfit[] = [];
  if (values.clientId.trim() !== SAMPLE_APP_CLIENT_ID) misfits.push("client-id");
  if (!splitList(values.redirectUris).includes(sampleAppRedirectUri(origin))) {
    misfits.push("redirect-uri");
  }
  if (values.clientType !== "public") misfits.push("client-type");
  return misfits;
}

/**
 * Returns `values` with the registered client changed to the one the sample app presents on the
 * launcher at `origin`: client id `sample-app`, a public client, and the sample app's redirect
 * URI added to the registered ones. The scopes and every other option are kept.
 */
export function withSampleAppClient(values: LaunchFormValues, origin: string): LaunchFormValues {
  const redirectUri = sampleAppRedirectUri(origin);
  const uris = splitList(values.redirectUris);
  return {
    ...values,
    clientId: SAMPLE_APP_CLIENT_ID,
    clientType: "public",
    redirectUris: uris.includes(redirectUri)
      ? values.redirectUris
      : [...uris, redirectUri].join("\n"),
  };
}
