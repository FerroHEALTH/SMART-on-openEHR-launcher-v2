// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { PatientBanner } from "../../lib/ehr-frame/banner";
import { isSafeAppUrl } from "../../lib/launch/form-request";
import type { EhrId, EpisodeId } from "../../lib/launch/ids";
import { frameShowsBanner, type SimulatedError } from "../../lib/launch/options";
import { formatPersonName } from "../../lib/pickers/types";
import { err, ok, type Result } from "../../lib/result";
import { SAMPLE_APP_PATHS } from "../../lib/sample-app/config";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { plainIssuer } from "../discovery/issuer";
import type { LaunchFixture } from "../fixture/schema";
import type { SealingKeys } from "../keys/key-ring";
import { decodeLaunchValue } from "../launch/codec";
import { patientDisplayOf, serverDay } from "../pickers/ehrs";

/**
 * Why the frame refused an app URL.
 *
 * - `unsafe-url`: not an absolute `https` URL or a loopback `http` URL.
 * - `no-launch`: the URL carries no `iss` or no `launch`.
 * - `foreign-issuer`: `iss` is not this launcher's embedded-launch issuer.
 * - `launch-refused`: the `launch` value does not decode: altered, expired or not an EHR launch.
 */
export type EhrFrameProblemKind = "unsafe-url" | "no-launch" | "foreign-issuer" | "launch-refused";

/** A refused app URL, with a message that says what to do. */
export interface EhrFrameProblem {
  readonly kind: EhrFrameProblemKind;
  readonly message: string;
}

/** One practitioner the launch offers at sign-in. */
export interface FramePractitioner {
  readonly id: string;
  /** The fixture name, or `null` for an id the fixture does not list. */
  readonly name: string | null;
  readonly role: string | null;
}

/** The episode part of the context the frame shows. */
export type FrameEpisode =
  | { readonly kind: "chosen"; readonly episodeId: EpisodeId; readonly label: string | null }
  | { readonly kind: "ask" }
  | { readonly kind: "none" };

/** What the simulated EHR frame shows around the app. */
export interface EhrFrameView {
  /** The app's launch URL with `iss` and `launch`, checked to be https or loopback http. */
  readonly appUrl: string;
  /** The name the frame's title and links give the app. */
  readonly appName: string;
  readonly ehrId: EhrId;
  /** The banner, or `null` when the launch options hide it and the app shows its own. */
  readonly banner: PatientBanner | null;
  /** The `need_patient_banner` value the token response of this launch carries. */
  readonly needPatientBanner: boolean;
  readonly userType: "practitioner" | "patient";
  readonly practitioners: readonly FramePractitioner[];
  readonly episode: FrameEpisode;
  readonly simulatedError: SimulatedError | null;
}

/** What building the frame view reads. */
export interface EhrFrameContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly fixture: LaunchFixture;
}

function problem(kind: EhrFrameProblemKind, message: string): Result<never, EhrFrameProblem> {
  return err({ kind, message });
}

function appNameOf(url: URL, origin: LauncherOrigin, clientId: string | undefined): string {
  if (url.origin === origin && url.pathname === SAMPLE_APP_PATHS.launch) return "Sample app";
  return clientId === undefined ? url.host : `${clientId} (${url.host})`;
}

/**
 * Builds the view of the simulated EHR frame from an app's launch URL.
 *
 * The URL comes from the page's query, so it is untrusted: only an https or loopback http URL
 * whose `iss` is this launcher and whose `launch` value opens is framed, and the context comes
 * from the sealed launch value alone.
 */
export async function buildEhrFrame(
  app: string,
  context: EhrFrameContext,
): Promise<Result<EhrFrameView, EhrFrameProblem>> {
  if (!isSafeAppUrl(app)) {
    return problem(
      "unsafe-url",
      "The app URL must be an absolute https URL or an http URL on a loopback host. Launch again from the launcher.",
    );
  }
  const url = new URL(app);
  const iss = url.searchParams.get("iss");
  const launch = url.searchParams.get("launch");
  if (iss === null || launch === null) {
    return problem(
      "no-launch",
      "The app URL carries no iss or no launch parameter. Launch again from the launcher with the EHR frame option on.",
    );
  }
  if (iss !== plainIssuer(context.origin)) {
    return problem(
      "foreign-issuer",
      `The app URL names the issuer ${iss}, but this frame hosts embedded launches of ${context.origin} only.`,
    );
  }
  const decoded = await decodeLaunchValue(context.sealing, launch, context.clock);
  if (!decoded.ok) {
    return problem(
      "launch-refused",
      `The launch value was refused: ${decoded.error.description}. Launch again from the launcher.`,
    );
  }
  const { options, ehrId, episodeId } = decoded.value;
  const { fixture } = context;
  const shows = frameShowsBanner(options);
  const practitioners = options.practitionerIds.map((id) => {
    const known = fixture.practitioners.find((entry) => entry.id === id);
    return {
      id,
      name: known === undefined ? null : formatPersonName(known.name),
      role: known?.role ?? null,
    };
  });
  let episode: FrameEpisode;
  if (episodeId !== undefined) {
    const label =
      fixture.episodes.find((entry) => entry.ehrId === ehrId && entry.episodeId === episodeId)
        ?.label ?? null;
    episode = { kind: "chosen", episodeId, label };
  } else {
    episode = { kind: options.episodeMode ?? "ask" };
  }
  const clientId = options.client.mode === "registered" ? options.client.clientId : undefined;
  return ok({
    appUrl: url.toString(),
    appName: appNameOf(url, context.origin, clientId),
    ehrId,
    banner: shows
      ? { ehrId, display: patientDisplayOf(fixture, ehrId, serverDay(context.clock)) }
      : null,
    needPatientBanner: !shows,
    userType: options.userType,
    practitioners,
    episode,
    simulatedError: options.simulatedError ?? null,
  });
}
