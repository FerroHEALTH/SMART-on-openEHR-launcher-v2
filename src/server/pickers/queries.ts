// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import type { EhrId, EpisodeId } from "../../lib/launch/ids";
import { STALE_TIME } from "../../lib/stale-time";
import {
  checkPickerEhr,
  checkPickerEpisode,
  listPickerEhrs,
  listPickerEpisodes,
  listPickerPractitioners,
} from "./functions";

/** The query keys of the pickers, from wide to narrow. */
export const pickerKeys = {
  all: ["pickers"] as const,
  ehrs: () => [...pickerKeys.all, "ehrs"] as const,
  ehrList: () => [...pickerKeys.ehrs(), "list"] as const,
  ehrCheck: (ehrId: EhrId) => [...pickerKeys.ehrs(), "check", ehrId] as const,
  practitioners: () => [...pickerKeys.all, "practitioners"] as const,
  episodes: (ehrId: EhrId) => [...pickerKeys.all, "episodes", ehrId] as const,
  episodeList: (ehrId: EhrId) => [...pickerKeys.episodes(ehrId), "list"] as const,
  episodeCheck: (ehrId: EhrId, episodeId: EpisodeId) =>
    [...pickerKeys.episodes(ehrId), "check", episodeId] as const,
};

/** The query options of the pickers' reads. */
export const pickerQueries = {
  /** The EHR list. */
  ehrList: () =>
    queryOptions({
      queryKey: pickerKeys.ehrList(),
      queryFn: () => listPickerEhrs(),
      staleTime: STALE_TIME.pickerEhrs,
    }),
  /** The check of an `ehr_id` typed by hand. */
  ehrCheck: (ehrId: EhrId) =>
    queryOptions({
      queryKey: pickerKeys.ehrCheck(ehrId),
      queryFn: () => checkPickerEhr({ data: { ehrId } }),
      staleTime: STALE_TIME.pickerEhrs,
    }),
  /** The fixture's practitioners. */
  practitioners: () =>
    queryOptions({
      queryKey: pickerKeys.practitioners(),
      queryFn: () => listPickerPractitioners(),
      staleTime: STALE_TIME.pickerPractitioners,
    }),
  /** The episodes of one EHR. */
  episodeList: (ehrId: EhrId) =>
    queryOptions({
      queryKey: pickerKeys.episodeList(ehrId),
      queryFn: () => listPickerEpisodes({ data: { ehrId } }),
      staleTime: STALE_TIME.pickerEpisodes,
    }),
  /** The check of an `episodeId` typed by hand. */
  episodeCheck: (ehrId: EhrId, episodeId: EpisodeId) =>
    queryOptions({
      queryKey: pickerKeys.episodeCheck(ehrId, episodeId),
      queryFn: () => checkPickerEpisode({ data: { ehrId, episodeId } }),
      staleTime: STALE_TIME.pickerEpisodes,
    }),
};
