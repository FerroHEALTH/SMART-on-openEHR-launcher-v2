// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// `pnpm configure`: writes the one `.env` a local launcher needs, and the signing key it names.
// configure.ts is the entry; this module holds the logic, so tests drive it without a terminal.

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import type { Fetch } from "../../src/server/cdr/client.ts";
import { type CdrTrust, parseCaBundle, plaintextBasicReach } from "../../src/server/cdr/trust.ts";
import { checkCdr } from "./check-cdr.ts";
import { ENV_HEADER, ENV_SECTIONS, type EnvValues, renderEnv } from "./env-template.ts";

/** The ITS-REST root of the public FerroEHR sandbox CDR. */
export const SANDBOX_CDR_URL = "https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1";

/** Where the FerroEHR sandbox shows its public demo login. */
export const SANDBOX_LOGIN_HINT =
  "The FerroEHR sandbox's public demo login is on its sign-in page, https://sandbox.ferroehr.eu/ " +
  "(if it is not there, ask the sandbox operator).";

/** The signing key file `pnpm configure` writes, relative to the repository root. */
export const SIGNING_KEY_FILE = ".keys/signing-key.pem";

/** The `--help` text. */
export const HELP = `Usage: pnpm configure [options]

Writes .env in the repository root, with every variable the launcher reads, and a
signing key in ${SIGNING_KEY_FILE}. pnpm dev and pnpm start read .env; a variable set
in the environment wins. Without --yes it asks for the CDR and its login. Then it
sends one query to the CDR with that login and says whether the CDR answered.

Options:
  --port <port>            the port of pnpm dev and pnpm start (default 3000);
                           LAUNCHER_ORIGIN becomes http://localhost:<port>
  --cdr-url <url>          the CDR's ITS-REST root, ending in /v1
                           (default: the FerroEHR sandbox, ${SANDBOX_CDR_URL})
  --cdr-auth <basic|none>  how the launcher signs in to the CDR (default basic);
                           the FerroEHR sandbox needs basic, and its demo login is
                           published on its sign-in page, https://sandbox.ferroehr.eu/
  --cdr-username <name>    the CDR user, with basic
  --cdr-password-stdin     read the CDR password from standard input, with basic;
                           asks nothing else, as --yes
  --cdr-ca-file <path>     a PEM bundle of the private CA the CDR's certificate
                           chains to, with an https CDR URL; written as CDR_CA_FILE
  --yes, -y                ask nothing: take the flags and the defaults
  --force                  rewrite an existing .env, keeping its keys
  --rotate-keys            with --force, make new keys as well
  --help, -h               print this help

Examples:
  pnpm configure
  pnpm configure --yes --cdr-auth none --cdr-url http://localhost:8080/ehrbase/rest/openehr/v1
  printf '%s' "$PASSWORD" | pnpm configure --yes --cdr-username demo --cdr-password-stdin
`;

/** The options of one run, as {@link parseConfigureArgs} read them. */
export interface ConfigureOptions {
  readonly help: boolean;
  readonly yes: boolean;
  readonly force: boolean;
  readonly rotateKeys: boolean;
  readonly passwordFromStdin: boolean;
  readonly port: string | undefined;
  readonly cdrUrl: string | undefined;
  readonly cdrAuth: "basic" | "none" | undefined;
  readonly cdrUsername: string | undefined;
  readonly cdrCaFile: string | undefined;
}

/** A refusal the command prints before it exits with code 1, naming the flag or the file. */
export class ConfigureError extends Error {
  override readonly name = "ConfigureError";
}

/**
 * Parses the command line of `pnpm configure`.
 *
 * @throws {@link ConfigureError} on an unknown flag, a missing value or a value it refuses.
 */
export function parseConfigureArgs(argv: readonly string[]): ConfigureOptions {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (cause) {
    throw new ConfigureError(
      `${cause instanceof Error ? cause.message : String(cause)} (see --help)`,
    );
  }
  const auth = values["cdr-auth"];
  if (auth !== undefined && auth !== "basic" && auth !== "none") {
    throw new ConfigureError(`--cdr-auth must be basic or none, not "${auth}"`);
  }
  const port = values.port;
  if (port !== undefined && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65_535)) {
    throw new ConfigureError(`--port must be a TCP port from 1 to 65535, not "${port}"`);
  }
  if (values["rotate-keys"] === true && values.force !== true) {
    throw new ConfigureError(
      "--rotate-keys needs --force: it replaces the keys of an existing .env",
    );
  }
  return {
    help: values.help === true,
    yes: values.yes === true,
    force: values.force === true,
    rotateKeys: values["rotate-keys"] === true,
    passwordFromStdin: values["cdr-password-stdin"] === true,
    port,
    cdrUrl: values["cdr-url"],
    cdrAuth: auth,
    cdrUsername: values["cdr-username"],
    cdrCaFile: values["cdr-ca-file"],
  };
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      help: { type: "boolean", short: "h" },
      yes: { type: "boolean", short: "y" },
      force: { type: "boolean" },
      "rotate-keys": { type: "boolean" },
      "cdr-password-stdin": { type: "boolean" },
      port: { type: "string" },
      "cdr-url": { type: "string" },
      "cdr-auth": { type: "string" },
      "cdr-username": { type: "string" },
      "cdr-ca-file": { type: "string" },
    },
  });
}

/** Asks one question; a secret question echoes nothing. */
export type Ask = (question: string, secret: boolean) => Promise<string>;

/** What a run touches: the repository root, the terminal and standard input. */
export interface ConfigureIo {
  readonly root: string;
  /** Asks a question, or `undefined` when `--yes` asks nothing. */
  readonly ask: Ask | undefined;
  readonly readStdin: () => Promise<string>;
  /** Whether standard input is a terminal, where `--cdr-password-stdin` has no pipe to read. */
  readonly stdinIsTerminal: boolean;
  readonly log: (line: string) => void;
  /** Returns the `fetch` of the CDR check under the CDR's trust rules; tests pass the stub CDR. */
  readonly cdrFetch: (trust: CdrTrust) => Fetch;
  /** The environment `pnpm configure` runs in, which `pnpm dev` started there inherits. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Lists the launcher variables `env` exports that would override the new `.env` or clash with
 * it, each by name with `unset <NAME>` as the fix; a value is never shown.
 *
 * @param written the variables the new `.env` sets.
 * @returns The lines to print, or none when the environment exports no launcher variable.
 */
export function describeExportedVariables(
  env: Readonly<Record<string, string | undefined>>,
  written: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const names = new Set(ENV_SECTIONS.flatMap((section) => section.variables.map((v) => v.name)));
  const lines = [...names].flatMap((name) => {
    if (env[name] === undefined) return [];
    const pair = name.endsWith("_FILE") ? name.slice(0, -"_FILE".length) : `${name}_FILE`;
    // NOTE: no specification governs this: our own design (owner, 2026-12-11); a secret set
    // both as a value and as a file stops the server (src/server/config/secret-source.ts).
    if (names.has(pair) && env[name]?.trim() !== "" && written[pair] !== undefined) {
      return [
        `  ${name} clashes with ${pair} in .env, so the launcher refuses to start: run \`unset ${name}\``,
      ];
    }
    return [`  ${name} wins over .env: run \`unset ${name}\` to use the value in .env`];
  });
  if (lines.length === 0) return [];
  return [
    "",
    "Warning: this terminal exports launcher variables that pnpm dev and pnpm start take over .env:",
    ...lines,
    "Or open a new terminal. A variable an earlier setup exported (for example from .keys.env) stays until then.",
  ];
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    // NOTE: no specification governs this: our own design; a missing file means "none yet".
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  return (await readIfExists(path)) !== undefined;
}

/** Reads a secret from a variable or the file its `_FILE` variable names. */
async function secretFrom(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  root: string,
): Promise<string | undefined> {
  const value = env[name];
  if (value !== undefined && value !== "") return value;
  const path = env[`${name}_FILE`];
  if (path === undefined || path === "") return undefined;
  const text = await readIfExists(resolve(root, path));
  if (text === undefined) {
    throw new ConfigureError(`${name}_FILE names ${path}, which does not exist`);
  }
  // NOTE: no specification governs this: our own design; the server's readSecret drops the
  // same one trailing line break, so a migrated secret is the one the server would read.
  return text.replace(/\r?\n$/, "");
}

/** What an earlier `.env` or `.keys.env` gives the new `.env`. */
interface Earlier {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly sealKey: string | undefined;
  readonly password: string | undefined;
}

async function readEarlier(root: string, name: string): Promise<Earlier | undefined> {
  const text = await readIfExists(join(root, name));
  if (text === undefined) return undefined;
  const env = parseEnv(text);
  return {
    env,
    sealKey: await secretFrom(env, "LAUNCHER_SEAL_KEY", root),
    password: await secretFrom(env, "CDR_PASSWORD", root),
  };
}

async function confirm(io: ConfigureIo, question: string): Promise<boolean> {
  if (io.ask === undefined) return true;
  const answer = (await io.ask(`${question} [Y/n] `, false)).trim().toLowerCase();
  return answer === "" || answer === "y" || answer === "yes";
}

async function choose(
  io: ConfigureIo,
  question: string,
  given: string | undefined,
  fallback: string,
): Promise<string> {
  if (given !== undefined) return given;
  if (io.ask === undefined) return fallback;
  const answer = (await io.ask(`${question} [${fallback}] `, false)).trim();
  return answer === "" ? fallback : answer;
}

/** The CDR settings of the new `.env`. */
interface CdrChoice {
  readonly url: string;
  readonly auth: "basic" | "none";
  readonly username?: string;
  readonly password?: string;
  /** The path of `CDR_CA_FILE` and the certificates it holds. */
  readonly ca?: { readonly path: string; readonly certificates: readonly string[] };
  /** Whether a single-label `http:` host with a Basic login may resolve only privately. */
  readonly privateOnly?: boolean;
}

async function chooseCdr(
  io: ConfigureIo,
  options: ConfigureOptions,
  earlier: Earlier | undefined,
): Promise<CdrChoice> {
  let hinted = false;
  if (io.ask !== undefined && options.cdrUrl === undefined) {
    io.log(SANDBOX_LOGIN_HINT);
    hinted = true;
  }
  const url = await choose(
    io,
    "CDR ITS-REST root",
    options.cdrUrl,
    earlier?.env["CDR_BASE_URL"] ?? SANDBOX_CDR_URL,
  );
  if (!URL.canParse(url)) throw new ConfigureError(`the CDR URL "${url}" is not an absolute URL`);
  // NOTE: no specification governs this: our own design; a CDR login goes only to the origin
  // it was given for, so a CDR on another origin needs its own.
  const login = sameOrigin(url, earlier?.env["CDR_BASE_URL"]) ? earlier : undefined;
  const auth = await choose(
    io,
    "CDR sign-in, basic or none",
    options.cdrAuth,
    earlier?.env["CDR_AUTH"] ?? "basic",
  );
  if (auth !== "basic" && auth !== "none") {
    throw new ConfigureError(`the CDR sign-in must be basic or none, not "${auth}"`);
  }
  const ca = await chooseCa(io.root, url, options.cdrCaFile ?? login?.env["CDR_CA_FILE"]);
  if (auth === "none") return { url, auth, ...ca };
  const reach = plaintextBasicReach(new URL(url), "the CDR URL");
  if (!reach.ok) throw new ConfigureError(reach.error);
  if (url === SANDBOX_CDR_URL && !hinted) io.log(SANDBOX_LOGIN_HINT);

  let username = options.cdrUsername ?? login?.env["CDR_USERNAME"];
  if (options.cdrUsername === undefined && io.ask !== undefined) {
    const answer = (
      await io.ask(`CDR user name${username ? ` [${username}]` : ""}: `, false)
    ).trim();
    if (answer !== "") username = answer;
  }
  let password = login?.password;
  if (options.passwordFromStdin) {
    password = (await io.readStdin()).replace(/\r?\n$/, "");
  } else if (io.ask !== undefined) {
    const answer = await io.ask(`CDR password${password ? " [keep the current one]" : ""}: `, true);
    if (answer !== "") password = answer;
  }
  if (username === undefined || username === "") {
    throw new ConfigureError(
      "basic sign-in needs a CDR user name: pass --cdr-username, or --cdr-auth none",
    );
  }
  // NOTE: RFC 7617 §2: the user-id of a Basic credential cannot contain a colon.
  if (username.includes(":"))
    throw new ConfigureError("the CDR user name must not contain a colon");
  if (password === undefined || password === "") {
    throw new ConfigureError(
      "basic sign-in needs a CDR password: pass --cdr-password-stdin, or --cdr-auth none",
    );
  }
  return { url, auth, username, password, ...ca, privateOnly: reach.value === "private-only" };
}

/** Reads the CA file a run names, refusing it as the server would; no path takes none. */
async function chooseCa(
  root: string,
  url: string,
  path: string | undefined,
): Promise<{ ca?: NonNullable<CdrChoice["ca"]> }> {
  if (path === undefined || path === "") return {};
  if (new URL(url).protocol !== "https:") {
    throw new ConfigureError(
      "--cdr-ca-file needs an https CDR URL: over http no certificate is checked",
    );
  }
  const text = await readIfExists(resolve(root, path));
  if (text === undefined)
    throw new ConfigureError(`CDR_CA_FILE names ${path}, which does not exist`);
  const bundle = parseCaBundle(text, "CDR_CA_FILE", path);
  if (!bundle.ok) throw new ConfigureError(bundle.error);
  return { ca: { path, certificates: bundle.value } };
}

/** Whether two URLs parse and share an origin; an absent earlier URL shares none. */
function sameOrigin(url: string, earlier: string | undefined): boolean {
  if (earlier === undefined || !URL.canParse(url) || !URL.canParse(earlier)) return false;
  return new URL(url).origin === new URL(earlier).origin;
}

/** Refuses a target that is a symbolic link, so a write never lands where the link points. */
async function refuseSymlink(path: string, name: string): Promise<void> {
  let link: boolean;
  try {
    link = (await lstat(path)).isSymbolicLink();
  } catch (error) {
    // NOTE: no specification governs this: our own design; a missing target is no link.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  if (link) {
    throw new ConfigureError(`${name} is a symbolic link: replace it with a file, or remove it`);
  }
}

/**
 * Writes `text` to `path` with mode 0600. A new file is created exclusively; a replacement is
 * written to a new file beside it and renamed over it, so the target is whole or untouched.
 */
async function writePrivateFile(
  path: string,
  name: string,
  text: string,
  replace: boolean,
): Promise<void> {
  await refuseSymlink(path, name);
  if (!replace) {
    try {
      await writeFile(path, text, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") {
        throw new ConfigureError(`${name} exists already: pass --force to rewrite it`, {
          cause: error,
        });
      }
      throw error;
    }
    return;
  }
  const temporary = join(dirname(path), `.configure-${randomBytes(8).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, text, { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Writes a new RSA signing key, PKCS #8 PEM, mode 0600, in a directory of mode 0700. */
async function writeSigningKey(root: string): Promise<void> {
  await mkdir(join(root, ".keys"), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  await writePrivateFile(join(root, SIGNING_KEY_FILE), SIGNING_KEY_FILE, pem, true);
}

/**
 * Runs `pnpm configure` and returns its exit code.
 *
 * It refuses to replace an existing `.env` without `--force`, and with `--force` keeps that
 * file's keys unless `--rotate-keys`. A `.keys.env` from an earlier setup is offered for
 * migration. No credential is written anywhere but `.env`, which git ignores.
 *
 * @throws {@link ConfigureError} when a flag, an answer or an earlier file is refused.
 */
export async function runConfigure(argv: readonly string[], io: ConfigureIo): Promise<number> {
  const options = parseConfigureArgs(argv);
  if (options.help) {
    io.log(HELP);
    return 0;
  }
  if (options.yes || io.ask === undefined) {
    io = { ...io, ask: undefined };
  }
  if (options.passwordFromStdin && io.stdinIsTerminal) {
    throw new ConfigureError(
      "--cdr-password-stdin reads a pipe, but standard input is a terminal: run pnpm configure without --yes and --cdr-password-stdin to be asked for the password",
    );
  }
  const envPath = join(io.root, ".env");
  await refuseSymlink(envPath, ".env");
  const current = options.force ? await readEarlier(io.root, ".env") : undefined;
  if (!options.force && (await exists(envPath))) {
    throw new ConfigureError(
      ".env exists already: pass --force to rewrite it (its keys are kept), or edit it by hand",
    );
  }
  let earlier = current;
  const legacy = current === undefined ? await readEarlier(io.root, ".keys.env") : undefined;
  if (
    legacy !== undefined &&
    (await confirm(io, "Found .keys.env from an earlier setup. Take its keys and settings?"))
  ) {
    earlier = legacy;
  }

  const port = options.port ?? earlier?.env["PORT"] ?? "3000";
  const cdr = await chooseCdr(io, options, earlier);

  const keep = !options.rotateKeys;
  const signingFile =
    (keep ? earlier?.env["LAUNCHER_SIGNING_KEY_FILE"] : undefined) ?? SIGNING_KEY_FILE;
  const keptSigning = keep && (await exists(resolve(io.root, signingFile)));
  if (!keptSigning) await writeSigningKey(io.root);
  const sealKey = (keep ? earlier?.sealKey : undefined) ?? randomBytes(32).toString("base64url");

  const values: EnvValues = {
    PORT: port,
    LAUNCHER_ORIGIN: `http://localhost:${port}`,
    LAUNCHER_SIGNING_KEY_FILE: keptSigning ? signingFile : SIGNING_KEY_FILE,
    LAUNCHER_SEAL_KEY: sealKey,
    CDR_BASE_URL: cdr.url,
    CDR_AUTH: cdr.auth,
    ...(cdr.username === undefined ? {} : { CDR_USERNAME: cdr.username }),
    ...(cdr.password === undefined ? {} : { CDR_PASSWORD: cdr.password }),
    ...(cdr.ca === undefined ? {} : { CDR_CA_FILE: cdr.ca.path }),
  };
  let text: string;
  try {
    text = renderEnv({ ...values }, ENV_HEADER);
  } catch (cause) {
    throw new ConfigureError(cause instanceof Error ? cause.message : String(cause));
  }
  await writePrivateFile(envPath, ".env", text, options.force);

  const sealState = keep && earlier?.sealKey !== undefined ? "kept" : "new";
  io.log(
    [
      "",
      "Wrote .env (git ignores it):",
      `  PORT=${values.PORT}`,
      `  LAUNCHER_ORIGIN=${values.LAUNCHER_ORIGIN}`,
      `  LAUNCHER_SIGNING_KEY_FILE=${values.LAUNCHER_SIGNING_KEY_FILE} (${keptSigning ? "kept" : "new key"})`,
      `  LAUNCHER_SEAL_KEY=(${sealState} key, not shown)`,
      `  CDR_BASE_URL=${values.CDR_BASE_URL}`,
      `  CDR_AUTH=${values.CDR_AUTH}`,
      ...(cdr.username === undefined
        ? []
        : [`  CDR_USERNAME=${cdr.username}`, "  CDR_PASSWORD=(not shown)"]),
      ...(cdr.ca === undefined ? [] : [`  CDR_CA_FILE=${cdr.ca.path}`]),
      "  and every optional variable, commented out with its default",
      ...(keptSigning
        ? []
        : [`Wrote ${SIGNING_KEY_FILE}, the sandbox signing key (never commit it).`]),
      ...(legacy !== undefined && earlier === legacy
        ? ["Took the keys and settings of .keys.env; nothing reads it now, so you can delete it."]
        : []),
      ...describeExportedVariables(io.env, { ...values }),
      "",
      await checkCdr(
        cdr,
        io.cdrFetch({ ca: cdr.ca?.certificates, privateOnly: cdr.privateOnly === true }),
      ),
      "",
      `Next: pnpm dev, then open ${values.LAUNCHER_ORIGIN}`,
    ].join("\n"),
  );
  return 0;
}
