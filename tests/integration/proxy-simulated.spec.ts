// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { REQUEST_SIMULATED_ERRORS, type SimulatedError } from "../../src/lib/launch/options";
import { expect, test } from "../e2e-support/hydration";
import { DEMO, EHR_ACTIVE } from "../integration-support/demo";
import { accessToken, type ClientKind, launch } from "../integration-support/flow";
import { expectChallenge, jsonOf, proxyCall, rowsOf } from "../integration-support/proxy";

const TEMPLATE = encodeURIComponent(DEMO.template.id);
const SCOPE = `launch/patient patient/composition-${TEMPLATE}.crud patient/aql-*.s`;
const CLIENTS: readonly ClientKind[] = [
  "public",
  "confidential-symmetric",
  "confidential-asymmetric",
];

async function tokenOf(baseURL: string, client: ClientKind, simulatedError?: SimulatedError) {
  const launched = await launch(baseURL, {
    launchType: "standalone",
    client,
    scope: SCOPE,
    ehrId: EHR_ACTIVE,
    ...(simulatedError === undefined ? {} : { simulatedError }),
  });
  return { base: launched.proxyBase, token: accessToken(launched) };
}

/** Returns the uids of the compositions of the EHR in context, read with a normal token. */
async function compositions(base: string, token: string): Promise<unknown[]> {
  const q = `SELECT c/uid/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}'] CONTAINS COMPOSITION c`;
  const answer = await proxyCall(base, token, "POST", "/query/aql", { body: { q } });
  expect(answer.status).toBe(200);
  return rowsOf(answer).map((row) => row[0]);
}

test.describe("simulated invalid and expired tokens in front of the seeded CDR (RFC 6750 §3.1)", () => {
  for (const client of CLIENTS) {
    for (const choice of REQUEST_SIMULATED_ERRORS) {
      test(`refuses a write of a ${client} client under ${choice} and the CDR never sees it`, async ({
        baseURL,
      }) => {
        const normal = await tokenOf(baseURL ?? "", client);
        const simulated = await tokenOf(baseURL ?? "", client, choice);
        const before = await compositions(normal.base, normal.token);
        const uid = before[0];
        if (typeof uid !== "string") throw new Error("the demo EHR holds no composition");
        const { uid: _uid, ...body } = jsonOf(
          await proxyCall(
            normal.base,
            normal.token,
            "GET",
            `/ehr/${EHR_ACTIVE}/composition/${uid}`,
          ),
        );

        const write = await proxyCall(
          simulated.base,
          simulated.token,
          "POST",
          `/ehr/${EHR_ACTIVE}/composition`,
          { body, headers: { Prefer: "return=minimal" } },
        );
        expectChallenge(write, 401, "invalid_token", simulated.base);
        expect(jsonOf(write)["error_description"]).toContain(
          `simulated by the launch options (simulatedError ${choice})`,
        );
        const read = await proxyCall(simulated.base, simulated.token, "GET", `/ehr/${EHR_ACTIVE}`);
        expectChallenge(read, 401, "invalid_token", simulated.base);

        // NOTE: no specification governs this: our own design (#24); the CDR holds exactly the
        // compositions it held, so the refused write never reached it.
        expect((await compositions(normal.base, normal.token)).sort()).toEqual(before.sort());
      });
    }
  }
});
