// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { redirectUriSchema } from "../../lib/launch/client";
import { type ClientId, clientIdSchema } from "../../lib/launch/ids";
import type { LaunchOptions } from "../../lib/launch/options";
import { LOOPBACK_HOSTS } from "../../lib/loopback";
import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { type DecodedLaunch, decodeLaunchValue } from "../launch/codec";
import { simulatedDescription, simulates } from "../launch/simulated";
import { type AuthorizeOutcome, page } from "./outcome";
import type { CollectedParameters } from "./parameters";

/** Launch options of an interactive launch: every launch type but a backend service. */
export type InteractiveOptions = Exclude<LaunchOptions, { readonly launchType: "backend-service" }>;

/** The client, its redirect URI and the launch options, once each is trusted. */
export interface TrustedClient {
  readonly clientId: ClientId;
  readonly redirectUri: string;
  readonly options: InteractiveOptions;
  /** The decoded `launch` value of an embedded launch. */
  readonly launch?: DecodedLaunch;
  /**
   * When the governing launch options were sealed: the `launch` value's `iat`, otherwise the
   * options code's; absent for the plain issuer. A skipped sign-in happens at this instant.
   */
  readonly issuedAt?: number;
}

/** The launch options of an issuer and when they were sealed. */
export interface IssuerOptions {
  readonly options: LaunchOptions;
  /** The `iat` of the launch options code; absent for the plain issuer. */
  readonly issuedAt?: number;
}

const firstIssue = (issues: readonly { message: string }[]) =>
  issues.map((issue) => issue.message).join("; ");

/**
 * Establishes the client and its redirect URI, the two values an error redirect needs; every
 * refusal here is a launcher page, never a redirect (RFC 6749 §4.1.2.1).
 *
 * The launch options come from the `launch` value when one is sent, otherwise from the issuer;
 * which options govern is our own design.
 */
export async function trustClient(
  parameters: CollectedParameters,
  issuer: IssuerOptions,
  sealing: SealingKeys,
  clock: Clock,
): Promise<Result<TrustedClient, AuthorizeOutcome>> {
  const { values, repeated } = parameters;
  for (const name of ["client_id", "redirect_uri", "launch"] as const) {
    if (repeated.includes(name)) {
      return err(page(400, name, `${name} is sent more than once (RFC 6749 section 3.1)`));
    }
  }
  if (values.client_id === undefined) {
    return err(page(400, "client_id", "client_id is required (RFC 6749 section 4.1.1)"));
  }
  const clientId = clientIdSchema.safeParse(values.client_id);
  if (!clientId.success) {
    return err(page(400, "client_id", `client_id ${firstIssue(clientId.error.issues)}`));
  }

  let { options, issuedAt } = issuer;
  let launch: DecodedLaunch | undefined;
  if (values.launch !== undefined) {
    // NOTE: the launch value carries the options that hold the registered redirect URIs, so a
    // value that does not decode leaves the redirect URI untrusted (RFC 9700 §4.11.2).
    const decoded = await decodeLaunchValue(sealing, values.launch, clock);
    if (!decoded.ok) {
      return err(page(400, "launch", `launch is refused: ${decoded.error.description}`));
    }
    launch = decoded.value;
    options = decoded.value.options;
    issuedAt = decoded.value.issuedAt;
  }
  if (options.launchType === "backend-service") {
    return err(
      page(
        400,
        "backend-service",
        "the launch options of this issuer are for a backend service, which uses the token endpoint alone (SMART App Launch 2.2, Backend Services)",
      ),
    );
  }

  const matched = matchClient(clientId.data, values.redirect_uri, options, launch, issuedAt);
  if (!matched.ok) return matched;
  const simulated = simulatedClientRefusal(options);
  return simulated === undefined ? matched : err(simulated);
}

/**
 * Returns the refusal a launch that simulates an untrusted client or redirect URI asks for.
 *
 * It is checked after the real checks pass, so it is the only error the request meets.
 */
function simulatedClientRefusal(options: InteractiveOptions): AuthorizeOutcome | undefined {
  // NOTE: RFC 6749 §4.1.2.1: an invalid client identifier or a mismatching redirection URI is
  // shown to the resource owner and MUST NOT be redirected, so each is a launcher page.
  if (simulates(options, "authorize-invalid-client")) {
    return page(
      400,
      "client_id",
      simulatedDescription(
        "authorize-invalid-client",
        "client_id is not a client this authorization server knows (RFC 6749 section 4.1.2.1)",
      ),
    );
  }
  if (simulates(options, "authorize-invalid-redirect-uri")) {
    return page(
      400,
      "redirect_uri",
      simulatedDescription(
        "authorize-invalid-redirect-uri",
        "redirect_uri does not match a redirect URI registered for this client (RFC 6749 section 4.1.2.1)",
      ),
    );
  }
  return undefined;
}

function matchClient(
  clientId: ClientId,
  redirectUri: string | undefined,
  options: InteractiveOptions,
  launch: DecodedLaunch | undefined,
  issuedAt: number | undefined,
): Result<TrustedClient, AuthorizeOutcome> {
  const client = options.client;
  switch (client.mode) {
    case "registered": {
      if (client.clientId !== clientId) {
        return err(
          page(400, "client_id", "client_id is not the client registered in the launch options"),
        );
      }
      if (redirectUri === undefined) {
        // NOTE: SMART App Launch 2.2, "Obtain authorization code": redirect_uri is required.
        return err(page(400, "redirect_uri", "redirect_uri is required"));
      }
      // NOTE: RFC 9700 §2.1 and §4.1.3: exact string matching; the localhost port exception for
      // native apps is not applied, so the sandbox stays strict.
      if (!client.redirectUris.includes(redirectUri)) {
        return err(
          page(
            400,
            "redirect_uri",
            "redirect_uri does not match a redirect URI registered for this client, character for character (RFC 6749 section 3.1.2.4)",
          ),
        );
      }
      return ok(trusted(clientId, redirectUri, options, launch, issuedAt));
    }
    case "open": {
      if (redirectUri === undefined) {
        return err(page(400, "redirect_uri", "redirect_uri is required"));
      }
      const uri = redirectUriSchema.safeParse(redirectUri);
      if (!uri.success) {
        return err(page(400, "redirect_uri", `redirect_uri ${firstIssue(uri.error.issues)}`));
      }
      // NOTE: no specification governs open mode: our own design (owner decision on #16,
      // 2026-12-11): the presented redirect_uri is bound into the code, https or loopback http.
      const { protocol, hostname } = new URL(uri.data);
      const loopbackHttp = protocol === "http:" && LOOPBACK_HOSTS.has(hostname);
      if (protocol !== "https:" && !loopbackHttp) {
        return err(
          page(
            400,
            "redirect_uri",
            "redirect_uri of an open client must be https, or http on a loopback host (localhost, 127.0.0.1, [::1])",
          ),
        );
      }
      return ok(trusted(clientId, uri.data, options, launch, issuedAt));
    }
    default: {
      const unreachable: never = client;
      return unreachable;
    }
  }
}

function trusted(
  clientId: ClientId,
  redirectUri: string,
  options: InteractiveOptions,
  launch: DecodedLaunch | undefined,
  issuedAt: number | undefined,
): TrustedClient {
  return {
    clientId,
    redirectUri,
    options,
    ...(launch === undefined ? {} : { launch }),
    ...(issuedAt === undefined ? {} : { issuedAt }),
  };
}
