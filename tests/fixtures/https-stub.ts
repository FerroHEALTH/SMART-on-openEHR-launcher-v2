// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The synthetic host name every remote CDR test reaches. */
export const STUB_HOST = "cdr.example.test";

/** A throwaway TLS identity for one host: a self-signed certificate and its key, as PEM. */
export interface TlsIdentity {
  readonly cert: string;
  readonly key: string;
}

/**
 * Generates a throwaway self-signed P-256 certificate for `host` with openssl, valid one day; no
 * key is committed.
 */
export function testTlsIdentity(host: string = STUB_HOST): TlsIdentity {
  const dir = mkdtempSync(join(tmpdir(), "launcher-tls-"));
  try {
    const key = join(dir, "key.pem");
    const cert = join(dir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        `/CN=${host}`,
        "-addext",
        `subjectAltName=DNS:${host}`,
      ],
      { stdio: "ignore" },
    );
    return { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** An https server on a loopback port that stands in for a CDR the developer names. */
export interface HttpsStub {
  readonly port: number;
  /** The ITS-REST base URL of the stub under {@link STUB_HOST}. */
  readonly baseUrl: string;
  /** The requests the stub saw: method, path and the `authorization` header. */
  readonly seen: { method: string; path: string; authorization: string | undefined }[];
  close(): Promise<void>;
}

/** Starts an https stub CDR with `identity` that answers with `listener`. */
export async function startHttpsStub(
  identity: TlsIdentity,
  listener: RequestListener,
): Promise<HttpsStub> {
  const seen: HttpsStub["seen"] = [];
  const server = createServer({ cert: identity.cert, key: identity.key }, (request, response) => {
    seen.push({
      method: request.method ?? "",
      path: request.url ?? "",
      authorization: request.headers.authorization,
    });
    listener(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return {
    port: address.port,
    baseUrl: `https://${STUB_HOST}:${address.port}/openehr/rest/v1`,
    seen,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * Answers `OPTIONS` and a population AQL as an ITS-REST 1.1.0 CDR does; a path below
 * `/elsewhere` is a 404, as a server that is no CDR answers.
 */
export const conformingCdr: RequestListener = (request, response) => {
  const json = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.url?.startsWith("/elsewhere") === true) {
    json(404, {});
    return;
  }
  if (request.method === "OPTIONS") {
    json(200, {
      solution: "Stub CDR",
      solution_version: "1.0.0",
      vendor: "Example",
      restapi_specs_version: "1.1.0",
      endpoints: ["/ehr", "/query", "/definition"],
    });
    return;
  }
  if (request.method === "POST" && request.url?.endsWith("/query/aql") === true) {
    json(200, { columns: [{ name: "ehr_id" }], rows: [] });
    return;
  }
  json(404, {});
};
