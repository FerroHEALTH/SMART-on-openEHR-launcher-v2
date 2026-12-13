// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * The `staleTime` of each query domain, in milliseconds. Each value and its reason is recorded
 * in the staleTime table of the TanStack rules.
 */
export const STALE_TIME = {
  /** The version and commit are fixed for the life of the server process. */
  buildInfo: Number.POSITIVE_INFINITY,
  /** The CDR's EHRs and their status change only with the nightly reseed or a developer's write. */
  pickerEhrs: 60_000,
  /** The episodes come from the EHR directory, which an app may write. */
  pickerEpisodes: 60_000,
  /** The CDR's name and version change only with an upgrade; a failed read is retried soon. */
  pickerCdrAbout: 60_000,
  /** The practitioners come from the fixture, which is fixed for the life of the process. */
  pickerPractitioners: Number.POSITIVE_INFINITY,
  /** A `launch` value lives one hour, so a reused tab never hands out one near its expiry. */
  launchOutput: 10 * 60 * 1000,
  /** The CDR of a launch is fixed by its issuer and its access token, which the key holds. */
  launchCdr: Number.POSITIVE_INFINITY,
  /**
   * The EHR frame's view decodes one `launch` value: a refetch after the value expires would
   * replace a running app with an error.
   */
  ehrFrame: Number.POSITIVE_INFINITY,
  /** The sample app's copy of the issuer's key set: the sandbox keys rotate rarely. */
  sampleAppKeySet: 5 * 60 * 1000,
  /**
   * The sample app reads the server, the user, the EHR and the episode once per access token;
   * a refresh brings a new token and so a new read.
   */
  sampleAppReads: Number.POSITIVE_INFINITY,
  /** `REMOTE_CDR_MODE` is read once at startup and fixed for the life of the process. */
  remoteCdrMode: Number.POSITIVE_INFINITY,
  /** `LAUNCHER_ORIGIN` is read once at startup and fixed for the life of the process. */
  launcherOrigin: Number.POSITIVE_INFINITY,
} as const;
