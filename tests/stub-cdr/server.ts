// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The stub CDR the e2e journeys run the launcher against, so no journey reaches a real CDR:
// `node tests/stub-cdr/server.ts`, with STUB_CDR_PORT and STUB_CDR_AUTHORIZATION set.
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

createStubCdrServer(stub, BASE, (url, request, response) => {
  if (request.method === "POST" && url.pathname === "/__control/fail-next") {
    stub.failNext(url.searchParams.get("prefix") ?? "/");
    response.writeHead(204).end();
    return true;
  }
  if (url.pathname === "/__health") {
    response.writeHead(200).end("ok");
    return true;
  }
  return false;
}).listen(port, "127.0.0.1");
