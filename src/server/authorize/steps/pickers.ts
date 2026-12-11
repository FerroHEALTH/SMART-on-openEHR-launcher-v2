// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { FieldProblem } from "../../../components/authorize-steps/view";
import { type EhrId, type EpisodeId, ehrIdSchema, episodeIdSchema } from "../../../lib/launch/ids";
import type { InteractiveOptions } from "../client";
import { ehrFits } from "../interaction";
import type { StepDirectory } from "./directory";

/** The form field of the EHR list, and of the `ehr_id` typed by hand. */
export const EHR_FIELDS = { listed: "ehrId", typed: "typedEhrId" } as const;

/** The form field of the episode list, and of the episode path typed by hand. */
export const EPISODE_FIELDS = { listed: "episode", typed: "episodeId" } as const;

/** The value of the "No episode" item of the episode list. */
export const NO_EPISODE = "none";

/** The prefix of an episode item of the episode list, before its path. */
export const EPISODE_ITEM_PREFIX = "path:";

/** What one picker submission settles, or the problem to show at its field. */
export type PickerOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: FieldProblem };

function value(form: URLSearchParams, name: string): string | undefined {
  const sent = form.get(name);
  return sent === null ? undefined : sent.trim();
}

function refuse<T>(message: string, entered: string, typed: boolean): PickerOutcome<T> {
  return { ok: false, problem: typed ? { message, entered, typed } : { message, entered } };
}

/**
 * Reads the EHR a picker submission names, from the list or typed by hand, and checks it again:
 * the launch options must allow it and the configured CDR must hold it. Our own design, after
 * SMART on openEHR, "Context Selection".
 */
export async function pickEhr(
  form: URLSearchParams,
  options: InteractiveOptions,
  directory: StepDirectory,
): Promise<PickerOutcome<EhrId>> {
  const typedValue = value(form, EHR_FIELDS.typed);
  const typed = typedValue !== undefined;
  const entered = typedValue ?? value(form, EHR_FIELDS.listed) ?? "";
  if (entered === "") {
    return refuse(
      typed ? "Type an ehr_id to add." : "Choose an EHR from the list, or add one by its ehr_id.",
      entered,
      typed,
    );
  }
  const ehrId = ehrIdSchema.safeParse(entered);
  if (!ehrId.success) {
    return refuse(
      `${entered} is not an ehr_id: type it in the 8-4-4-4-12 hex form of a UUID.`,
      entered,
      typed,
    );
  }
  if (!ehrFits(options, ehrId.data)) {
    return refuse(
      `The launch options do not name the EHR ${ehrId.data}. Choose one of the EHRs listed.`,
      entered,
      typed,
    );
  }
  const checked = await directory.checkEhr(ehrId.data);
  if (!checked.ok) return refuse(checked.problem.message, entered, typed);
  return { ok: true, value: ehrId.data };
}

/**
 * Reads the episode a picker submission names, or "no episode", and checks a named episode
 * against the directory of the EHR in context (SMART on openEHR, "Experimental: Episode Context").
 *
 * `undefined` as the value means "continue without an episode".
 */
export async function pickEpisode(
  form: URLSearchParams,
  ehrId: EhrId | undefined,
  directory: StepDirectory,
): Promise<PickerOutcome<EpisodeId | undefined>> {
  const typedValue = value(form, EPISODE_FIELDS.typed);
  const listed = value(form, EPISODE_FIELDS.listed);
  const typed = typedValue !== undefined;
  if (!typed && listed === NO_EPISODE) return { ok: true, value: undefined };
  const entered =
    typedValue ??
    (listed?.startsWith(EPISODE_ITEM_PREFIX) ? listed.slice(EPISODE_ITEM_PREFIX.length) : "");
  if (entered === "") {
    return refuse(
      typed
        ? "Type the directory path of the episode folder, such as episodes/episode-1."
        : "Choose an episode, or No episode.",
      typedValue ?? listed ?? "",
      typed,
    );
  }
  const episodeId = episodeIdSchema.safeParse(entered);
  if (ehrId === undefined || !episodeId.success) {
    return refuse(
      "Type the episode folder path in 1 to 256 printable ASCII characters, such as episodes/episode-1, or continue without an episode.",
      entered,
      typed,
    );
  }
  const checked = await directory.checkEpisode(ehrId, episodeId.data);
  if (!checked.ok) return refuse(checked.problem.message, entered, typed);
  return { ok: true, value: episodeId.data };
}
