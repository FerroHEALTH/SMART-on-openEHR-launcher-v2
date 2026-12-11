// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  chmod,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Ask,
  ConfigureError,
  HELP,
  parseConfigureArgs,
  runConfigure,
  SANDBOX_CDR_URL,
  SANDBOX_LOGIN_HINT,
  SIGNING_KEY_FILE,
} from "../../scripts/dev/configure-lib.ts";
import { ENV_SECTIONS, quoteEnvValue } from "../../scripts/dev/env-template.ts";
import { basicAuthorization, createStubCdr, stubCdrFetch } from "../fixtures/stub-cdr.ts";

const STUB = "http://127.0.0.1:3101/rest/openehr/v1";
let root: string;
let logged: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "launcher-configure-"));
  logged = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface IoOptions {
  ask?: Ask;
  stdin?: string;
  stdinIsTerminal?: boolean;
  env?: Record<string, string>;
}

const io = (options: IoOptions = {}) => ({
  root,
  env: options.env ?? {},
  ask: options.ask,
  readStdin: () => Promise.resolve(options.stdin ?? ""),
  stdinIsTerminal: options.stdinIsTerminal ?? false,
  log: (line: string) => {
    logged.push(line);
  },
  // The CDR check never leaves the process: every URL reaches the stub CDR.
  cdrFetch: () => stubCdrFetch(createStubCdr(basicAuthorization("demo", "demo-pw")), STUB),
});

/** Answers each question in turn, recording whether it was asked as a secret. */
function answers(...replies: string[]): { ask: Ask; asked: [string, boolean][] } {
  const asked: [string, boolean][] = [];
  const ask: Ask = (question, secret) => {
    asked.push([question, secret]);
    return Promise.resolve(replies.shift() ?? "");
  };
  return { ask, asked };
}

const configure = (argv: string[], options: IoOptions = {}) => runConfigure(argv, io(options));

const written = async () => parseEnv(await readFile(join(root, ".env"), "utf8"));
const none = ["--yes", "--cdr-auth", "none", "--cdr-url", STUB];

describe("parseConfigureArgs", () => {
  it("refuses an unknown flag and points at --help", () => {
    expect(() => parseConfigureArgs(["--bogus"])).toThrow(
      /Unknown option '--bogus' \(see --help\)/,
    );
  });

  it.each(["0", "65536", "80a", ""])("refuses the port %j", (port) => {
    expect(() => parseConfigureArgs(["--port", port])).toThrow(ConfigureError);
  });

  it("refuses a --cdr-auth other than basic or none", () => {
    expect(() => parseConfigureArgs(["--cdr-auth", "digest"])).toThrow(
      '--cdr-auth must be basic or none, not "digest"',
    );
  });

  it("refuses --rotate-keys without --force", () => {
    expect(() => parseConfigureArgs(["--rotate-keys"])).toThrow("--rotate-keys needs --force");
  });

  it("reads every flag", () => {
    expect(
      parseConfigureArgs([
        "-y",
        "--force",
        "--rotate-keys",
        "--cdr-password-stdin",
        "--port=3100",
        "--cdr-url",
        STUB,
        "--cdr-auth",
        "basic",
        "--cdr-username",
        "demo",
      ]),
    ).toEqual({
      help: false,
      yes: true,
      force: true,
      rotateKeys: true,
      passwordFromStdin: true,
      port: "3100",
      cdrUrl: STUB,
      cdrAuth: "basic",
      cdrUsername: "demo",
    });
  });
});

describe("runConfigure", () => {
  it("prints the help with --help and writes nothing", async () => {
    expect(await configure(["--help"])).toBe(0);
    expect(logged).toEqual([HELP]);
    await expect(stat(join(root, ".env"))).rejects.toThrow();
  });

  it("writes .env and the signing key with --yes --cdr-auth none, each mode 0600", async () => {
    expect(await configure(none)).toBe(0);
    const env = await written();
    expect(env).toEqual({
      PORT: "3000",
      LAUNCHER_ORIGIN: "http://localhost:3000",
      LAUNCHER_SIGNING_KEY_FILE: SIGNING_KEY_FILE,
      LAUNCHER_SEAL_KEY: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      CDR_BASE_URL: STUB,
      CDR_AUTH: "none",
    });
    expect((await stat(join(root, ".env"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(root, SIGNING_KEY_FILE))).mode & 0o777).toBe(0o600);
    expect((await stat(join(root, ".keys"))).mode & 0o777).toBe(0o700);
    expect(await readFile(join(root, SIGNING_KEY_FILE), "utf8")).toMatch(
      /^-----BEGIN PRIVATE KEY-----/,
    );
    expect(logged.join("\n")).toContain("Next: pnpm dev, then open http://localhost:3000");
  });

  it("lists every variable, the optional ones commented out", async () => {
    await configure(none);
    const text = await readFile(join(root, ".env"), "utf8");
    for (const variable of ENV_SECTIONS.flatMap((section) => section.variables)) {
      expect(text).toMatch(new RegExp(`^(# )?${variable.name}=`, "m"));
    }
    expect(text).toMatch(/^# CDR_REQUEST_TIMEOUT_MS=30000$/m);
  });

  it("sets the port and the origin with --port", async () => {
    await configure([...none, "--port", "3100"]);
    expect(await written()).toMatchObject({
      PORT: "3100",
      LAUNCHER_ORIGIN: "http://localhost:3100",
    });
  });

  it("defaults the CDR to the FerroEHR sandbox", async () => {
    await configure(["--yes", "--cdr-auth", "none"]);
    expect((await written())["CDR_BASE_URL"]).toBe(SANDBOX_CDR_URL);
  });

  it("refuses a CDR URL that is not absolute", async () => {
    await expect(configure(["--yes", "--cdr-auth", "none", "--cdr-url", "cdr"])).rejects.toThrow(
      'the CDR URL "cdr" is not an absolute URL',
    );
  });

  it("refuses basic sign-in with --yes and no user name", async () => {
    await expect(configure(["--yes", "--cdr-url", STUB])).rejects.toThrow(
      "basic sign-in needs a CDR user name",
    );
  });

  it("refuses basic sign-in with --yes and no password", async () => {
    await expect(configure(["--yes", "--cdr-url", STUB, "--cdr-username", "demo"])).rejects.toThrow(
      "basic sign-in needs a CDR password",
    );
  });

  it("refuses a user name with a colon (RFC 7617 §2)", async () => {
    await expect(
      configure(["--yes", "--cdr-username", "a:b", "--cdr-password-stdin"], { stdin: "pw" }),
    ).rejects.toThrow("must not contain a colon");
  });

  it("reads the password from standard input with --cdr-password-stdin, and keeps # and quotes", async () => {
    const password = `p#ss w'rd`;
    await configure(["--cdr-password-stdin", "--cdr-username", "demo", "--cdr-url", STUB], {
      stdin: `${password}\n`,
    });
    expect(await written()).toMatchObject({
      CDR_AUTH: "basic",
      CDR_USERNAME: "demo",
      CDR_PASSWORD: password,
    });
    expect(logged.join("\n")).not.toContain(password);
  });

  it("refuses --cdr-password-stdin when standard input is a terminal, pointing to the prompt", async () => {
    await expect(
      configure(["--yes", "--cdr-username", "demo", "--cdr-password-stdin", "--cdr-url", STUB], {
        stdin: "pw",
        stdinIsTerminal: true,
      }),
    ).rejects.toThrow(/standard input is a terminal: run pnpm configure without .* to be asked/);
    await expect(stat(join(root, ".env"))).rejects.toThrow();
  });

  it("carries the earlier CDR login to a new URL on the same origin", async () => {
    await configure(
      ["--yes", "--cdr-username", "demo", "--cdr-password-stdin", "--cdr-url", STUB],
      {
        stdin: "demo-pw",
      },
    );
    await configure(["--force", "--yes", "--cdr-url", "http://127.0.0.1:3101/other/v1"]);
    expect(await written()).toMatchObject({ CDR_USERNAME: "demo", CDR_PASSWORD: "demo-pw" });
  });

  it("never carries the earlier CDR login to a CDR on another origin", async () => {
    await configure(
      ["--yes", "--cdr-username", "demo", "--cdr-password-stdin", "--cdr-url", STUB],
      {
        stdin: "demo-pw",
      },
    );
    const before = await readFile(join(root, ".env"), "utf8");
    const other = "http://127.0.0.1:9999/rest/openehr/v1";

    await expect(configure(["--force", "--yes", "--cdr-url", other])).rejects.toThrow(
      "basic sign-in needs a CDR user name",
    );
    await expect(
      configure(["--force", "--yes", "--cdr-url", other, "--cdr-username", "demo"]),
    ).rejects.toThrow("basic sign-in needs a CDR password");
    expect(await readFile(join(root, ".env"), "utf8")).toBe(before);
  });

  it("replaces an earlier .env of mode 0644 with one of mode 0600", async () => {
    await configure(none);
    await chmod(join(root, ".env"), 0o644);
    await configure([...none, "--force"]);
    expect((await stat(join(root, ".env"))).mode & 0o777).toBe(0o600);
    expect((await readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.each([[[]], [["--force"]]])("refuses a .env that is a symbolic link (%j)", async (extra) => {
    const target = join(root, "elsewhere");
    await writeFile(target, "KEEP=1\n");
    await symlink(target, join(root, ".env"));
    await expect(configure([...none, ...extra])).rejects.toThrow(".env is a symbolic link");
    expect(await readFile(target, "utf8")).toBe("KEEP=1\n");
    expect((await lstat(join(root, ".env"))).isSymbolicLink()).toBe(true);
  });

  it("refuses to overwrite an existing .env without --force", async () => {
    await writeFile(join(root, ".env"), "KEEP=1\n");
    await expect(configure(none)).rejects.toThrow(".env exists already: pass --force");
    expect(await readFile(join(root, ".env"), "utf8")).toBe("KEEP=1\n");
  });

  it("keeps the keys of an existing .env with --force", async () => {
    await configure(none);
    const before = await written();
    const pem = await readFile(join(root, SIGNING_KEY_FILE), "utf8");
    await configure([...none, "--force", "--port", "3200"]);
    const after = await written();
    expect(after["LAUNCHER_SEAL_KEY"]).toBe(before["LAUNCHER_SEAL_KEY"]);
    expect(after["PORT"]).toBe("3200");
    expect(await readFile(join(root, SIGNING_KEY_FILE), "utf8")).toBe(pem);
  });

  it("makes new keys with --force --rotate-keys", async () => {
    await configure(none);
    const before = await written();
    const pem = await readFile(join(root, SIGNING_KEY_FILE), "utf8");
    await configure([...none, "--force", "--rotate-keys"]);
    expect((await written())["LAUNCHER_SEAL_KEY"]).not.toBe(before["LAUNCHER_SEAL_KEY"]);
    expect(await readFile(join(root, SIGNING_KEY_FILE), "utf8")).not.toBe(pem);
  });

  it("asks for the CDR, the sign-in and the login, the password as a secret", async () => {
    const { ask, asked } = answers("", "", "demo", "secret-pw");
    await configure([], { ask });
    expect(asked.map(([, secret]) => secret)).toEqual([false, false, false, true]);
    expect(logged).toContain(SANDBOX_LOGIN_HINT);
    expect(await written()).toMatchObject({
      CDR_BASE_URL: SANDBOX_CDR_URL,
      CDR_AUTH: "basic",
      CDR_USERNAME: "demo",
      CDR_PASSWORD: "secret-pw",
    });
  });

  it("asks nothing with --yes", async () => {
    const { ask, asked } = answers();
    await configure(none, { ask });
    expect(asked).toEqual([]);
  });

  it("takes the keys and the CDR of a .keys.env when the developer agrees", async () => {
    const seal = "A".repeat(43);
    await writeFile(join(root, "seal-key"), `${seal}\n`);
    await writeFile(join(root, "cdr-password"), "old-pw\n");
    await writeFile(
      join(root, ".keys.env"),
      `LAUNCHER_SEAL_KEY_FILE=seal-key\nCDR_BASE_URL=${STUB}\nCDR_AUTH=basic\nCDR_USERNAME=old\nCDR_PASSWORD_FILE=cdr-password\n`,
    );
    const { ask } = answers("y", "", "", "", "");
    await configure([], { ask });
    expect(await written()).toMatchObject({
      LAUNCHER_SEAL_KEY: seal,
      CDR_BASE_URL: STUB,
      CDR_USERNAME: "old",
      CDR_PASSWORD: "old-pw",
    });
    expect(logged.join("\n")).toContain("Took the keys and settings of .keys.env");
  });

  it("drops only one trailing line break of a migrated password file, as the server does", async () => {
    await writeFile(join(root, "cdr-password"), "  old pw \n");
    await writeFile(
      join(root, ".keys.env"),
      `LAUNCHER_SEAL_KEY=${"C".repeat(43)}\nCDR_BASE_URL=${STUB}\nCDR_AUTH=basic\nCDR_USERNAME=old\nCDR_PASSWORD_FILE=cdr-password\n`,
    );
    await configure(["--yes"]);
    expect((await written())["CDR_PASSWORD"]).toBe("  old pw ");
  });

  it("leaves a .keys.env alone when the developer declines", async () => {
    await writeFile(join(root, ".keys.env"), `LAUNCHER_SEAL_KEY=${"B".repeat(43)}\n`);
    const { ask } = answers("n", STUB, "none");
    await configure([], { ask });
    expect((await written())["LAUNCHER_SEAL_KEY"]).not.toBe("B".repeat(43));
  });

  /** The value-and-file pairs of the template, such as LAUNCHER_SEAL_KEY and its _FILE. */
  const pairs = ENV_SECTIONS.flatMap((s) => s.variables.map((v) => v.name)).filter((name) =>
    ENV_SECTIONS.some((s) => s.variables.some((v) => v.name === `${name}_FILE`)),
  );
  const setsBoth = (env: Record<string, string | undefined>) =>
    pairs.filter((name) => env[name] !== undefined && env[`${name}_FILE`] !== undefined);

  it.each([
    ["a .keys.env", ".keys.env", ["--yes"]],
    ["an earlier .env, with --force", ".env", ["--yes", "--force"]],
  ])("never writes a secret's value and its _FILE when it takes over %s", async (_, file, argv) => {
    await writeFile(join(root, "seal-key"), `${"D".repeat(43)}\n`);
    await writeFile(join(root, "seal-key-previous"), `${"E".repeat(43)}\n`);
    await writeFile(join(root, "cdr-password"), "old-pw\n");
    await writeFile(join(root, "remote-key"), `${"F".repeat(43)}\n`);
    await writeFile(
      join(root, file),
      [
        "LAUNCHER_SEAL_KEY_FILE=seal-key",
        "LAUNCHER_SEAL_KEY_PREVIOUS_FILE=seal-key-previous",
        "REMOTE_CDR_SEAL_KEY_FILE=remote-key",
        `CDR_BASE_URL=${STUB}`,
        "CDR_AUTH=basic",
        "CDR_USERNAME=old",
        "CDR_PASSWORD_FILE=cdr-password",
        "",
      ].join("\n"),
    );
    await configure([...argv]);
    const env = await written();
    expect(setsBoth(env)).toEqual([]);
    expect(env).toMatchObject({ LAUNCHER_SEAL_KEY: "D".repeat(43), CDR_PASSWORD: "old-pw" });
    expect(env["LAUNCHER_SEAL_KEY_FILE"]).toBeUndefined();
    expect(env["CDR_PASSWORD_FILE"]).toBeUndefined();
  });

  it("writes only the value when an earlier file sets a secret both ways", async () => {
    await writeFile(join(root, "seal-key"), `${"G".repeat(43)}\n`);
    await writeFile(
      join(root, ".keys.env"),
      `LAUNCHER_SEAL_KEY=${"H".repeat(43)}\nLAUNCHER_SEAL_KEY_FILE=seal-key\n`,
    );
    await configure(none);
    const env = await written();
    expect(setsBoth(env)).toEqual([]);
    expect(env["LAUNCHER_SEAL_KEY"]).toBe("H".repeat(43));
  });

  it("names an exported LAUNCHER_SEAL_KEY_FILE that clashes with .env, never its value", async () => {
    await configure(none, { env: { LAUNCHER_SEAL_KEY_FILE: "made-up/stale-seal-key" } });
    const text = logged.join("\n");
    expect(text).toContain(
      "LAUNCHER_SEAL_KEY_FILE clashes with LAUNCHER_SEAL_KEY in .env, so the launcher refuses to start: run `unset LAUNCHER_SEAL_KEY_FILE`",
    );
    expect(text).toContain("Or open a new terminal.");
    expect(text).not.toContain("made-up/stale-seal-key");
  });

  it("names each exported launcher variable that wins over .env, and nothing else", async () => {
    await configure(none, {
      env: {
        CDR_BASE_URL: "https://cdr.example.org/made-up",
        CDR_PASSWORD_FILE: "made-up/cdr-password",
        LAUNCHER_SEAL_KEY_PREVIOUS: "made-up-previous",
        HOME: "/home/made-up",
        npm_lifecycle_event: "configure",
      },
    });
    const text = logged.join("\n");
    expect(text).toContain("CDR_BASE_URL wins over .env: run `unset CDR_BASE_URL`");
    // CDR_AUTH=none writes no CDR_PASSWORD, so its _FILE overrides nothing it clashes with.
    expect(text).toContain("CDR_PASSWORD_FILE wins over .env: run `unset CDR_PASSWORD_FILE`");
    expect(text).toContain("LAUNCHER_SEAL_KEY_PREVIOUS wins over .env");
    expect(text).not.toContain("HOME");
    expect(text).not.toContain("npm_lifecycle_event");
    expect(text).not.toContain("made-up");
  });

  it("warns of nothing when the environment exports no launcher variable", async () => {
    await configure(none, { env: { HOME: "/home/made-up" } });
    expect(logged.join("\n")).not.toContain("Warning");
  });

  it("refuses a .keys.env whose key file is missing", async () => {
    await writeFile(join(root, ".keys.env"), "LAUNCHER_SEAL_KEY_FILE=missing\n");
    await expect(configure(none)).rejects.toThrow(
      "LAUNCHER_SEAL_KEY_FILE names missing, which does not exist",
    );
  });
});

describe("quoteEnvValue", () => {
  it.each([
    ["plain", "abc-123_./:@+=", "abc-123_./:@+="],
    ["a space and a hash", "a b#c", "'a b#c'"],
    ["a dollar", "a$b", "'a$b'"],
    ["a single quote", "it's", `"it's"`],
  ])("quotes %s so .env keeps it", (_, value, quoted) => {
    expect(quoteEnvValue("X", value)).toBe(quoted);
    expect(parseEnv(`X=${quoted}`)["X"]).toBe(value);
  });

  it("refuses a line break", () => {
    expect(() => quoteEnvValue("CDR_PASSWORD", "a\nb")).toThrow("CDR_PASSWORD must be one line");
  });

  it("refuses a value .env cannot keep", () => {
    expect(() => quoteEnvValue("CDR_PASSWORD", `'$`)).toThrow("CDR_PASSWORD holds both");
  });
});
