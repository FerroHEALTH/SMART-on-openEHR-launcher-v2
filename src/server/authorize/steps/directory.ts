// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { EhrId, EpisodeId } from "../../../lib/launch/ids";
import {
  type EhrCheckResult,
  type EhrListResult,
  type EpisodeCheckResult,
  type EpisodeListResult,
  formatPersonName,
} from "../../../lib/pickers/types";
import type { CdrClient } from "../../cdr/client";
import type { Clock } from "../../clock";
import type { LaunchFixture } from "../../fixture/schema";
import { checkEhr, listEhrs, readNamedEhrs } from "../../pickers/ehrs";
import { checkEpisode, listEpisodes } from "../../pickers/episodes";
import type { InteractiveOptions } from "../client";

/** One entry a step page offers: the id it submits, the name it shows and a line under it. */
export interface StepChoice {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
}

/**
 * Where the step pages find the people, EHRs and episodes to offer, and how they check a choice.
 *
 * The people come from the launch fixture; the EHRs and episodes come from the configured CDR,
 * which answers whether they exist (SMART on openEHR, "Context Selection").
 */
export interface StepDirectory {
  /** The fixture's practitioners, labelled with their name and role. */
  practitioners(): Promise<readonly StepChoice[]>;
  /** The fixture's patients, keyed by their `ehr_id`, labelled with their name. */
  patients(): Promise<readonly StepChoice[]>;
  /** The EHRs the options name, read one by one, or the picker's whole list when they name none. */
  ehrs(named: readonly EhrId[]): Promise<EhrListResult>;
  /** Reads one EHR; a 404 is refused. */
  checkEhr(ehrId: EhrId): Promise<EhrCheckResult>;
  /** Lists the episodes of an EHR from its directory. */
  episodes(ehrId: EhrId): Promise<EpisodeListResult>;
  /** Checks an episode against the EHR's directory. */
  checkEpisode(ehrId: EhrId, episodeId: EpisodeId): Promise<EpisodeCheckResult>;
}

/** What the CDR-backed directory reads: the configured CDR and the launch fixture. */
export interface DirectorySources {
  readonly client: CdrClient;
  readonly fixture: LaunchFixture;
}

/**
 * Returns the directory the step pages use in the running server. The sources are read on the
 * first call that needs them, so a page that offers nothing from the CDR never reads its
 * configuration.
 */
export function cdrStepDirectory(
  sources: () => Promise<DirectorySources>,
  clock: Clock,
): StepDirectory {
  return {
    practitioners: async () =>
      (await sources()).fixture.practitioners.map((practitioner) => ({
        value: practitioner.id,
        label: formatPersonName(practitioner.name),
        detail: practitioner.role,
      })),
    patients: async () =>
      (await sources()).fixture.patients.map((patient) => ({
        value: patient.ehrId,
        label: formatPersonName(patient.name),
        detail: patient.id,
      })),
    ehrs: async (named) => {
      const { client, fixture } = await sources();
      return named.length === 0
        ? listEhrs(client, fixture, clock)
        : readNamedEhrs(client, fixture, named, clock);
    },
    checkEhr: async (ehrId) => {
      const { client, fixture } = await sources();
      return checkEhr(client, fixture, ehrId, clock);
    },
    episodes: async (ehrId) => {
      const { client, fixture } = await sources();
      return listEpisodes(client, fixture, ehrId);
    },
    checkEpisode: async (ehrId, episodeId) =>
      checkEpisode((await sources()).client, ehrId, episodeId),
  };
}

function offer(named: readonly string[], listed: readonly StepChoice[]): StepChoice[] {
  if (named.length === 0) return [...listed];
  return named.map(
    (value) => listed.find((choice) => choice.value === value) ?? { value, label: value },
  );
}

/**
 * Returns the users the sign-in page offers: the ids the launch options name, labelled from the
 * fixture, or every user of the fixture when they name none. Our own design.
 */
export async function userChoices(
  options: InteractiveOptions,
  directory: StepDirectory,
): Promise<StepChoice[]> {
  return options.userType === "patient"
    ? offer(options.ehrIds, await directory.patients())
    : offer(options.practitionerIds, await directory.practitioners());
}

/** Returns the label of a user or EHR id from a list of choices, or the id itself. */
export function labelFor(choices: readonly StepChoice[], value: string): string {
  return choices.find((choice) => choice.value === value)?.label ?? value;
}
