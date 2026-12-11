// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { inspect } from "node:util";
import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import { ConfigError } from "../config/config-error";
import { readSecret, type SecretSource, secretSource } from "../config/secret-source";

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

const REDACTED = "[CDR credential redacted]";

/** The variable that holds the CDR password: the value itself or the file that holds it. */
export type CdrPasswordVariable = "CDR_PASSWORD" | "CDR_PASSWORD_FILE";

/**
 * Holds the `Authorization` header value the launcher sends to the configured CDR.
 *
 * The value leaves only through {@link CdrCredential.header}; `toString`, `toJSON` and Node's
 * `inspect` print a placeholder, so a logged or serialised configuration never carries it.
 */
export class CdrCredential {
  readonly #header: string;

  /** The variable the password came from, so a refusal names the one to fix. */
  readonly passwordVariable: CdrPasswordVariable;

  constructor(header: string, passwordVariable: CdrPasswordVariable) {
    this.#header = header;
    this.passwordVariable = passwordVariable;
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

function refuse(problems: readonly string[], cause?: unknown): never {
  throw new ConfigError("invalid-cdr", `CDR configuration refused: ${problems.join("; ")}`, {
    problems,
    ...(cause === undefined ? {} : { cause }),
  });
}

function parseBaseUrl(value: string): Result<string, string> {
  if (!URL.canParse(value)) {
    return err("CDR_BASE_URL is not an absolute URL");
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return err(`CDR_BASE_URL uses ${url.protocol.slice(0, -1)}; it must use https or http`);
  }
  if (url.username !== "" || url.password !== "") {
    return err(
      "CDR_BASE_URL must not carry a user name or password: use CDR_USERNAME and CDR_PASSWORD",
    );
  }
  if (url.search !== "" || url.hash !== "") {
    return err("CDR_BASE_URL must not carry a query or a fragment");
  }
  const href = url.href.replace(/\/$/, "");
  // NOTE: ITS-REST 1.1.0 `system.openapi.yaml`, servers: the API root is `{baseUrl}/v1`.
  if (!href.endsWith("/v1")) {
    return err("CDR_BASE_URL must be the ITS-REST root, ending in /v1");
  }
  return ok(href);
}

/** Checks which credential variables `CDR_AUTH` needs, and returns each problem. */
function credentialProblems(
  auth: "basic" | "none",
  username: string | undefined,
  password: SecretSource,
): string[] {
  if (auth === "none") {
    return username === undefined && password.kind === "unset"
      ? []
      : ["CDR_AUTH is none, so CDR_USERNAME, CDR_PASSWORD and CDR_PASSWORD_FILE must be unset"];
  }
  const problems: string[] = [];
  if (username === undefined) {
    problems.push("CDR_AUTH is basic, so CDR_USERNAME is required");
  } else if (username.includes(":")) {
    // NOTE: RFC 7617 §2: the user-id of a Basic credential "cannot contain a colon".
    problems.push("CDR_USERNAME must not contain a colon (RFC 7617 section 2)");
  }
  if (password.kind === "unset") {
    problems.push("CDR_AUTH is basic, so CDR_PASSWORD or CDR_PASSWORD_FILE is required");
  }
  return problems;
}

/**
 * Loads the configured CDR from the environment, with the password from `CDR_PASSWORD` or from
 * the file `CDR_PASSWORD_FILE` names.
 *
 * Every problem the variables show is collected into one error. A password file's trailing
 * line break is dropped. No message names the password. No specification governs the
 * variables: our own design.
 *
 * @throws {@link ConfigError} `invalid-cdr` when a variable is missing or refused, both
 *   password variables are set, or the password file cannot be read or is empty.
 */
export async function loadCdrConfig(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<CdrConfig> {
  const parsed = cdrEnvironmentSchema.safeParse(env);
  const password = secretSource(env, "CDR_PASSWORD");
  const problems: string[] = password.ok ? [] : [password.error];
  if (!parsed.success) {
    refuse([
      ...parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`),
      ...problems,
    ]);
  }
  const vars = parsed.data;
  const baseUrl = parseBaseUrl(vars.CDR_BASE_URL);
  if (!baseUrl.ok) problems.unshift(baseUrl.error);
  const source: SecretSource = password.ok ? password.value : { kind: "unset" };
  if (password.ok) problems.push(...credentialProblems(vars.CDR_AUTH, vars.CDR_USERNAME, source));
  if (!baseUrl.ok || problems.length > 0) refuse(problems);

  const requestTimeoutMs = Number(vars.CDR_REQUEST_TIMEOUT_MS ?? "30000");
  if (source.kind === "unset" || vars.CDR_USERNAME === undefined) {
    return { baseUrl: baseUrl.value, credential: null, requestTimeoutMs };
  }
  const where =
    source.kind === "file" ? `${source.variable} names ${source.path}, which` : source.variable;
  let secret: string;
  try {
    secret = await readSecret(source, readTextFile);
  } catch (cause) {
    refuse([`${where} cannot be read`], cause);
  }
  if (secret === "") {
    refuse([`${where} is empty`]);
  }
  const token = Buffer.from(`${vars.CDR_USERNAME}:${secret}`, "utf8").toString("base64");
  return {
    baseUrl: baseUrl.value,
    credential: new CdrCredential(
      `Basic ${token}`,
      source.kind === "file" ? "CDR_PASSWORD_FILE" : "CDR_PASSWORD",
    ),
    requestTimeoutMs,
  };
}
