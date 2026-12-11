// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { peopleFromFixture } from "../../src/server/demo/people";
import { launchFixtureSchema } from "../../src/server/fixture/schema";
import e2eFixture from "./pickers-fixture.json";

/**
 * The simulated users of the e2e fixture: `EHR_1` is `patient-01`, `EHR_2` has no fixture patient,
 * and `practitioner-01` is Maren Okafor.
 */
export const testPeople = peopleFromFixture(launchFixtureSchema.parse(e2eFixture));
