// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueries, useSuspenseQuery } from "@tanstack/react-query";
import type { EhrId } from "@/lib/launch/ids";
import type { CdrProblem, EhrDiscovery, PickerEhr } from "@/lib/pickers/types";
import { pickerQueries } from "@/server/pickers/queries";
import { usePickerCdr } from "./picker-cdr";

/** A picked `ehr_id` that is not in the list and whose CDR read has not given a row. */
export interface UnresolvedEhr {
  readonly ehrId: EhrId;
  /** The CDR's refusal, or `null` while the read runs. */
  readonly problem: CdrProblem | null;
}

/** The rows of the EHR picker, or the CDR problem that stopped the list. */
export type EhrRows =
  | {
      readonly ok: true;
      /** The listed EHRs, then the picked ones added by `ehr_id` that the CDR has read. */
      readonly rows: readonly PickerEhr[];
      readonly listedCount: number;
      readonly discovery: EhrDiscovery;
      readonly unresolved: readonly UnresolvedEhr[];
    }
  | { readonly ok: false; readonly problem: CdrProblem };

/**
 * Reads the EHR list and the picked `ehr_id`s it does not hold, so the picker and the chips name
 * every picked EHR.
 */
export function useEhrRows(picked: readonly EhrId[]) {
  const cdr = usePickerCdr();
  const list = useSuspenseQuery(pickerQueries.ehrList(cdr));
  const listed = list.data.ok ? list.data.ehrs : [];
  const listedIds = new Set<string>(listed.map((ehr) => ehr.ehrId));
  const extra = picked.filter((ehrId) => !listedIds.has(ehrId));
  const checks = useQueries({ queries: extra.map((ehrId) => pickerQueries.ehrCheck(ehrId, cdr)) });

  if (!list.data.ok) {
    return { list, data: { ok: false, problem: list.data.problem } satisfies EhrRows };
  }
  const added: PickerEhr[] = [];
  const unresolved: UnresolvedEhr[] = [];
  extra.forEach((ehrId, index) => {
    const answer = checks[index]?.data;
    if (answer?.ok === true) {
      added.push(answer.ehr);
    } else {
      unresolved.push({ ehrId, problem: answer === undefined ? null : answer.problem });
    }
  });
  const data: EhrRows = {
    ok: true,
    rows: [...listed, ...added],
    listedCount: listed.length,
    discovery: list.data.discovery,
    unresolved,
  };
  return { list, data };
}
