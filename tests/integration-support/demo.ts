// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const demoSchema = z.object({
  template: z.object({ id: z.string() }),
  compositionsPerEhr: z.int(),
  ehrs: z.array(
    z.object({
      ehrId: z.string(),
      status: z.enum(["active", "not-queryable", "not-modifiable"]),
    }),
  ),
  storedQueries: z.array(z.object({ name: z.string(), version: z.string(), q: z.string() })),
});

/** The synthetic data the stack's CDR holds (tests/integration/seed/demo-data.json). */
export const DEMO = demoSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), "tests/integration/seed/demo-data.json"), "utf8")),
);

function ehrWith(status: "active" | "not-queryable" | "not-modifiable", index = 0): string {
  const ehr = DEMO.ehrs.filter((candidate) => candidate.status === status)[index];
  if (ehr === undefined) throw new Error(`the demo data has no ${status} EHR ${index}`);
  return ehr.ehrId;
}

/** Patient 1 of the fixture, which takes writes. */
export const EHR_ACTIVE = ehrWith("active");
/** Patient 2 of the fixture, another EHR that takes writes. */
export const EHR_OTHER = ehrWith("active", 1);
/** Patient 7: `is_queryable` false, so population queries leave it out (RM EHR IM §4.8.5). */
export const EHR_NOT_QUERYABLE = ehrWith("not-queryable");
/** Patient 8: `is_modifiable` false, so the CDR refuses writes (RM EHR IM §4.8.5). */
export const EHR_NOT_MODIFIABLE = ehrWith("not-modifiable");

/** The episode folder every demo EHR holds (docs/architecture.md, section 3.11, E2). */
export const EPISODE = "episodes/episode-1";

/** The stored query that reads one EHR through a `$ehr_id` root predicate. */
export const NOTES_QUERY = "org.example.launcher::ehr_notes";
/** The stored population query over every queryable EHR. */
export const POPULATION_QUERY = "org.example.launcher::population";
