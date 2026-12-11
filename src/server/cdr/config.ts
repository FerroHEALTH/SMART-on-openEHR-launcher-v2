// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { inspect } from "node:util";
import { z } from "zod";
import { ConfigError } from "../config/config-error";

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

const REDACTED = "[CDR credential redacted]";

/**
 * Holds the `Authorization` header value the launcher sends to the configured CDR.
 *
 * The value leaves only through {@link CdrCredential.header}; `toString`, `toJSON` and Node's
 * `inspect` print a placeholder, so a logged or serialised configuration never carries it.
 */
export class CdrCredential {
  readonly #header: string;

  constructor(header: string) {
    this.#header = header;
  }

  /** Returns the `Authorization` header value. */
  header(): string {
    return this.#header;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}

/** The configured CDR the pickers and the proxy read. */
export interface CdrConfig {
  /** The ITS-REST root, ending in `/v1` with no trailing slash. */
  readonly baseUrl: string;
  /** The credential, or `null` for `CDR_AUTH=none`. */
  readonly credential: CdrCredential | null;
  /** The longest the launcher waits for one CDR answer, in milliseconds. */
  readonly requestTimeoutMs: number;
}

const optional = (schema: z.ZodType<string>) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

/** The `CDR_*` environment variables (an empty value counts as unset for the optional ones). */
export const cdrEnvironmentSchema = z.object({
  CDR_BASE_URL: z
    .string({ error: "is required: it names the ITS-REST root of the CDR, ending in /v1" })
    .trim()
    .min(1, "is required: it names the ITS-REST root of the CDR, ending in /v1"),
  CDR_AUTH: z.enum(["basic", "none"], { error: "must be basic or none" }),
  CDR_USERNAME: optional(z.string().trim().min(1)),
  CDR_PASSWORD_FILE: optional(z.string().trim().min(1)),
  CDR_PASSWORD: optional(z.string()),
  CDR_REQUEST_TIMEOUT_MS: optional(
    z.string().regex(/^[1-9][0-9]{0,5}$/, "must be a whole number of milliseconds"),
  ),
});

function refuse(message: string, cause?: unknown): never {
  throw new ConfigError("invalid-cdr", message, cause === undefined ? undefined : { cause });
}

function parseBaseUrl(value: string): string {
  if (!URL.canParse(value)) {
    refuse("CDR_BASE_URL is not an absolute URL");
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    refuse(`CDR_BASE_URL uses ${url.protocol.slice(0, -1)}; it must use https or http`);
  }
  if (url.username !== "" || url.password !== "") {
    refuse(
      "CDR_BASE_URL must not carry a user name or password: use CDR_USERNAME and CDR_PASSWORD_FILE",
    );
  }
  if (url.search !== "" || url.hash !== "") {
    refuse("CDR_BASE_URL must not carry a query or a fragment");
  }
  const href = url.href.replace(/\/$/, "");
  // NOTE: ITS-REST 1.1.0 `system.openapi.yaml`, servers: the API root is `{baseUrl}/v1`.
  if (!href.endsWith("/v1")) {
    refuse("CDR_BASE_URL must be the ITS-REST root, ending in /v1");
  }
  return href;
}

/**
 * Loads the configured CDR from the environment and the password file it names.
 *
 * A password in an environment variable is refused, so the secret never sits in the process
 * environment; the password file's trailing line break is dropped. No message names the
 * password. No specification governs the variables: our own design.
 *
 * @throws {@link ConfigError} `invalid-cdr` when a variable is missing or refused, or the
 *   password file cannot be read or is empty.
 */
export async function loadCdrConfig(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<CdrConfig> {
  const parsed = cdrEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")} ${issue.message}`)
      .join("; ");
    refuse(`CDR configuration refused: ${problems}`);
  }
  const vars = parsed.data;
  if (vars.CDR_PASSWORD !== undefined) {
    refuse("CDR_PASSWORD is refused: put the password in a file and name it in CDR_PASSWORD_FILE");
  }
  const baseUrl = parseBaseUrl(vars.CDR_BASE_URL);
  const requestTimeoutMs = Number(vars.CDR_REQUEST_TIMEOUT_MS ?? "30000");
  if (vars.CDR_AUTH === "none") {
    if (vars.CDR_USERNAME !== undefined || vars.CDR_PASSWORD_FILE !== undefined) {
      refuse("CDR_AUTH is none, so CDR_USERNAME and CDR_PASSWORD_FILE must be unset");
    }
    return { baseUrl, credential: null, requestTimeoutMs };
  }
  if (vars.CDR_USERNAME === undefined || vars.CDR_PASSWORD_FILE === undefined) {
    refuse("CDR_AUTH is basic, so CDR_USERNAME and CDR_PASSWORD_FILE are required");
  }
  // NOTE: RFC 7617 §2: the user-id of a Basic credential "cannot contain a colon".
  if (vars.CDR_USERNAME.includes(":")) {
    refuse("CDR_USERNAME must not contain a colon (RFC 7617 §2)");
  }
  let password: string;
  try {
    password = (await readTextFile(vars.CDR_PASSWORD_FILE)).replace(/\r?\n$/, "");
  } catch (cause) {
    refuse(`CDR_PASSWORD_FILE names ${vars.CDR_PASSWORD_FILE}, which cannot be read`, cause);
  }
  if (password === "") {
    refuse(`CDR_PASSWORD_FILE names ${vars.CDR_PASSWORD_FILE}, which is empty`);
  }
  const token = Buffer.from(`${vars.CDR_USERNAME}:${password}`, "utf8").toString("base64");
  return { baseUrl, credential: new CdrCredential(`Basic ${token}`), requestTimeoutMs };
}
