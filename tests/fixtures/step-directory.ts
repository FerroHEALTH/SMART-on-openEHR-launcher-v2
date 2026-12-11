// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { cdrStepDirectory, type StepDirectory } from "../../src/server/authorize/steps/directory";
import { createCdrClient } from "../../src/server/cdr/client";
import { CdrCredential } from "../../src/server/cdr/config";
import type { Clock } from "../../src/server/clock";
import { type LaunchFixture, launchFixtureSchema } from "../../src/server/fixture/schema";
import e2eFixture from "./pickers-fixture.json";
import { basicAuthorization, createStubCdr, type StubCdr, stubCdrFetch } from "./stub-cdr";

// The step directory of the unit tests: the real CDR-backed directory over the stub CDR and the
// e2e fixture, so the step pages are tested against the same reads the server makes.

const BASE = "http://cdr.example.test/rest/openehr/v1";
const AUTH = basicAuthorization("launcher", "pw");

/** The e2e fixture, parsed. */
export const STEP_FIXTURE: LaunchFixture = launchFixtureSchema.parse(e2eFixture);

/**
 * Returns a step directory over a fresh stub CDR. `arm` can make the stub fail a later request;
 * `fixture` replaces the e2e fixture.
 */
export function stubStepDirectory(
  clock: Clock,
  options: { arm?: (stub: StubCdr) => void; fixture?: LaunchFixture } = {},
): StepDirectory {
  const stub = createStubCdr(AUTH);
  options.arm?.(stub);
  const client = createCdrClient(
    { baseUrl: BASE, credential: new CdrCredential(AUTH, "CDR_PASSWORD"), requestTimeoutMs: 1000 },
    stubCdrFetch(stub, BASE),
  );
  const fixture = options.fixture ?? STEP_FIXTURE;
  return cdrStepDirectory(async () => ({ client, fixture }), clock);
}
