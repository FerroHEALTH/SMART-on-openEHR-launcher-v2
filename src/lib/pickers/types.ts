// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { EhrId, EpisodeId, PractitionerId } from "../launch/ids";

/** The sex a fixture gives a patient, for display only. */
export type PatientSex = "female" | "male" | "other" | "unknown";

/** A person's name as the fixture writes it; a newborn's name may have no given name. */
export interface PersonName {
  readonly prefix?: string | undefined;
  readonly given: readonly string[];
  readonly family: string;
}

/** The synthetic display data the fixture holds for one EHR. */
export interface PatientDisplay {
  /** The patient's user id in the fixture, the `sub` when the patient signs in. */
  readonly userId: string;
  readonly name: PersonName;
  /** `YYYY-MM-DD`, resolved on the server's day when the fixture counts it back from today. */
  readonly birthDate: string;
  /** `YYYY-MM-DD` for a deceased patient, `null` for a living one. */
  readonly deceasedDate: string | null;
  /**
   * Whole years on the server's day, or on the death date for a deceased patient, computed when
   * the list was read.
   */
  readonly age: number;
  /** The same age in whole months, for a patient under two. */
  readonly ageMonths: number;
  /** The same age in days, for a patient under one month and for sorting. */
  readonly ageDays: number;
  readonly sex: PatientSex;
  readonly note: string | null;
}

/**
 * Why a read from the configured CDR failed.
 *
 * - `unreachable`: the connection failed.
 * - `timeout`: no answer within the request timeout.
 * - `refused-credential`: 401 or 403 to the launcher's own credential.
 * - `not-found`: 404.
 * - `unexpected-status`: any other status the read does not expect.
 * - `malformed-response`: a body that is not JSON or not the shape ITS-REST defines.
 * - `remote-cdr`: the CDR the launch form names cannot be read: its check expired, its login is
 *   missing from this browser, or this launcher offers no CDR of your own.
 * - `rate-limited`: this client address read the CDR more often a minute than the launcher allows,
 *   so the launcher did not read it.
 */
export type CdrProblemKind =
  | "unreachable"
  | "timeout"
  | "refused-credential"
  | "not-found"
  | "unexpected-status"
  | "malformed-response"
  | "remote-cdr"
  | "rate-limited";

/** A failed CDR read as the pickers show it: the kind and a message that names the fix. */
export interface CdrProblem {
  readonly kind: CdrProblemKind;
  readonly message: string;
}

/**
 * What the CDR answered for one EHR.
 *
 * `present` carries the EHR_STATUS flags, or `null` for a flag the launcher did not read (an EHR
 * found by AQL discovery); `missing` carries the CDR's answer.
 */
export type EhrState =
  | {
      readonly kind: "present";
      readonly isQueryable: boolean | null;
      readonly isModifiable: boolean | null;
      readonly timeCreated: string | null;
    }
  | { readonly kind: "missing"; readonly detail: string };

/**
 * Where an EHR of the picker came from: the fixture, AQL discovery, an `ehr_id` typed by hand,
 * or the launch options, which name the EHRs a launch may use.
 */
export type EhrSource = "fixture" | "aql" | "typed" | "named";

/** One row of the EHR picker. */
export interface PickerEhr {
  readonly ehrId: EhrId;
  readonly source: EhrSource;
  readonly display: PatientDisplay | null;
  readonly state: EhrState;
}

/** How the EHR list was assembled, as the fixture's `cdr.ehrDiscovery` says. */
export type EhrDiscovery =
  | { readonly mode: "fixture" }
  | {
      readonly mode: "aql" | "both";
      readonly outcome:
        | {
            readonly ok: true;
            readonly found: number;
            /** The most rows the discovery lists: 200 on the configured CDR, 50 on a remote one. */
            readonly limit: number;
            readonly truncated: boolean;
          }
        | { readonly ok: false; readonly problem: CdrProblem };
    };

/** The answer of the EHR list: the rows, or the CDR problem that stopped the list. */
export type EhrListResult =
  | { readonly ok: true; readonly ehrs: readonly PickerEhr[]; readonly discovery: EhrDiscovery }
  | { readonly ok: false; readonly problem: CdrProblem };

/** The answer to an `ehr_id` typed by hand. */
export type EhrCheckResult =
  | { readonly ok: true; readonly ehr: PickerEhr }
  | { readonly ok: false; readonly problem: CdrProblem };

/** One practitioner of the fixture. */
export interface PickerPractitioner {
  readonly id: PractitionerId;
  readonly name: PersonName;
  readonly role: string;
}

/** One episode: a sub-folder of the episodes folder of an EHR's directory. */
export interface PickerEpisode {
  readonly episodeId: EpisodeId;
  /** The folder's `name`, as the CDR holds it. */
  readonly folderName: string;
  /** The fixture's label, or `null` when it has none. */
  readonly label: string | null;
  readonly period: { readonly start: string; readonly end: string | null } | null;
  /** How many references the folder's `items` holds. */
  readonly itemCount: number;
}

/**
 * The episodes of one EHR.
 *
 * `directory` says why the list may be empty: `none` when the EHR has no directory,
 * `no-episodes-folder` when the directory has no folder at the episodes path.
 */
export type EpisodeListResult =
  | {
      readonly ok: true;
      readonly episodesPath: string;
      readonly directory: "none" | "no-episodes-folder" | "present";
      readonly episodes: readonly PickerEpisode[];
    }
  | { readonly ok: false; readonly problem: CdrProblem };

/**
 * The answer to an `episodeId` typed by hand.
 *
 * `in-directory`: the path names a folder of the EHR's directory. `opaque`: the EHR has no
 * directory, so the id is accepted unchecked.
 */
export type EpisodeCheckResult =
  | { readonly ok: true; readonly match: "in-directory" | "opaque"; readonly episodeId: EpisodeId }
  | { readonly ok: false; readonly problem: CdrProblem };

/** Formats a fixture name as "prefix given family", leaving out the parts it does not have. */
export function formatPersonName(name: PersonName): string {
  return [name.prefix ?? "", ...name.given, name.family].filter((part) => part !== "").join(" ");
}

/**
 * The episode choice of a launch: none, ask the user during the launch, or one episode.
 */
export type EpisodeChoice =
  | { readonly kind: "none" }
  | { readonly kind: "ask" }
  | { readonly kind: "episode"; readonly episodeId: EpisodeId };
