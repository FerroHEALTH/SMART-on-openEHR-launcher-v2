// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

/** The ITS-REST releases a CDR may report or `CDR_ITS_REST_VERSION` may name (R5; our own design). */
export const SUPPORTED_ITS_REST_VERSIONS = ["1.0.2", "1.0.3", "1.1.0"] as const;

/** One supported ITS-REST release. */
export type ItsRestVersion = (typeof SUPPORTED_ITS_REST_VERSIONS)[number];

/** Returns the supported release `value` names exactly, or `undefined` for any other text. */
export function supportedItsRestVersion(value: string): ItsRestVersion | undefined {
  return SUPPORTED_ITS_REST_VERSIONS.find((supported) => supported === value);
}

const text = z.string().max(200);

// NOTE: ITS-REST 1.1.0 `schemas/others/Options.yaml`: every member is optional in the schema; R5
// requires restapi_specs_version.
/**
 * The answer to `OPTIONS {base}/` the launcher reads: the ITS-REST `Options` schema with
 * `restapi_specs_version` required.
 */
export const optionsSchema = z.object({
  solution: text.optional(),
  solution_version: text.optional(),
  vendor: text.optional(),
  restapi_specs_version: text,
  endpoints: z.array(z.string().max(200)).max(100).optional(),
});
