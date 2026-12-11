// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The stub CDR the e2e journeys run the launcher against, so no journey reaches a real CDR:
// `node tests/stub-cdr/server.ts`, with STUB_CDR_PORT and STUB_CDR_AUTHORIZATION set.
import { readFileSync } from "node:fs";
import { createStubCdr } from "../fixtures/stub-cdr.ts";
import { createStubCdrServer } from "../fixtures/stub-cdr-http.ts";

const BASE = "/rest/openehr/v1";
const port = Number(process.env["STUB_CDR_PORT"] ?? "3101");
const authorization = process.env["STUB_CDR_AUTHORIZATION"];
if (authorization === undefined || authorization === "") {
  console.error("STUB_CDR_AUTHORIZATION is required");
  process.exit(1);
}
const stub = createStubCdr(authorization, BASE);

// A journey that arms a failure uses a stub of its worker's own (tests/e2e-support/own-cdr.ts),
// so this shared stub takes no control request.
createStubCdrServer(stub, BASE, (url, _request, response) => {
  if (url.pathname === "/__health") {
    response.writeHead(200).end("ok");
    return true;
  }
  return false;
}).listen(port, "127.0.0.1");

// A second stub over https stands in for a CDR the developer names (the remote CDR journey).
const remotePort = process.env["STUB_REMOTE_CDR_PORT"];
const remoteAuthorization = process.env["STUB_REMOTE_CDR_AUTHORIZATION"];
const tlsDir = process.env["STUB_REMOTE_CDR_TLS_DIR"];
if (remotePort !== undefined && remoteAuthorization !== undefined && tlsDir !== undefined) {
  const tls = {
    cert: readFileSync(`${tlsDir}/cert.pem`, "utf8"),
    key: readFileSync(`${tlsDir}/key.pem`, "utf8"),
  };
  const remote = createStubCdr(remoteAuthorization, BASE);
  createStubCdrServer(remote, BASE, () => false, tls).listen(Number(remotePort), "127.0.0.1");
}
