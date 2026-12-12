// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import { memoryFiles, testSealText } from "../../../tests/fixtures/test-keys";
import { KeyConfigError } from "../keys/key-config-error";
import { ConfigError } from "./config-error";
import { SETUP_COMMAND } from "./launcher-runtime";
import {
  type ConfigInputs,
  collectConfigProblems,
  describeConfigProblems,
  problemsOf,
} from "./problems";

let seal: string;

beforeAll(() => {
  seal = testSealText().trim();
});

const PASSWORD = "s3cret-cdr-password";

const valid = (): Record<string, string | undefined> => ({
  LAUNCHER_ORIGIN: "http://localhost:3000",
  LAUNCHER_SEAL_KEY: seal,
  CDR_BASE_URL: "https://cdr.example.org/rest/openehr/v1",
  CDR_AUTH: "basic",
  CDR_USERNAME: "launcher",
  CDR_PASSWORD: PASSWORD,
});

const inputs = (env: Record<string, string | undefined>): ConfigInputs => ({
  env,
  readTextFile: memoryFiles({}),
  bundledFixture,
  buildDefaults: { version: "0.0.0", revision: "" },
});

describe("collectConfigProblems", () => {
  it("finds no problem in a complete configuration", async () => {
    expect(await collectConfigProblems(inputs(valid()))).toEqual([]);
  });

  it("lists every problem of an empty environment at once, each naming its variable", async () => {
    expect(await collectConfigProblems(inputs({}))).toEqual([
      "LAUNCHER_ORIGIN is required: it names the launcher's external origin, such as https://launch.example.org",
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required: it holds the 256-bit sealing key",
      "CDR_BASE_URL is required: it names the ITS-REST root of the CDR, ending in /v1",
      "CDR_AUTH must be basic or none",
    ]);
  });

  it("names a refused LAUNCHER_ORIGIN", async () => {
    const problems = await collectConfigProblems(
      inputs({ ...valid(), LAUNCHER_ORIGIN: "http://launch.example.org" }),
    );
    expect(problems).toEqual([expect.stringContaining("LAUNCHER_ORIGIN uses http")]);
  });

  it("refuses the docker/compose.yml default, basic sign-in with no login, naming both variables", async () => {
    const problems = await collectConfigProblems(
      inputs({ ...valid(), CDR_AUTH: "basic", CDR_USERNAME: "", CDR_PASSWORD: "" }),
    );
    expect(problems).toEqual([
      "CDR_AUTH is basic, so CDR_USERNAME is required",
      "CDR_AUTH is basic, so CDR_PASSWORD or CDR_PASSWORD_FILE is required",
    ]);
  });

  it("accepts LAUNCHER_RUNTIME=image, the value the image sets", async () => {
    expect(await collectConfigProblems(inputs({ ...valid(), LAUNCHER_RUNTIME: "image" }))).toEqual(
      [],
    );
  });

  it("names a refused LAUNCHER_RUNTIME", async () => {
    const problems = await collectConfigProblems(
      inputs({ ...valid(), LAUNCHER_RUNTIME: "docker" }),
    );
    expect(problems).toEqual([
      "LAUNCHER_RUNTIME `docker` is not image: the launcher's image sets it to image, and a run outside the image leaves it unset",
    ]);
  });

  it("names a refused LAUNCHER_VERSION", async () => {
    const problems = await collectConfigProblems(inputs({ ...valid(), LAUNCHER_VERSION: "1.2" }));
    expect(problems).toEqual([expect.stringContaining("LAUNCHER_VERSION `1.2`")]);
  });

  it("names a refused LAUNCHER_FIXTURE_FILE", async () => {
    const problems = await collectConfigProblems(
      inputs({ ...valid(), LAUNCHER_FIXTURE_FILE: "/missing.json" }),
    );
    expect(problems).toEqual(["LAUNCHER_FIXTURE_FILE (/missing.json) cannot be read"]);
  });

  it("never puts a secret's value in a problem", async () => {
    const problems = await collectConfigProblems(
      inputs({
        ...valid(),
        LAUNCHER_SEAL_KEY_FILE: "/seal",
        CDR_PASSWORD_FILE: "/password",
        CDR_AUTH: "none",
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).not.toContain(PASSWORD);
    expect(problems.join("\n")).not.toContain(seal);
  });

  const MALFORMED = "malformed-seal-key-value-4c7e";

  it.each<[string, () => Record<string, string | undefined>]>([
    ["a malformed LAUNCHER_SEAL_KEY", () => ({ LAUNCHER_SEAL_KEY: MALFORMED })],
    ["a malformed LAUNCHER_SEAL_KEY_PREVIOUS", () => ({ LAUNCHER_SEAL_KEY_PREVIOUS: MALFORMED })],
    [
      "a malformed LAUNCHER_SEAL_KEY_PREVIOUS equal to a malformed current key",
      () => ({ LAUNCHER_SEAL_KEY: MALFORMED, LAUNCHER_SEAL_KEY_PREVIOUS: MALFORMED }),
    ],
    [
      "a LAUNCHER_SEAL_KEY_PREVIOUS equal to the current key",
      () => ({ LAUNCHER_SEAL_KEY_PREVIOUS: seal }),
    ],
    [
      "CDR_AUTH=none with a CDR_PASSWORD value",
      () => ({ CDR_AUTH: "none", CDR_USERNAME: undefined }),
    ],
  ])("never puts a secret's value in a problem or the startup output: %s", async (_, change) => {
    const problems = await collectConfigProblems(inputs({ ...valid(), ...change() }));
    expect(problems.length).toBeGreaterThan(0);
    const text = `${problems.join("\n")}\n${describeConfigProblems(problems, "local")}\n${describeConfigProblems(problems, "image")}`;
    for (const value of [MALFORMED, seal, PASSWORD]) expect(text).not.toContain(value);
  });

  it("names where each value of a value-plus-file clash came from, never the value", async () => {
    const env = { ...valid(), LAUNCHER_SEAL_KEY_FILE: "stale/seal-key" };
    const problems = await collectConfigProblems({
      ...inputs(env),
      dotenvFiles: [{ name: ".env", values: { LAUNCHER_SEAL_KEY: seal } }],
    });
    expect(problems).toEqual([
      "LAUNCHER_SEAL_KEY and LAUNCHER_SEAL_KEY_FILE are both set: keep one, the value or the file that holds it" +
        " (LAUNCHER_SEAL_KEY is in the dotenv file .env;" +
        " LAUNCHER_SEAL_KEY_FILE is exported in the environment (run `unset LAUNCHER_SEAL_KEY_FILE` or open a new terminal))",
    ]);
    expect(problems.join("\n")).not.toContain(seal);
    expect(problems.join("\n")).not.toContain("stale/seal-key");
  });

  it("names an exported variable that hides the dotenv file's value", async () => {
    const problems = await collectConfigProblems({
      ...inputs({ ...valid(), LAUNCHER_ORIGIN: "ftp://launch.example.org" }),
      dotenvFiles: [{ name: ".env", values: { LAUNCHER_ORIGIN: "http://localhost:3000" } }],
    });
    expect(problems).toEqual([
      expect.stringMatching(
        /^LAUNCHER_ORIGIN uses ftp.* \(LAUNCHER_ORIGIN is exported in the environment \(run `unset LAUNCHER_ORIGIN` or open a new terminal\)\)$/,
      ),
    ]);
  });

  it("adds no origin to a problem about a variable nothing sets", async () => {
    const env = valid();
    delete env["CDR_BASE_URL"];
    const problems = await collectConfigProblems({ ...inputs(env), dotenvFiles: [] });
    expect(problems).toEqual([
      "CDR_BASE_URL is required: it names the ITS-REST root of the CDR, ending in /v1",
    ]);
  });
});

describe("problemsOf", () => {
  it("returns the problems of a ConfigError and a KeyConfigError", () => {
    expect(problemsOf(new ConfigError("invalid-cdr", "m", { problems: ["a", "b"] }))).toEqual([
      "a",
      "b",
    ]);
    expect(problemsOf(new KeyConfigError("duplicate-key", "m"))).toEqual(["m"]);
  });

  it("rethrows an error that is not a configuration problem", () => {
    expect(() => problemsOf(new TypeError("disk on fire"))).toThrow(TypeError);
  });
});

describe("describeConfigProblems", () => {
  it("prints each problem with the setup command that fixes it in a local run", () => {
    const text = describeConfigProblems(
      ["LAUNCHER_ORIGIN is required", "CDR_AUTH must be x"],
      "local",
    );
    expect(text.split("\n")).toEqual([
      "the launcher cannot start: 2 configuration problems",
      "  - LAUNCHER_ORIGIN is required",
      `    fix: run \`${SETUP_COMMAND}\` to write .env, or change the variable in .env or the environment`,
      "  - CDR_AUTH must be x",
      `    fix: run \`${SETUP_COMMAND}\` to write .env, or change the variable in .env or the environment`,
    ]);
  });

  it("names the container's environment and secret files, never pnpm or .env, in the image", () => {
    const text = describeConfigProblems(["LAUNCHER_ORIGIN is required"], "image");
    expect(text.split("\n")).toEqual([
      "the launcher cannot start: 1 configuration problem",
      "  - LAUNCHER_ORIGIN is required",
      "    fix: set the variable in the container's environment, or put a secret in the file its _FILE variable names (a compose secret), then restart the container",
    ]);
    expect(text).not.toContain("pnpm");
    expect(text).not.toContain(".env");
  });

  it("counts one problem in the singular", () => {
    expect(describeConfigProblems(["x"], "local")).toMatch(
      /^the launcher cannot start: 1 configuration problem\n/,
    );
  });
});
