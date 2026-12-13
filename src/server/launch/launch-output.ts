// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { ehrFrameUrl } from "../../lib/ehr-frame/frame-url";
import type { LaunchFormIssue, LaunchRequest } from "../../lib/launch/form-request";
import { appLaunchUrl } from "../../lib/launch/form-request";
import type { SimulatedError } from "../../lib/launch/options";
import { sampleAppLaunchUrl } from "../../lib/sample-app/config";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { type Issuer, openehrRestBase, plainIssuer, simIssuer } from "../discovery/issuer";
import { ENDPOINT_PATHS } from "../discovery/smart-configuration";
import type { SealingKeys } from "../keys/key-ring";
import { encodeLaunchValue, encodeOptionsCode, type LaunchEncodeError } from "./codec";

/** What every launch output names: the issuer, its discovery document and the active options. */
interface OutputCommon {
  readonly iss: string;
  readonly discoveryUrl: string;
  /** The token endpoint the discovery document of `iss` names. */
  readonly tokenUrl: string;
  /** The `org.openehr.rest` base the discovery document of `iss` names: the launcher's proxy. */
  readonly openehrBaseUrl: string;
  /** The registered client id; absent for an open client, which may present any. */
  readonly clientId?: string;
  readonly simulatedError?: SimulatedError;
}

/**
 * What the launch form shows for valid values: the URLs and values a developer copies into an
 * app, or the refusal of the encoder on the field it concerns.
 */
export type LaunchOutput =
  | (OutputCommon & {
      readonly kind: "ehr";
      readonly launch: string;
      readonly appLaunchUrl: string;
      readonly ehrId: string;
      readonly episodeId?: string;
      readonly simulateEhrFrame: boolean;
      /** The simulated EHR frame that loads the app, when the options open the app in it. */
      readonly frameUrl?: string;
    })
  | (OutputCommon & { readonly kind: "standalone" | "backend-service" })
  | ({ readonly kind: "refused" } & LaunchFormIssue);

/** What encoding a launch needs from the server. */
export interface LaunchOutputContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
}

/** Returns the URLs the discovery document of `iss` names, which the launch form shows. */
function issuerUrls(iss: Issuer) {
  return {
    iss,
    discoveryUrl: `${iss}/.well-known/smart-configuration`,
    tokenUrl: `${iss}${ENDPOINT_PATHS.token_endpoint}`,
    openehrBaseUrl: openehrRestBase(iss),
  };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function refusal(request: LaunchRequest, error: LaunchEncodeError): LaunchOutput {
  const { client } = request.options;
  const inlineJwks = client.mode === "registered" && "jwks" in client.auth;
  return {
    kind: "refused",
    // NOTE: no specification governs the size budget: our own design; only an inline JWKS can
    // grow the options past it, so the refusal sits on that field.
    field: error.kind === "too-large" && inlineJwks ? "jwks" : "form",
    message: capitalise(error.description),
  };
}

/**
 * Encodes a valid launch request into what the launch form shows.
 *
 * An EHR launch gets a `launch` value under the plain issuer and the app's launch URL with `iss`
 * and `launch`; a standalone launch and a backend service get a `/sim/{code}` issuer.
 */
export async function buildLaunchOutput(
  request: LaunchRequest,
  context: LaunchOutputContext,
): Promise<LaunchOutput> {
  const { options } = request;
  const clientId = options.client.mode === "registered" ? options.client.clientId : undefined;
  const optional = {
    ...(clientId === undefined ? {} : { clientId }),
    ...(options.simulatedError === undefined ? {} : { simulatedError: options.simulatedError }),
  };
  if (options.launchType === "ehr") {
    if (request.context === undefined) {
      return { kind: "refused", field: "form", message: "An EHR launch needs an EHR" };
    }
    const launch = await encodeLaunchValue(
      context.sealing,
      options,
      request.context,
      context.clock,
    );
    if (!launch.ok) return refusal(request, launch.error);
    const iss = plainIssuer(context.origin);
    const appUrl = appLaunchUrl(
      request.launchUrl ?? sampleAppLaunchUrl(context.origin),
      iss,
      launch.value,
    );
    return {
      kind: "ehr",
      ...issuerUrls(iss),
      launch: launch.value,
      appLaunchUrl: appUrl,
      ...(options.simulateEhrFrame ? { frameUrl: ehrFrameUrl(context.origin, appUrl) } : {}),
      ehrId: request.context.ehrId,
      ...(request.context.episodeId === undefined ? {} : { episodeId: request.context.episodeId }),
      simulateEhrFrame: options.simulateEhrFrame,
      ...optional,
    };
  }
  const code = await encodeOptionsCode(context.sealing, options, context.clock);
  if (!code.ok) return refusal(request, code.error);
  return {
    kind: options.launchType,
    ...issuerUrls(simIssuer(context.origin, code.value)),
    ...optional,
  };
}
