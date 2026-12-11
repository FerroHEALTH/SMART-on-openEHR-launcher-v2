// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Starts and stops the integration stack (docker/compose.integration.yml on top of
// docker/compose.yml): a seeded FerroEHR CDR beside the launcher image.
//
//   node scripts/integration/stack.ts up     writes fresh credentials and keys, pulls the Docker
//                                            Hub images with retries, builds or takes
//                                            LAUNCHER_IMAGE, starts the stack and waits for it
//   node scripts/integration/stack.ts logs   prints every service's log
//   node scripts/integration/stack.ts down   removes the stack, its volumes and .integration/
//
// `pnpm test:integration` runs `up`, the Playwright lane and `down` in one command. The
// passwords of the CDR's two Basic users, their Argon2id hashes, the database password and the
// launcher's sandbox keys are generated for each run into .integration/ (git-ignored) and never
// leave it but into the containers. INTEGRATION_COMPOSE names another compose command, such as
// `docker-compose` with DOCKER_HOST at a Podman socket.

import { spawnSync } from "node:child_process";
import { argon2Sync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { integrationPaths } from "../../tests/integration-support/paths.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const PATHS = integrationPaths(ROOT);
const COMPOSE_FILES = ["-f", "docker/compose.yml", "-f", "docker/compose.integration.yml"];

/** Argon2id parameters at FerroEHR's floor (m >= 19456 KiB, t >= 2). */
const ARGON2 = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 } as const;

function phcBase64(bytes: Buffer): string {
  return bytes.toString("base64").replace(/=+$/, "");
}

/** Returns the PHC string of an Argon2id hash of `password`, as FerroEHR reads it. */
function argon2idPhc(password: string): string {
  const nonce = randomBytes(16);
  const hash = argon2Sync("argon2id", { message: password, nonce, ...ARGON2 });
  const { memory, passes, parallelism } = ARGON2;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${phcBase64(nonce)}$${phcBase64(hash)}`;
}

function writeSecret(name: string, value: string) {
  // NOTE: 0644 inside a 0700 directory: the containers read the files as their own users, and
  // only this run's user reaches the directory on the host.
  writeFileSync(resolve(PATHS.secretsDir, name), value, { mode: 0o644 });
}

function writeCredentials() {
  rmSync(PATHS.dir, { recursive: true, force: true });
  mkdirSync(PATHS.secretsDir, { recursive: true, mode: 0o700 });
  chmodSync(PATHS.dir, 0o700);
  for (const user of ["seed", "launcher"]) {
    const password = randomBytes(32).toString("base64url");
    writeSecret(`cdr-${user}-password`, password);
    writeSecret(`cdr-${user}-password-hash`, argon2idPhc(password));
  }
  writeSecret("db-password", randomBytes(24).toString("hex"));
  const keys = spawnSync(
    process.execPath,
    ["scripts/dev/generate-sandbox-keys.mjs", PATHS.keysDir, "--replace"],
    { cwd: ROOT, stdio: "inherit" },
  );
  if (keys.status !== 0) throw new Error("the sandbox keys could not be written");
  // The launcher reads the keys as user 65532 through a read-only mount of this directory.
  chmodSync(PATHS.keysDir, 0o755);
  chmodSync(PATHS.signingKeyFile, 0o644);
  chmodSync(PATHS.sealKeyFile, 0o644);
}

function composeEnv(): NodeJS.ProcessEnv {
  const dbPassword = existsSync(PATHS.dbPasswordFile)
    ? readFileSync(PATHS.dbPasswordFile, "utf8")
    : // NOTE: `down` and `logs` after a failed `up` still need the variables to parse the file.
      "unset";
  return {
    ...process.env,
    INTEGRATION_DB_PASSWORD: dbPassword,
    INTEGRATION_SECRETS_DIR: PATHS.secretsDir,
    LAUNCHER_KEYS_DIR: PATHS.keysDir,
    LAUNCHER_PORT: process.env["LAUNCHER_PORT"] ?? "8080",
  };
}

function composeCommand(): [string, string[]] {
  const [program, ...base] = (process.env["INTEGRATION_COMPOSE"] ?? "docker compose").split(" ");
  if (program === undefined || program === "") throw new Error("INTEGRATION_COMPOSE is empty");
  return [program, base];
}

function compose(args: readonly string[]): number {
  const [program, base] = composeCommand();
  const result = spawnSync(program, [...base, ...COMPOSE_FILES, ...args], {
    cwd: ROOT,
    env: composeEnv(),
    stdio: "inherit",
  });
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
}

/** Matches a Docker Hub image pinned by digest: no registry host before the first `/`. */
const DOCKER_HUB_PINNED =
  /^(?:docker\.io\/|(?![^/]*[.:][^/]*\/)(?!localhost\/))[^@\s]+@sha256:[0-9a-f]{64}$/;

/**
 * Pulls the stack's Docker Hub images through scripts/ci/pull-image.sh, which retries a registry
 * outage, so `up` finds them locally; with `--build` it pulls the Dockerfile's base images too.
 */
function pullDockerHubImages(build: boolean): void {
  // NOTE: no specification governs this: our own design; another compose command pulls on its own.
  if (process.env["INTEGRATION_COMPOSE"] !== undefined) return;
  const [program, base] = composeCommand();
  const listed = spawnSync(program, [...base, ...COMPOSE_FILES, "config", "--images"], {
    cwd: ROOT,
    env: composeEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (listed.error !== undefined) throw listed.error;
  if (listed.status !== 0) throw new Error("compose could not list the stack's images");
  const images = [
    ...new Set(listed.stdout.split("\n").filter((ref) => DOCKER_HUB_PINNED.test(ref))),
  ];
  const args = [
    "scripts/ci/pull-image.sh",
    ...(build ? ["--dockerfile", "docker/Dockerfile"] : []),
    ...images,
  ];
  if (args.length === 1) return;
  const pulled = spawnSync("bash", args, { cwd: ROOT, stdio: "inherit" });
  if (pulled.error !== undefined) throw pulled.error;
  if (pulled.status !== 0) throw new Error("the stack's images could not be pulled; see above");
}

/** Starts the stack and waits until every service is healthy or done. */
export function stackUp(): void {
  writeCredentials();
  const building = process.env["LAUNCHER_IMAGE"] === undefined;
  pullDockerHubImages(building);
  const build = building ? ["--build"] : ["--no-build"];
  if (compose(["up", "-d", "--wait", "--wait-timeout", "600", ...build]) !== 0) {
    compose(["logs", "--no-color"]);
    throw new Error("the integration stack did not start; its logs are above");
  }
}

/** Removes the stack, its volumes and the run's credentials. */
export function stackDown(): void {
  const status = compose(["down", "-v", "--remove-orphans"]);
  rmSync(PATHS.dir, { recursive: true, force: true });
  if (status !== 0) throw new Error("the integration stack could not be removed");
}

if (import.meta.main) {
  const verb = process.argv[2];
  if (verb === "up") stackUp();
  else if (verb === "down") stackDown();
  else if (verb === "logs") process.exitCode = compose(["logs", "--no-color", "--timestamps"]);
  else {
    console.error("usage: node scripts/integration/stack.ts up | down | logs");
    process.exitCode = 2;
  }
}
