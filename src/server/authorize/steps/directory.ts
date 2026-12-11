// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { EhrId } from "../../../lib/launch/ids";
import type { InteractiveOptions } from "../client";

/** One entry a step page offers: the id it submits and the text it shows. */
export interface StepChoice {
  readonly value: string;
  readonly label: string;
}

/**
 * Where the step pages find the people, EHRs and episodes to offer, with a label for each id.
 *
 * Each list may be empty, and each label may be missing; the pages then show the id, or ask for
 * one to be typed.
 */
export interface StepDirectory {
  practitioners(): Promise<readonly StepChoice[]>;
  ehrs(): Promise<readonly StepChoice[]>;
  episodes(ehrId: EhrId): Promise<readonly StepChoice[]>;
}

/** A directory with no entries: the step pages offer the ids the launch options name. */
// TODO(#26): list practitioners, EHRs and episodes from the fixture and the CDR.
export const OPTIONS_ONLY_DIRECTORY: StepDirectory = {
  practitioners: async () => [],
  ehrs: async () => [],
  episodes: async () => [],
};

function offer(named: readonly string[], listed: readonly StepChoice[]): StepChoice[] {
  if (named.length === 0) return [...listed];
  const labels = new Map(listed.map((choice) => [choice.value, choice.label]));
  return named.map((value) => ({ value, label: labels.get(value) ?? value }));
}

/**
 * Returns the users the sign-in page offers: the ids the launch options name, or every entry of
 * the directory when they name none. Our own design.
 */
export async function userChoices(
  options: InteractiveOptions,
  directory: StepDirectory,
): Promise<StepChoice[]> {
  return options.userType === "patient"
    ? offer(options.ehrIds, await directory.ehrs())
    : offer(options.practitionerIds, await directory.practitioners());
}

/** Returns the EHRs the EHR picker offers, as {@link userChoices} does for users. */
export async function ehrChoices(
  options: InteractiveOptions,
  directory: StepDirectory,
): Promise<StepChoice[]> {
  return offer(options.ehrIds, await directory.ehrs());
}
