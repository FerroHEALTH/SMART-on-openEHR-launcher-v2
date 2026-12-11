// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// `pnpm test:setup`: proves the three commands of a new developer in a temporary copy of the
// checkout, with no launcher variable exported: `pnpm install`, `pnpm configure` (here with
// --yes against the stub CDR) and `pnpm dev`, then `pnpm build` and `pnpm start`. It also
// proves that a refused configuration ends `pnpm dev` and `pnpm start` with the problem, and
// that a real environment variable wins over `.env`, and that a stale exported
// LAUNCHER_SEAL_KEY_FILE is named by `pnpm configure` and by the refusal. It never reads the developer's own `.env`: the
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

/**
 * Runs `pnpm <script>` with a refused variable in the environment, which wins over `.env`, and
 * proves it exits non-zero with the problem while `/healthz` never answers 200.
 */
async function stopsOnRefusal(
  dir: string,
  script: "dev" | "start",
  port: number,
  change: Readonly<Record<string, string>>,
  problem: string,
): Promise<string> {
  const what = `pnpm ${script} with ${JSON.stringify(change)}`;
  const server = start(dir, "pnpm", [script], { ...cleanEnv(), ...change });
  let exited = false;
  const code = new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop(server.child);
      reject(new Error(`${what} kept running on a refused configuration:\n${server.output()}`));
    }, 60_000);
    server.child.on("exit", (exitCode) => {
      exited = true;
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  while (!exited) {
    const status = await fetch(`http://localhost:${port}/healthz`).then(
      (response) => response.status,
      () => undefined,
    );
    if (status === 200) {
      stop(server.child);
      throw new Error(`${what} answered 200 on /healthz:\n${server.output()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const exitCode = await code;
  const output = server.output();
  if (exitCode === 0 || !output.includes(problem) || !output.includes("run `pnpm configure`")) {
    throw new Error(`${what} did not stop with the refusal (exit ${exitCode}):\n${output}`);
  }
  console.warn(`ok: ${what} stops with "${problem}" and never answers /healthz`);
  return output;
}

async function stopsOnRefusals(dir: string, port: number): Promise<void> {
  const origin = { LAUNCHER_ORIGIN: "ftp://launch.example.org" };
  const dev = await stopsOnRefusal(dir, "dev", port, origin, "LAUNCHER_ORIGIN uses ftp");
  if (dev.includes("Restarting env runner")) {
    throw new Error(`pnpm dev restarted its worker on a refused configuration:\n${dev}`);
  }
  await stopsOnRefusal(dir, "start", port, origin, "LAUNCHER_ORIGIN uses ftp");
  // NOTE: no specification governs this: our own design; an empty CDR_BASE_URL in the
  // environment hides the value in `.env` (node --env-file) and counts as unset.
  await stopsOnRefusal(dir, "start", port, { CDR_BASE_URL: "" }, "CDR_BASE_URL is required");
}

/**
 * Proves that a `LAUNCHER_SEAL_KEY_FILE` an earlier setup left exported is named by
 * `pnpm configure` with its fix, and stops `pnpm dev` and `pnpm start` with where each value of
 * the clash came from.
 */
async function namesStaleExport(
  dir: string,
  port: number,
  configureArgs: readonly string[],
): Promise<void> {
  const stale = { LAUNCHER_SEAL_KEY_FILE: "stale/seal-key" };
  const args = [...configureArgs, "--force"];
  console.warn(`$ pnpm ${args.join(" ")} with ${JSON.stringify(stale)}`);
  const configured = execFileSync("pnpm", args, {
    cwd: dir,
    env: { ...cleanEnv(), ...stale },
    encoding: "utf8",
  });
  console.warn(configured);
  const warning =
    "LAUNCHER_SEAL_KEY_FILE clashes with LAUNCHER_SEAL_KEY in .env, so the launcher refuses to start: run `unset LAUNCHER_SEAL_KEY_FILE`";
  if (!configured.includes(warning) || configured.includes(stale.LAUNCHER_SEAL_KEY_FILE)) {
    throw new Error(
      "pnpm configure did not name the exported LAUNCHER_SEAL_KEY_FILE by name alone",
    );
  }
  console.warn("ok: pnpm configure names an exported LAUNCHER_SEAL_KEY_FILE and its fix");
  const clash = "LAUNCHER_SEAL_KEY and LAUNCHER_SEAL_KEY_FILE are both set";
  for (const script of ["dev", "start"] as const) {
    const output = await stopsOnRefusal(dir, script, port, stale, clash);
    for (const origin of [
      "LAUNCHER_SEAL_KEY is in the dotenv file .env",
      "LAUNCHER_SEAL_KEY_FILE is exported in the environment (run `unset LAUNCHER_SEAL_KEY_FILE` or open a new terminal)",
    ]) {
      if (!output.includes(origin)) {
        throw new Error(`pnpm ${script} did not say "${origin}":\n${output}`);
      }
    }
    console.warn(`ok: pnpm ${script} names where each value of the clash came from`);
  }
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
  const configureArgs = [
    "configure",
    "--yes",
    "--port",
    String(port),
    "--cdr-auth",
    "none",
    "--cdr-url",
    `http://127.0.0.1:${stubPort}/rest/openehr/v1`,
  ];
  console.warn(`$ pnpm ${configureArgs.join(" ")}`);
  const configured = execFileSync("pnpm", configureArgs, {
    cwd: dir,
    env: cleanEnv(),
    encoding: "utf8",
  });
  console.warn(configured);
  // The stub CDR asks for a login, so the check reports the refusal straight away.
  if (!configured.includes("Checked the CDR: the CDR refused the login (401)")) {
    throw new Error("pnpm configure did not report that the stub CDR refused the login");
  }
  console.warn("ok: pnpm configure reports that the CDR refused a run without a login");
  await serves(dir, ["dev"], port);
  run(dir, ["build"]);
  await serves(dir, ["start"], port);
  await stopsOnRefusals(dir, port);
  await namesStaleExport(dir, port, configureArgs);
  console.warn("ok: a fresh checkout runs with pnpm install, pnpm configure and pnpm dev");
} finally {
  if (stub !== undefined) stub.kill();
  await rm(dir, { recursive: true, force: true });
}
