// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// `pnpm test:setup`: proves the three commands of a new developer in a temporary copy of the
// checkout, with no launcher variable exported: `pnpm install`, `pnpm configure` (here with
// --yes against the stub CDR) and `pnpm dev`, then `pnpm build` and `pnpm start`. It also
// proves that a refused configuration ends `pnpm dev` once, with every problem, and that a
// real environment variable wins over `.env`. It never reads the developer's own `.env`: the
// copy takes the files git tracks or would track, and git ignores `.env`.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../e2e-support/ports.ts";
import { basicAuthorization } from "../fixtures/stub-cdr.ts";

const source = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

/** The environment of a new developer: no launcher, CDR or port variable. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(LAUNCHER_|CDR_|REMOTE_CDR_|PORT$|NODE_ENV$|NITRO_)/.test(name)) continue;
    env[name] = value;
  }
  return env;
}

function run(dir: string, args: readonly string[], env = cleanEnv()): void {
  console.warn(`$ pnpm ${args.join(" ")}`);
  execFileSync("pnpm", args, { cwd: dir, env, stdio: "inherit" });
}

function start(dir: string, command: string, args: readonly string[], env = cleanEnv()) {
  const child = spawn(command, args, { cwd: dir, env, detached: true, stdio: "pipe" });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  return { child, output: () => output };
}

function stop(child: ChildProcess): void {
  if (child.pid !== undefined && child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // NOTE: no specification governs this: our own design; the group may have exited already.
    }
  }
}

async function expectOk(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status === 200) return;
      last = `status ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer 200 within ${timeoutMs} ms: ${last}`);
}

async function serves(dir: string, args: readonly string[], port: number): Promise<void> {
  const server = start(dir, "pnpm", args);
  try {
    for (const path of ["/healthz", "/.well-known/smart-configuration"]) {
      await expectOk(`http://localhost:${port}${path}`, 120_000);
      console.warn(`ok: pnpm ${args.join(" ")} answers 200 on ${path}`);
    }
  } catch (error) {
    console.error(server.output());
    throw error;
  } finally {
    stop(server.child);
  }
}

async function stopsOnRefusal(dir: string): Promise<void> {
  const env = { ...cleanEnv(), LAUNCHER_ORIGIN: "ftp://launch.example.org" };
  const dev = start(dir, "pnpm", ["dev"], env);
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop(dev.child);
      reject(new Error(`pnpm dev kept running on a refused configuration:\n${dev.output()}`));
    }, 60_000);
    dev.child.on("exit", (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  const output = dev.output();
  if (
    code === 0 ||
    !output.includes("LAUNCHER_ORIGIN uses ftp") ||
    !output.includes("run `pnpm configure`")
  ) {
    throw new Error(`pnpm dev did not stop with the refusal (exit ${code}):\n${output}`);
  }
  if (output.includes("Restarting env runner")) {
    throw new Error(`pnpm dev restarted its worker on a refused configuration:\n${output}`);
  }
  console.warn("ok: pnpm dev stops once on a refused configuration, and the environment wins");
}

const dir = await mkdtemp(join(tmpdir(), "launcher-fresh-"));
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
  { cwd: source, encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file !== "");
let stub: ChildProcess | undefined;
try {
  for (const file of files) {
    await cp(join(source, file), join(dir, file), { recursive: true, force: true }).catch(
      (error: unknown) => {
        // NOTE: no specification governs this: our own design; a file deleted in the working
        // tree but still in the index has nothing to copy.
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      },
    );
  }
  console.warn(`copied ${files.length} files of ${source} into ${dir}`);
  run(dir, ["install", "--frozen-lockfile", "--prefer-offline"]);

  const stubPort = await freePort();
  stub = spawn("node", ["tests/stub-cdr/server.ts"], {
    cwd: dir,
    env: {
      ...cleanEnv(),
      STUB_CDR_PORT: String(stubPort),
      STUB_CDR_AUTHORIZATION: basicAuthorization("unused", "unused"),
    },
    stdio: "inherit",
  });
  await expectOk(`http://127.0.0.1:${stubPort}/__health`, 30_000);

  const port = await freePort();
  run(dir, [
    "configure",
    "--yes",
    "--port",
    String(port),
    "--cdr-auth",
    "none",
    "--cdr-url",
    `http://127.0.0.1:${stubPort}/rest/openehr/v1`,
  ]);
  await serves(dir, ["dev"], port);
  run(dir, ["build"]);
  await serves(dir, ["start"], port);
  await stopsOnRefusal(dir);
  console.warn("ok: a fresh checkout runs with pnpm install, pnpm configure and pnpm dev");
} finally {
  if (stub !== undefined) stub.kill();
  await rm(dir, { recursive: true, force: true });
}
