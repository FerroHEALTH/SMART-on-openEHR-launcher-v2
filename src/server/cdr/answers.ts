// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

/** Parses the fields of an `EHR` (ITS-REST `ehr_get_by_id`, canonical JSON) the pickers read. */
export const ehrAnswerSchema = z.looseObject({
  ehr_id: z.looseObject({ value: z.string() }),
  time_created: z.looseObject({ value: z.string() }).optional(),
});

/** Parses the flags of an `EHR_STATUS` (RM EHR IM §4.8.5) the pickers show. */
export const ehrStatusAnswerSchema = z.looseObject({
  is_queryable: z.boolean(),
  is_modifiable: z.boolean(),
});

/** The fields of a `FOLDER` (RM Common IM §5.2.2) the episode picker reads. */
export interface FolderAnswer {
  readonly name: { readonly value: string };
  readonly folders?: readonly FolderAnswer[] | undefined;
  readonly items?: readonly unknown[] | undefined;
}

/** Parses a `FOLDER` tree in canonical JSON. */
export const folderAnswerSchema: z.ZodType<FolderAnswer> = z.lazy(() =>
  z.looseObject({
    name: z.looseObject({ value: z.string() }),
    folders: z.array(folderAnswerSchema).optional(),
    items: z.array(z.unknown()).optional(),
  }),
);

/** Parses an AQL `RESULTSET` (ITS-REST `schemas/query/ResultSet.yaml`) to its rows. */
export const resultSetAnswerSchema = z.looseObject({
  rows: z.array(z.array(z.unknown())),
});
