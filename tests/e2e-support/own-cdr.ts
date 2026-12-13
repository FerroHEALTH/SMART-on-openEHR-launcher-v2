// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  basicAuthorization,
  createStubCdr,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  type StubCdr,
} from "../fixtures/stub-cdr";
import { createStubCdrServer } from "../fixtures/stub-cdr-http";
import { test as base } from "./hydration";
import { e2eLauncherEnv } from "./launcher-env";
import { freePort } from "./ports";
import { e2eRunDirs } from "./run-dirs";

const BASE = "/rest/openehr/v1";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const AUTHORIZATION = basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD);

/** A launcher of the worker's own, on the run's build, reading a stub CDR of the worker's own. */
interface OwnLauncher {
  readonly url: string;
  /** Gives the stub CDR a fresh state, with no failure armed, and returns it. */
  fresh(): StubCdr;
  /** Returns what the launcher has written to stdout and stderr so far. */
  output(): string;
}

/** What the worker's launcher writes while one journey runs, read when the journey asks. */
export interface LauncherLog {
  /** Returns the launcher's output since the journey started. */
  read(): string;
}

async function waitForOk(url: string, launcher: ChildProcess, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (launcher.exitCode !== null) {
      throw new Error(`the worker's launcher exited with ${launcher.exitCode}`);
    }
    const ok = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`the worker's launcher did not answer at ${url} within ${timeoutMs} ms`);
}

/**
 * The e2e `test` for a journey that arms a failure on the stub CDR (#137).
 *
 * Each worker that runs one gets a stub CDR and a launcher of its own, and each journey gets a
 * fresh stub state as `cdr`, cleared again when it ends. A failure a journey arms is consumed only
 * by that journey's requests, whatever runs in the other workers. `baseURL` names the worker's
 * launcher.
 */
export const test = base.extend<
  { cdr: StubCdr; launcherLog: LauncherLog },
  { ownLauncher: OwnLauncher }
>({
  ownLauncher: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from its first parameter.
    async ({}, use) => {
      let stub = createStubCdr(AUTHORIZATION, BASE);
      const delegate: StubCdr = {
        answer: (method, path, authorization) => stub.answer(method, path, authorization),
        failNext: (prefix) => stub.failNext(prefix),
        answerNext: (prefix, answer, method) => stub.answerNext(prefix, answer, method),
        handle: (request) => stub.handle(request),
        get received() {
          return stub.received;
        },
      };
      const server = createStubCdrServer(delegate, BASE).listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("the worker's stub CDR has no TCP address");
      }
      const cdrPort = address.port;
      const port = await freePort();
      const url = `http://localhost:${port}`;
      const dirs = e2eRunDirs(Number(process.env["LAUNCHER_E2E_PORT"]));
      const launcher = spawn("node", [`${dirs.buildDir}/output/server/index.mjs`], {
        cwd: ROOT,
        env: {
          ...process.env,
          ...e2eLauncherEnv({
            dirs,
            port,
            origin: url,
            fixtureFile: "tests/fixtures/pickers-fixture.json",
            cdrPort,
          }),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      // The worker's launcher logs every failure a journey arms; its output is shown when it does
      // not start, and a journey reads it through `launcherLog`.
      const output: string[] = [];
      launcher.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString("utf8")));
      launcher.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString("utf8")));
      try {
        await waitForOk(url, launcher, 30_000).catch((error: unknown) => {
          throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
        });
        await use({
          url,
          fresh() {
            stub = createStubCdr(AUTHORIZATION, BASE);
            return delegate;
          },
          output: () => output.join(""),
        });
      } finally {
        launcher.kill();
        server.closeAllConnections();
        server.close();
      }
    },
    { scope: "worker", timeout: 60_000 },
  ],
  baseURL: async ({ ownLauncher }, use) => {
    await use(ownLauncher.url);
  },
  launcherLog: async ({ ownLauncher }, use) => {
    const start = ownLauncher.output().length;
    await use({ read: () => ownLauncher.output().slice(start) });
  },
  cdr: async ({ ownLauncher }, use) => {
    await use(ownLauncher.fresh());
    ownLauncher.fresh();
  },
});
