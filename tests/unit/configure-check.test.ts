// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CDR_CHECK_TIMEOUT_MS, checkCdr } from "../../scripts/dev/check-cdr.ts";
import {
  type Ask,
  HELP,
  runConfigure,
  SANDBOX_LOGIN_HINT,
} from "../../scripts/dev/configure-lib.ts";
import type { Fetch } from "../../src/server/cdr/client.ts";
import {
  basicAuthorization,
  createStubCdr,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  stubCdrFetch,
} from "../fixtures/stub-cdr.ts";

const STUB = "http://127.0.0.1:3101/rest/openehr/v1";
const stubFetch = stubCdrFetch(
  createStubCdr(basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD)),
  STUB,
);
const REFUSED =
  "Checked the CDR: the CDR refused the login (401): run pnpm configure --force with the right user and password.";

let root: string;
let logged: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "launcher-configure-check-"));
  logged = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const configure = (argv: string[], options: { stdin?: string; fetch?: Fetch; ask?: Ask } = {}) =>
  runConfigure(argv, {
    root,
    env: {},
    ask: options.ask,
    readStdin: () => Promise.resolve(options.stdin ?? ""),
    stdinIsTerminal: false,
    log: (line) => {
      logged.push(line);
    },
    cdrFetch: () => options.fetch ?? stubFetch,
  });

const basic = (username: string) => [
  "--yes",
  "--cdr-url",
  STUB,
  "--cdr-username",
  username,
  "--cdr-password-stdin",
];

describe("the CDR check of pnpm configure", () => {
  it("says the CDR answered when it accepts the login", async () => {
    expect(await configure(basic(STUB_CDR_USERNAME), { stdin: STUB_CDR_PASSWORD })).toBe(0);
    expect(logged.join("\n")).toContain("Checked the CDR: the CDR answered.");
  });

  it("tells a developer with --cdr-auth none at once that the CDR refuses, and still writes the file", async () => {
    expect(await configure(["--yes", "--cdr-auth", "none", "--cdr-url", STUB])).toBe(0);
    expect(logged.join("\n")).toContain(REFUSED);
    expect(parseEnv(await readFile(join(root, ".env"), "utf8"))["CDR_AUTH"]).toBe("none");
  });

  it("says the CDR refused a wrong password, and prints neither the password nor the user", async () => {
    const wrong = "wrong-password-value-91x";
    expect(await configure(basic("someone-else"), { stdin: wrong })).toBe(0);
    const text = logged.join("\n");
    expect(text).toContain(REFUSED);
    expect(text).not.toContain(wrong);
    expect(text).not.toContain(Buffer.from(`someone-else:${wrong}`).toString("base64"));
  });

  it("sends one bounded query with the chosen login", async () => {
    const fetchFn = vi.fn<Fetch>(stubFetch);
    await configure(basic(STUB_CDR_USERNAME), { stdin: STUB_CDR_PASSWORD, fetch: fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${STUB}/query/aql`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("authorization")).toBe(
      basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD),
    );
  });
});

describe("checkCdr", () => {
  it("names a refused connection by its code alone", async () => {
    const fetchFn: Fetch = () =>
      Promise.reject(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), {
            code: "ECONNREFUSED",
          }),
        }),
      );
    const line = await checkCdr({ url: "http://127.0.0.1:9/rest/openehr/v1" }, fetchFn);
    expect(line).toBe(
      "Checked the CDR: the CDR could not be reached: the connection failed (ECONNREFUSED).",
    );
  });

  it("says the CDR could not be reached when it does not answer in time", async () => {
    const fetchFn: Fetch = () =>
      Promise.reject(new DOMException("The operation timed out.", "TimeoutError"));
    expect(await checkCdr({ url: STUB }, fetchFn)).toBe(
      `Checked the CDR: the CDR could not be reached: no answer within ${CDR_CHECK_TIMEOUT_MS / 1000} s.`,
    );
  });

  it("says the CDR answered, but not as ITS-REST defines, for another status", async () => {
    const fetchFn: Fetch = () => Promise.resolve(new Response("{}", { status: 500 }));
    expect(await checkCdr({ url: STUB }, fetchFn)).toBe(
      "Checked the CDR: the CDR answered, but not as ITS-REST defines: The configured CDR answered 500 to POST /query/aql, where ITS-REST defines 200.",
    );
  });
});

describe("where the FerroEHR sandbox's demo login is published", () => {
  it("is in --help, as the sign-in page URL", () => {
    expect(HELP).toContain("published on its sign-in page, https://sandbox.ferroehr.eu/");
  });

  it("is shown before the first question of the interactive prompt", async () => {
    const replies = [STUB, "none"];
    const ask: Ask = () => {
      expect(logged).toContain(SANDBOX_LOGIN_HINT);
      return Promise.resolve(replies.shift() ?? "");
    };
    await configure([], { ask });
    expect(logged.filter((line) => line === SANDBOX_LOGIN_HINT)).toHaveLength(1);
  });
});
