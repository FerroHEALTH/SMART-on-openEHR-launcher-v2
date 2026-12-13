// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import type { EhrId, EpisodeId } from "../../lib/launch/ids";
import type { RemoteCdrChoice } from "../../lib/launch/options";
import { STALE_TIME } from "../../lib/stale-time";
import {
  checkPickerEhr,
  checkPickerEpisode,
  describePickerCdr,
  listPickerEhrs,
  listPickerEpisodes,
  listPickerPractitioners,
} from "./functions";

/** The CDR segment of a picker key: the configured CDR, or the sealed descriptor of a remote one. */
function cdrKey(cdr: RemoteCdrChoice | undefined): string {
  return cdr === undefined ? "configured" : cdr.descriptor;
}

/** The input of a picker read for the CDR it names; nothing for the configured CDR. */
function cdrInput(cdr: RemoteCdrChoice | undefined): { cdr?: RemoteCdrChoice } {
  return cdr === undefined ? {} : { cdr };
}

/** The query keys of the pickers, from wide to narrow; the CDR read is the last segment. */
export const pickerKeys = {
  all: ["pickers"] as const,
  ehrs: () => [...pickerKeys.all, "ehrs"] as const,
  ehrList: (cdr?: RemoteCdrChoice) => [...pickerKeys.ehrs(), "list", cdrKey(cdr)] as const,
  ehrCheck: (ehrId: EhrId, cdr?: RemoteCdrChoice) =>
    [...pickerKeys.ehrs(), "check", ehrId, cdrKey(cdr)] as const,
  practitioners: () => [...pickerKeys.all, "practitioners"] as const,
  cdrAbout: (cdr?: RemoteCdrChoice) => [...pickerKeys.all, "cdr-about", cdrKey(cdr)] as const,
  episodes: (ehrId: EhrId) => [...pickerKeys.all, "episodes", ehrId] as const,
  episodeList: (ehrId: EhrId, cdr?: RemoteCdrChoice) =>
    [...pickerKeys.episodes(ehrId), "list", cdrKey(cdr)] as const,
  episodeCheck: (ehrId: EhrId, episodeId: EpisodeId, cdr?: RemoteCdrChoice) =>
    [...pickerKeys.episodes(ehrId), "check", episodeId, cdrKey(cdr)] as const,
};

/** The query options of the pickers' reads. */
export const pickerQueries = {
  /** The EHR list. */
  ehrList: (cdr?: RemoteCdrChoice) =>
    queryOptions({
      queryKey: pickerKeys.ehrList(cdr),
      queryFn: () => listPickerEhrs({ data: cdrInput(cdr) }),
      staleTime: STALE_TIME.pickerEhrs,
    }),
  /** The check of an `ehr_id` typed by hand. */
  ehrCheck: (ehrId: EhrId, cdr?: RemoteCdrChoice) =>
    queryOptions({
      queryKey: pickerKeys.ehrCheck(ehrId, cdr),
      queryFn: () => checkPickerEhr({ data: { ehrId, ...cdrInput(cdr) } }),
      staleTime: STALE_TIME.pickerEhrs,
    }),
  /** The fixture's practitioners. */
  practitioners: () =>
    queryOptions({
      queryKey: pickerKeys.practitioners(),
      queryFn: () => listPickerPractitioners(),
      staleTime: STALE_TIME.pickerPractitioners,
    }),
  /** The name and version the CDR gives in its `OPTIONS /` answer. */
  cdrAbout: (cdr?: RemoteCdrChoice) =>
    queryOptions({
      queryKey: pickerKeys.cdrAbout(cdr),
      queryFn: () => describePickerCdr({ data: cdrInput(cdr) }),
      staleTime: STALE_TIME.pickerCdrAbout,
    }),
  /** The episodes of one EHR. */
  episodeList: (ehrId: EhrId, cdr?: RemoteCdrChoice) =>
    queryOptions({
      queryKey: pickerKeys.episodeList(ehrId, cdr),
      queryFn: () => listPickerEpisodes({ data: { ehrId, ...cdrInput(cdr) } }),
      staleTime: STALE_TIME.pickerEpisodes,
    }),
  /** The check of an `episodeId` typed by hand. */
  episodeCheck: (ehrId: EhrId, episodeId: EpisodeId, cdr?: RemoteCdrChoice) =>
    queryOptions({
      queryKey: pickerKeys.episodeCheck(ehrId, episodeId, cdr),
      queryFn: () => checkPickerEpisode({ data: { ehrId, episodeId, ...cdrInput(cdr) } }),
      staleTime: STALE_TIME.pickerEpisodes,
    }),
};
