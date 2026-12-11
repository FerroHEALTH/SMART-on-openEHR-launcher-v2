// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Loaded with `node --import` before the e2e launcher server, never in a deployed image: it
// installs a remote CDR network that resolves the synthetic stub host to loopback and trusts the
// stub's throwaway certificate only, so the remote CDR journey reaches the https stub CDR.
import { readFileSync } from "node:fs";

const caFile = process.env["REMOTE_CDR_TEST_CA_FILE"];
const host = process.env["REMOTE_CDR_TEST_HOST"];
if (caFile === undefined || host === undefined) {
  console.error("REMOTE_CDR_TEST_CA_FILE and REMOTE_CDR_TEST_HOST are required");
  process.exit(1);
}
const ca = readFileSync(caFile, "utf8");

Reflect.set(globalThis, Symbol.for("smart-on-openehr-launcher.remote-cdr.test-network"), {
  resolve: async (name: string) => {
    if (name !== host) throw new Error(`the e2e network resolves ${host} only`);
    return [{ address: "127.0.0.1", family: 4 }];
  },
  addressAllowed: (address: string) => address === "127.0.0.1",
  ca: [ca],
});
