// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The variables of the launcher's `.env`, in the order and with the comments `pnpm configure`
// writes, and `.env.example` repeats. The list follows the configuration table of
// docs/architecture.md §4; tests/unit/env-template.test.ts holds the two in step.

/** The values `pnpm configure` sets; every other variable is written commented out. */
export interface EnvValues {
  readonly PORT: string;
  readonly LAUNCHER_ORIGIN: string;
  readonly LAUNCHER_SIGNING_KEY_FILE: string;
  readonly LAUNCHER_SEAL_KEY: string;
  readonly CDR_BASE_URL: string;
  readonly CDR_AUTH: "basic" | "none";
  readonly CDR_USERNAME?: string;
  readonly CDR_PASSWORD?: string;
  readonly CDR_CA_FILE?: string;
}

/** One variable of the template: its name, a one-line meaning and its default, if any. */
export interface EnvVariable {
  readonly name: string;
  readonly description: string;
  readonly fallback?: string;
}

/** A titled group of variables. */
export interface EnvSection {
  readonly title: string;
  readonly variables: readonly EnvVariable[];
}

/** Every variable the launcher reads, grouped as `.env` shows them. */
export const ENV_SECTIONS: readonly EnvSection[] = [
  {
    title: "The launcher",
    variables: [
      { name: "PORT", description: "the port pnpm dev and pnpm start listen on", fallback: "3000" },
      {
        name: "LAUNCHER_ORIGIN",
        description: "the external origin, the base of every iss; it must match PORT",
      },
      {
        name: "LAUNCHER_VERSION",
        description: "the version the footer shows; unset takes the package.json version",
      },
      {
        name: "LAUNCHER_REVISION",
        description: "the commit the footer shows; unset takes git rev-parse HEAD at build time",
      },
      {
        name: "LAUNCHER_RUNTIME",
        description: "image only inside the launcher's image, which sets it; leave it unset here",
      },
      {
        name: "LAUNCHER_FIXTURE_FILE",
        description: "the display fixture of the pickers; unset takes the bundled one",
        fallback: "fixtures/ferroehr-sandbox.json",
      },
    ],
  },
  {
    title: "Keys (sandbox keys: never commit them)",
    variables: [
      { name: "LAUNCHER_SIGNING_KEY_FILE", description: "the RSA key that signs tokens, PEM" },
      {
        name: "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE",
        description: "the previous signing key, published until its tokens expire",
      },
      {
        name: "LAUNCHER_SEAL_KEY",
        description: "the 256-bit key that seals codes and sessions, base64url; secret",
      },
      {
        name: "LAUNCHER_SEAL_KEY_FILE",
        description: "or: a file that holds the sealing key, instead of LAUNCHER_SEAL_KEY",
      },
      {
        name: "LAUNCHER_SEAL_KEY_PREVIOUS",
        description: "the previous sealing key, used to open only",
      },
      {
        name: "LAUNCHER_SEAL_KEY_PREVIOUS_FILE",
        description: "or: a file that holds the previous sealing key",
      },
    ],
  },
  {
    title: "The CDR the pickers and the proxy read",
    variables: [
      { name: "CDR_BASE_URL", description: "the ITS-REST root of the CDR, ending in /v1" },
      { name: "CDR_AUTH", description: "basic or none" },
      { name: "CDR_USERNAME", description: "the launcher's CDR user, with basic" },
      { name: "CDR_PASSWORD", description: "the launcher's CDR password, with basic; secret" },
      {
        name: "CDR_PASSWORD_FILE",
        description: "or: a file that holds the CDR password, instead of CDR_PASSWORD",
      },
      {
        name: "CDR_PUBLIC_BASE_URL",
        description: "a further prefix the CDR uses in Location and meta._href",
      },
      {
        name: "CDR_CA_FILE",
        description: "a PEM bundle of the private CA the CDR's certificate chains to, with https",
      },
      {
        name: "CDR_CONNECT_TIMEOUT_MS",
        description: "the bound on connecting to the CDR",
        fallback: "2000",
      },
      {
        name: "CDR_REQUEST_TIMEOUT_MS",
        description: "the bound on one CDR answer; past it the proxy answers 504",
        fallback: "30000",
      },
      {
        name: "CDR_MAX_RESPONSE_BYTES",
        description: "the most the proxy buffers of a CDR answer to rewrite it",
        fallback: "16777216",
      },
      {
        name: "CDR_MAX_REQUEST_BYTES",
        description: "the most the proxy reads of a request body; past it, 413",
        fallback: "4194304",
      },
      {
        name: "CDR_ADL2_TEMPLATES",
        description: "false leaves out /definition/template/adl2",
        fallback: "true",
      },
      {
        name: "CDR_STORED_QUERIES",
        description: "false leaves out stored queries",
        fallback: "true",
      },
      {
        name: "CDR_ITS_REST_VERSION",
        description: "the CDR's ITS-REST release, 1.0.2, 1.0.3 or 1.1.0; unset asks the CDR",
      },
    ],
  },
  {
    title: "CDRs a developer names (off by default)",
    variables: [
      { name: "REMOTE_CDR_MODE", description: "off, open or session", fallback: "off" },
      {
        name: "REMOTE_CDR_SEAL_KEY",
        description: "the key that seals a named CDR's credential, with session; secret",
      },
      { name: "REMOTE_CDR_SEAL_KEY_FILE", description: "or: a file that holds that key" },
      { name: "REMOTE_CDR_SEAL_KEY_PREVIOUS", description: "the previous remote CDR key" },
      {
        name: "REMOTE_CDR_SEAL_KEY_PREVIOUS_FILE",
        description: "or: a file that holds the previous remote CDR key",
      },
      { name: "REMOTE_CDR_ALLOW_HOSTS", description: "when set, only these hostnames" },
      {
        name: "REMOTE_CDR_DENY_CIDRS",
        description: "the host's own networks; required with open or session",
      },
      {
        name: "REMOTE_CDR_ALLOWED_PORTS",
        description: "the ports a named CDR may use",
        fallback: "443",
      },
      {
        name: "REMOTE_CDR_MAX_RESPONSE_BYTES",
        description: "the most the proxy buffers from a named CDR",
        fallback: "16777216",
      },
      {
        name: "REMOTE_CDR_CHECKS_PER_MINUTE",
        description: "connection checks per client address",
        fallback: "10",
      },
      {
        name: "REMOTE_CDR_REQUESTS_PER_MINUTE",
        description: "proxy calls per remote CDR origin, and picker reads per address",
        fallback: "300",
      },
      {
        name: "REMOTE_CDR_TRUST_PROXY",
        description: "true only behind a proxy that sets X-Forwarded-For",
        fallback: "false",
      },
    ],
  },
];

/**
 * Quotes a value for `.env`, so a `#`, a space or a `$` stays part of it.
 *
 * Single quotes keep a value literal for Node's `--env-file` parser and for Docker Compose; a
 * value with a single quote gets double quotes, which neither parser expands without a
 * backslash or a `$`.
 *
 * @throws Error when the value holds a line break, or quotes the parsers cannot both keep.
 */
export function quoteEnvValue(name: string, value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new Error(`${name} must be one line`);
  }
  if (/^[A-Za-z0-9_./:@+=-]*$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!/["\\$`]/.test(value)) return `"${value}"`;
  throw new Error(`${name} holds both a single quote and one of " \\ $ \`, which .env cannot keep`);
}

/**
 * Renders `.env`: the values given are set, every other variable is commented out.
 *
 * @throws Error when a secret is given both as a value and as its `_FILE`, which stops the server.
 */
export function renderEnv(
  values: Readonly<Record<string, string | undefined>>,
  header: string,
): string {
  for (const name of Object.keys(values)) {
    const file = `${name}_FILE`;
    if (values[name] !== undefined && values[file] !== undefined) {
      throw new Error(`${name} and ${file} would both be set: keep one`);
    }
  }
  const blocks = ENV_SECTIONS.map((section) => {
    const lines = section.variables.map((variable) => {
      const value = values[variable.name];
      const line =
        value === undefined
          ? `# ${variable.name}=${variable.fallback ?? ""}`
          : `${variable.name}=${quoteEnvValue(variable.name, value)}`;
      return `# ${variable.description}\n${line}`;
    });
    return [`# --- ${section.title} ---`, ...lines].join("\n");
  });
  return `${header}\n\n${blocks.join("\n\n")}\n`;
}

/** The header of the `.env` that `pnpm configure` writes. */
export const ENV_HEADER = [
  "# The SMART on openEHR launcher's local configuration, written by `pnpm configure`.",
  "# pnpm dev and pnpm start read it; a variable set in the environment wins. Never commit it.",
  "# Every variable: docs/architecture.md, section 4.",
].join("\n");

/** The header of `.env.example`. */
export const EXAMPLE_HEADER = [
  "# The variables of the launcher's .env, as `pnpm configure` writes them.",
  "# Run `pnpm configure` to write a working .env; do not copy this file by hand.",
  "# Every variable: docs/architecture.md, section 4.",
].join("\n");

/** Renders `.env.example`: the same layout, with no key and no credential. */
export function renderExample(): string {
  return renderEnv(
    {
      PORT: "3000",
      LAUNCHER_ORIGIN: "http://localhost:3000",
      LAUNCHER_SIGNING_KEY_FILE: ".keys/signing-key.pem",
      LAUNCHER_SEAL_KEY: "",
      CDR_BASE_URL: "https://sandbox.ferroehr.eu/ferroehr/rest/openehr/v1",
      CDR_AUTH: "basic",
      CDR_USERNAME: "",
      CDR_PASSWORD: "",
    },
    EXAMPLE_HEADER,
  );
}
