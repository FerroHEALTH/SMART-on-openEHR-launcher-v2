// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigureError, runConfigure } from "../../scripts/dev/configure-lib.ts";
import type { Fetch } from "../../src/server/cdr/client.ts";
import type { CdrTrust } from "../../src/server/cdr/trust.ts";
import { testTlsIdentity } from "../fixtures/https-stub.ts";
import { basicAuthorization, createStubCdr, stubCdrFetch } from "../fixtures/stub-cdr.ts";

const HTTPS_CDR = "https://cdr.example.org/rest/openehr/v1";
const identity = testTlsIdentity("cdr.example.org");
let root: string;
let logged: string[];
let cdrFetch: ReturnType<typeof vi.fn<(trust: CdrTrust) => Fetch>>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "launcher-configure-transport-"));
  logged = [];
  await writeFile(join(root, "ca.pem"), identity.cert);
  await writeFile(join(root, "key.pem"), identity.key);
  cdrFetch = vi.fn(() =>
    stubCdrFetch(createStubCdr(basicAuthorization("demo", "demo-pw")), HTTPS_CDR),
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const configure = (argv: string[], stdin = "demo-pw") =>
  runConfigure(argv, {
    root,
    env: {},
    ask: undefined,
    readStdin: () => Promise.resolve(stdin),
    stdinIsTerminal: false,
    log: (line) => {
      logged.push(line);
    },
    cdrFetch,
  });

const basic = (url: string, ...more: string[]) => [
  "--yes",
  "--cdr-url",
  url,
  "--cdr-username",
  "demo",
  "--cdr-password-stdin",
  ...more,
];

async function refusal(argv: string[]): Promise<string> {
  const error = await configure(argv).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConfigureError);
  return error instanceof ConfigureError ? error.message : "";
}

describe("pnpm configure with a Basic login over plaintext (RFC 7617 §4)", () => {
  it("refuses an http CDR URL on a public host and writes no .env", async () => {
    expect(await refusal(basic("http://cdr.example.org/rest/openehr/v1"))).toBe(
      "the CDR URL uses http with CDR_AUTH=basic, which sends the CDR password in cleartext to cdr.example.org: use https, or a loopback host or a single-label service name (RFC 7617 section 4)",
    );
    await expect(readFile(join(root, ".env"), "utf8")).rejects.toThrow(/ENOENT/);
  });

  it("takes an http CDR URL on a loopback host, reached through any address", async () => {
    expect(await configure(basic("http://127.0.0.1:8080/rest/openehr/v1"))).toBe(0);
    expect(cdrFetch).toHaveBeenCalledWith({ ca: undefined, privateOnly: false });
  });

  it("checks a single-label http host through private addresses only", async () => {
    expect(await configure(basic("http://ferroehr:8080/rest/openehr/v1"))).toBe(0);
    expect(cdrFetch).toHaveBeenCalledWith({ ca: undefined, privateOnly: true });
  });
});

describe("pnpm configure --cdr-ca-file", () => {
  it("writes CDR_CA_FILE and checks the CDR trusting its certificates", async () => {
    expect(await configure(basic(HTTPS_CDR, "--cdr-ca-file", "ca.pem"))).toBe(0);
    const env = parseEnv(await readFile(join(root, ".env"), "utf8"));
    expect(env["CDR_CA_FILE"]).toBe("ca.pem");
    expect(cdrFetch).toHaveBeenCalledWith({ ca: [identity.cert.trim()], privateOnly: false });
    expect(logged.join("\n")).toContain("  CDR_CA_FILE=ca.pem");
  });

  it("checks the CDR with the default trust store alone without it", async () => {
    expect(await configure(basic(HTTPS_CDR))).toBe(0);
    expect(cdrFetch).toHaveBeenCalledWith({ ca: undefined, privateOnly: false });
    expect(parseEnv(await readFile(join(root, ".env"), "utf8"))["CDR_CA_FILE"]).toBeUndefined();
  });

  it.each([
    [
      "an http CDR URL",
      [
        "--yes",
        "--cdr-auth",
        "none",
        "--cdr-url",
        "http://ferroehr:8080/v1",
        "--cdr-ca-file",
        "ca.pem",
      ],
      "--cdr-ca-file needs an https CDR URL: over http no certificate is checked",
    ],
    [
      "a file that does not exist",
      basic(HTTPS_CDR, "--cdr-ca-file", "missing.pem"),
      "CDR_CA_FILE names missing.pem, which does not exist",
    ],
    [
      "a file that holds a private key",
      basic(HTTPS_CDR, "--cdr-ca-file", "key.pem"),
      "CDR_CA_FILE names key.pem, which holds a PRIVATE KEY block; keep only CERTIFICATE blocks",
    ],
  ])("refuses %s", async (_, argv, message) => {
    expect(await refusal(argv)).toBe(message);
  });
});
